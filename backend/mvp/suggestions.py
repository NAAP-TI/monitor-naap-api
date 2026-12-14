"""Sugestões de melhorias e novas ferramentas: contadores e líderes enviam, a Gestão organiza num quadro.

O autor descreve a necessidade num formulário guiado e anexa prints ou modelos; a administração geral define
prioridade e complexidade, conversa com o autor e muda o status (o autor recebe no sino). As regras de acesso
ficam nas funções SECURITY DEFINER de infrastructure/auth/suggestions.sql (migração 0022).
"""
import hashlib
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator
from starlette.concurrency import run_in_threadpool

from . import accounts, auth

router = APIRouter(prefix="/api/sugestoes")
admin_router = APIRouter(prefix="/api/gestao/sugestoes")
Session = Annotated[auth.Session, Depends(auth.require_session)]
MAX_FILE = 5 * 1024 * 1024
INLINE = {"png": "image/png", "jpeg": "image/jpeg", "webp": "image/webp"}
DOWNLOAD = {"pdf": "application/pdf", "csv": "text/csv; charset=utf-8",
            "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
Status = Literal["nova", "em_analise", "planejada", "em_desenvolvimento", "entregue", "recusada"]


def text(minimum: int, maximum: int):
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=minimum, max_length=maximum)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @field_validator("*", mode="before")
    @classmethod
    def no_nul(cls, value):
        return value.replace("\x00", "") if isinstance(value, str) else value


class SuggestionIn(Strict):
    kind: Literal["nova_ferramenta", "melhoria", "problema", "outro"]
    area: text(1, 60)
    title: text(3, 120)
    problem: text(20, 4000)
    current_process: text(3, 4000)
    expected: text(10, 4000)
    examples: text(0, 4000) = ""
    rules: text(0, 4000) = ""
    frequency: Literal["diaria", "semanal", "mensal", "eventual"]
    reach: Literal["so_eu", "meu_grupo", "todos"]
    impact: Literal["baixo", "medio", "alto"]


class CommentIn(Strict):
    message: text(1, 2000)


class TriageIn(Strict):
    status: Status | None = None
    priority: Literal["baixa", "media", "alta", "urgente"] | None = None
    complexity: Literal["pequena", "media", "grande"] | None = None
    admin_note: text(0, 4000) | None = None
    message: text(0, 2000) = ""


def member(session: auth.Session):
    if session.general or session.temporary:
        raise HTTPException(403, "As sugestões são enviadas pelas contas de contador e liderança.")


def general(session: auth.Session):
    if not session.general:
        raise HTTPException(403, "Esta área pertence à administração geral.")


def writing(request: Request, session: auth.Session):
    auth.require_origin(request, required=True)
    auth.require_browser_session(request, session, required=True)


def run(connect, sql: str, *params, rows: bool = False):
    try:
        with connect() as db:
            cursor = db.execute(sql, params)
            return cursor.fetchone() if rows else cursor.fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "Sua sessão encerrou ou seu perfil não permite esta operação.") from exc
    except psycopg.errors.NoDataFound as exc:
        raise HTTPException(404, "Esta sugestão não está disponível para a sua conta.") from exc
    except psycopg.errors.ObjectNotInPrerequisiteState as exc:
        raise HTTPException(409, "A situação da sugestão não permite esta ação. Recarregue a página.") from exc
    except psycopg.errors.ProgramLimitExceeded as exc:
        raise HTTPException(429, "Limite atingido: até 10 sugestões por dia e 6 anexos (15 MB) por sugestão.") from exc
    except psycopg.errors.UniqueViolation as exc:
        raise HTTPException(409, "Este arquivo já está anexado.") from exc
    except (psycopg.errors.CheckViolation, psycopg.errors.InvalidParameterValue,
            psycopg.errors.NotNullViolation) as exc:
        raise HTTPException(422, "Revise os campos informados.") from exc


def member_call(sql: str, *params, rows: bool = False):
    return run(accounts.connect_api, sql, *params, rows=rows)


def admin_call(sql: str, *params, rows: bool = False):
    return run(accounts.connect_general_admin, sql, *params, rows=rows)


def detect_type(name: str, head: bytes) -> str:
    lower = name.lower()
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if head.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    if head.startswith(b"%PDF-"):
        return "pdf"
    if head.startswith(b"PK\x03\x04") and lower.endswith(".xlsx"):
        return "xlsx"
    if head.startswith(b"PK\x03\x04") and lower.endswith(".docx"):
        return "docx"
    if lower.endswith((".csv", ".txt")) and b"\x00" not in head:
        return "csv"
    raise HTTPException(415, "Anexe imagens (PNG, JPG, WEBP), PDF, planilha XLSX/CSV ou documento DOCX.")


def file_response(row) -> Response:
    name, media_type, content = row
    safe = name.encode("ascii", "replace").decode().replace('"', "'").replace("?", "_")
    disposition = "inline" if media_type in INLINE else "attachment"
    return Response(bytes(content), media_type=INLINE.get(media_type) or DOWNLOAD[media_type], headers={
        "Content-Disposition": f"{disposition}; filename=\"{safe}\"; filename*=UTF-8''{quote(name)}",
        "Cache-Control": "private, no-store"})


# ---------- Autor ----------

@router.get("")
def list_mine(session: Session):
    member(session)
    return member_call("SELECT naap_auth.member_suggestions(%s)", session.digest)


@router.post("", status_code=201)
def create(payload: SuggestionIn, session: Session, request: Request):
    writing(request, session)
    member(session)
    return member_call("SELECT naap_auth.member_suggestion_create(%s, %s)", session.digest,
                       Jsonb(payload.model_dump()))


@router.get("/{suggestion}")
def read(suggestion: UUID, session: Session):
    member(session)
    return member_call("SELECT naap_auth.member_suggestion_get(%s, %s)", session.digest, suggestion)


@router.post("/{suggestion}/comentarios")
def comment(suggestion: UUID, payload: CommentIn, session: Session, request: Request):
    writing(request, session)
    member(session)
    return member_call("SELECT naap_auth.member_suggestion_comment(%s, %s, %s)", session.digest, suggestion,
                       payload.message)


@router.delete("/{suggestion}", status_code=204)
def withdraw(suggestion: UUID, session: Session, request: Request):
    writing(request, session)
    member(session)
    member_call("SELECT naap_auth.member_suggestion_withdraw(%s, %s)::text", session.digest, suggestion)
    return Response(status_code=204)


@router.post("/{suggestion}/arquivos", status_code=201)
async def upload(suggestion: UUID, request: Request, session: Session,
                 nome: Annotated[str, Query(min_length=1, max_length=200)]):
    writing(request, session)
    member(session)
    name = nome.strip().replace("\x00", "").replace("/", "_").replace("\\", "_")
    if not name:
        raise HTTPException(422, "Informe o nome do arquivo.")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_FILE:
            raise HTTPException(413, "Cada anexo pode ter até 5 MB.")
    if not body:
        raise HTTPException(422, "O arquivo está vazio.")
    content = bytes(body)
    media_type = detect_type(name, content[:16])
    return await run_in_threadpool(member_call, "SELECT naap_auth.member_suggestion_file_add(%s, %s, %s, %s, %s, %s)",
                                   session.digest, suggestion, name, media_type,
                                   hashlib.sha256(content).hexdigest(), content)


@router.delete("/{suggestion}/arquivos/{file}", status_code=204)
def remove_file(suggestion: UUID, file: UUID, session: Session, request: Request):
    writing(request, session)
    member(session)
    member_call("SELECT naap_auth.member_suggestion_file_remove(%s, %s, %s)::text", session.digest, suggestion, file)
    return Response(status_code=204)


@router.get("/{suggestion}/arquivos/{file}")
def read_file(suggestion: UUID, file: UUID, session: Session):
    member(session)
    return file_response(member_call("SELECT * FROM naap_auth.member_suggestion_file(%s, %s, %s)",
                                     session.digest, suggestion, file, rows=True))


# ---------- Gestão ----------

@admin_router.get("")
def board(session: Session):
    general(session)
    return admin_call("SELECT naap_auth.general_admin_suggestions(%s)", session.digest)


@admin_router.get("/{suggestion}")
def admin_read(suggestion: UUID, session: Session):
    general(session)
    return admin_call("SELECT naap_auth.general_admin_suggestion_get(%s, %s)", session.digest, suggestion)


@admin_router.patch("/{suggestion}")
def triage(suggestion: UUID, payload: TriageIn, session: Session, request: Request):
    writing(request, session)
    general(session)
    if payload.message and payload.status is None:
        raise HTTPException(422, "O recado ao autor acompanha uma mudança de status. Use os comentários.")
    data = payload.model_dump(exclude_unset=True)
    if data.get("status") is None:
        data.pop("status", None)
    if data.get("admin_note") is None:
        data.pop("admin_note", None)
    return admin_call("SELECT naap_auth.general_admin_suggestion_update(%s, %s, %s)", session.digest, suggestion,
                      Jsonb(data))


@admin_router.post("/{suggestion}/comentarios")
def admin_comment(suggestion: UUID, payload: CommentIn, session: Session, request: Request):
    writing(request, session)
    general(session)
    return admin_call("SELECT naap_auth.general_admin_suggestion_comment(%s, %s, %s)", session.digest, suggestion,
                      payload.message)


@admin_router.get("/{suggestion}/arquivos/{file}")
def admin_file(suggestion: UUID, file: UUID, session: Session):
    general(session)
    return file_response(admin_call("SELECT * FROM naap_auth.general_admin_suggestion_file(%s, %s, %s)",
                                    session.digest, suggestion, file, rows=True))
