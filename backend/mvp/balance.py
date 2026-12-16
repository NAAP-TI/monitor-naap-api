"""Análise de balanços com IA e rascunho de notas explicativas (Ferramentas > Análise de balanços).

Fluxo: o contador cria a análise para um cliente da carteira, envia os demonstrativos (PDF, XLSX ou CSV) e coloca
na fila. Um worker dentro da API (NAAP_BALANCE_WORKER=0 desliga) lê os arquivos com a Claude (balance_ai),
calcula indicadores e conferências (balance_rules) e grava o rascunho das notas. Tudo passa por funções
SECURITY DEFINER (infrastructure/auth/balance_analysis.sql), que limitam cada análise ao contador que a criou.
"""
import asyncio
import hashlib
import logging
import os
from datetime import date
from typing import Annotated, Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from starlette.concurrency import run_in_threadpool

from . import accounts, auth, balance_ai, balance_notes, balance_rules

router = APIRouter(prefix="/api/balancos")
log = logging.getLogger("naap.balance")
Session = Annotated[auth.Session, Depends(auth.require_session)]
MAX_FILE = 20 * 1024 * 1024
WORKERS = 2
IDLE_SECONDS = 5
wake = asyncio.Event()

Statement = Literal["completo", "bo", "bf", "bp", "dvp", "dfc", "outro"]
FileName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Context = Annotated[str, StringConstraints(max_length=4000)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NewAnalysis(Strict):
    ibge: Annotated[str, StringConstraints(pattern=r"^[0-9]{7}$")]
    cnpj: Annotated[str, StringConstraints(pattern=r"^[A-Z0-9]{12}[0-9]{2}$")] | None = None
    year: int = Field(ge=2000, le=2100)
    context: Context = ""


class ContextIn(Strict):
    context: Context


class Note(Strict):
    title: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
    text: Annotated[str, StringConstraints(max_length=30000)]


class NotesIn(Strict):
    notes: list[Note] = Field(max_length=60)
    revision: int = Field(ge=0, le=2147483647)


class ValuesIn(Strict):
    values: dict[str, dict[str, float | None]]
    previous: dict[str, dict[str, float | None]] | None = None


class FeedbackIn(Strict):
    feedback: Literal["util", "ajustes", "nao_util"]
    comment: Annotated[str, StringConstraints(max_length=1000)] = ""


def member(session: auth.Session):
    if session.general or session.temporary:
        raise HTTPException(403, "A análise de balanços é feita nas contas de contador e liderança.")


def writing(request: Request, session: auth.Session):
    auth.require_origin(request, required=True)
    auth.require_browser_session(request, session, required=True)
    member(session)


def call(sql: str, *params):
    try:
        with accounts.connect_api() as db:
            return db.execute(sql, params).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "Sua sessão encerrou ou seu perfil não permite esta operação.") from exc
    except psycopg.errors.LockNotAvailable as exc:
        raise HTTPException(403, "A administração desligou a análise de balanços temporariamente.") from exc
    except psycopg.errors.NoDataFound as exc:
        raise HTTPException(404, "Esta análise ou cliente não está disponível na sua carteira.") from exc
    except psycopg.errors.ObjectNotInPrerequisiteState as exc:
        raise HTTPException(409, "A análise está em andamento ou ainda não terminou. Aguarde e tente de novo.") from exc
    except psycopg.errors.SerializationFailure as exc:
        raise HTTPException(409, "As notas foram alteradas em outra tela. Recarregue para ver a versão salva.") from exc
    except psycopg.errors.ConfigurationLimitExceeded as exc:
        raise HTTPException(429, "Seu limite mensal de uso da IA acabou. Ele renova no dia 1º; se precisar antes, "
                                 "peça à administração para aumentar o limite.") from exc
    except psycopg.errors.ProgramLimitExceeded as exc:
        raise HTTPException(429, "Limite atingido: até 10 rascunhos, 8 arquivos (24 MB) por análise e 15 análises "
                                 "por dia.") from exc
    except psycopg.errors.UniqueViolation as exc:
        raise HTTPException(409, "Este arquivo já foi enviado para esta análise.") from exc
    except psycopg.errors.InvalidParameterValue as exc:
        raise HTTPException(422, "Envie ao menos um demonstrativo antes de analisar.") from exc
    except psycopg.errors.CheckViolation as exc:
        raise HTTPException(422, "Revise os campos informados.") from exc


@router.get("")
def list_analyses(session: Session):
    member(session)
    return {"configured": balance_ai.configured(), "model": balance_ai.MODEL,
            # Só se o limite mensal acabou: os números de consumo ficam na Gestão > Consumo de IA.
            "usage": {"blocked": bool(call("SELECT naap_auth.ai_own_usage(%s)", session.digest).get("blocked"))},
            "analyses": call("SELECT naap_auth.balance_list(%s)", session.digest),
            "fields": {section: {"title": title, "fields": [{"key": key, "label": label} for key, label in fields]}
                       for section, (title, fields) in balance_rules.FIELDS.items()}}


@router.post("", status_code=201)
def create_analysis(payload: NewAnalysis, session: Session, request: Request):
    writing(request, session)
    if payload.year > date.today().year:
        raise HTTPException(422, "O exercício não pode ser futuro.")
    return call("SELECT naap_auth.balance_create(%s, %s, %s, %s, %s)", session.digest, payload.ibge, payload.cnpj,
                payload.year, payload.context.replace("\x00", ""))


@router.get("/{analysis}")
def read_analysis(analysis: UUID, session: Session):
    member(session)
    return call("SELECT naap_auth.balance_get(%s, %s)", session.digest, analysis)


@router.put("/{analysis}/contexto", status_code=204)
def save_context(analysis: UUID, payload: ContextIn, session: Session, request: Request):
    writing(request, session)
    call("SELECT naap_auth.balance_context(%s, %s, %s)::text", session.digest, analysis,
         payload.context.replace("\x00", ""))
    return Response(status_code=204)


def detect_type(name: str, head: bytes) -> str:
    lower = name.lower()
    if head.startswith(b"%PDF-"):
        return "pdf"
    if head.startswith(b"PK\x03\x04") and lower.endswith((".xlsx", ".xlsm")):
        return "xlsx"
    if lower.endswith((".csv", ".txt")) and b"\x00" not in head:
        return "csv"
    if lower.endswith(".xls"):
        raise HTTPException(415, "Planilhas .xls antigas não são aceitas. Salve como .xlsx ou envie em PDF.")
    raise HTTPException(415, "Envie os demonstrativos em PDF, XLSX ou CSV.")


@router.post("/{analysis}/arquivos", status_code=201)
async def upload_file(analysis: UUID, request: Request, session: Session,
                      nome: Annotated[str, Query(min_length=1, max_length=200)],
                      tipo: Statement = "completo"):
    writing(request, session)
    name = nome.strip().replace("\x00", "").replace("/", "_").replace("\\", "_")
    if not name:
        raise HTTPException(422, "Informe o nome do arquivo.")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_FILE:
            raise HTTPException(413, "Cada arquivo pode ter até 20 MB.")
    if not body:
        raise HTTPException(422, "O arquivo está vazio.")
    media_type = detect_type(name, bytes(body[:8]))
    content = bytes(body)
    digest = hashlib.sha256(content).hexdigest()
    return await run_in_threadpool(call, "SELECT naap_auth.balance_file_add(%s, %s, %s, %s, %s, %s, %s)",
                                   session.digest, analysis, name, media_type, tipo, digest, content)


@router.delete("/{analysis}/arquivos/{file}", status_code=204)
def remove_file(analysis: UUID, file: UUID, session: Session, request: Request):
    writing(request, session)
    call("SELECT naap_auth.balance_file_remove(%s, %s, %s)::text", session.digest, analysis, file)
    return Response(status_code=204)


@router.post("/{analysis}/analisar")
def submit(analysis: UUID, session: Session, request: Request):
    writing(request, session)
    if not balance_ai.configured():
        raise HTTPException(503, "A IA ainda não foi configurada no servidor. Avise a administração.")
    result = call("SELECT naap_auth.balance_submit(%s, %s)", session.digest, analysis)
    wake.set()
    return result


@router.put("/{analysis}/notas")
def save_notes(analysis: UUID, payload: NotesIn, session: Session, request: Request):
    writing(request, session)
    notes = [{"title": note.title, "text": note.text.replace("\x00", "")} for note in payload.notes]
    revision = call("SELECT naap_auth.balance_notes(%s, %s, %s, %s)", session.digest, analysis, Jsonb(notes),
                    payload.revision)
    return {"revision": revision}


@router.put("/{analysis}/valores")
def save_values(analysis: UUID, payload: ValuesIn, session: Session, request: Request):
    """Contador corrige ou digita valores (atual e anterior): tudo é recalculado sem nova chamada à IA.

    Uma análise sem IA passa a "concluída" aqui (modelo "regras").
    """
    writing(request, session)
    item = call("SELECT naap_auth.balance_get(%s, %s)", session.digest, analysis)
    values, previous = balance_notes.with_previous(balance_rules.clean_values(payload.values), payload.previous)
    values, indicators, checks = balance_rules.evaluate(values)
    base = item.get("extraction") or {"entidade": {}, "demonstrativos": [], "fontes": {}, "observacoes": ""}
    extraction = {**base, "valores": values, "anteriores": previous, "editado": True}
    item = call("SELECT naap_auth.balance_rules_save(%s, %s, %s, %s, %s)", session.digest, analysis,
                Jsonb(extraction), Jsonb(indicators), Jsonb(checks))
    return {key: item[key] for key in ("extraction", "indicators", "checks", "status")}


@router.get("/{analysis}/valores/apoio")
def values_support(analysis: UUID, session: Session):
    """Exercício anterior já lido e, se existir, a análise do mesmo cliente no ano anterior (para copiar valores)."""
    member(session)
    item = call("SELECT naap_auth.balance_get(%s, %s)", session.digest, analysis)
    previous = call("SELECT naap_auth.balance_previous(%s, %s)", session.digest, analysis)
    if previous:
        values = balance_rules.clean_values((previous.get("extraction") or {}).get("valores"))
        previous = {"id": previous["id"], "year": previous["year"],
                    "values": {section: values[section] for section in balance_notes.SECTIONS.values()}}
    return {"previous": balance_notes.previous_of(item.get("extraction")), "previous_analysis": previous}


@router.put("/{analysis}/avaliacao", status_code=204)
def save_feedback(analysis: UUID, payload: FeedbackIn, session: Session, request: Request):
    writing(request, session)
    call("SELECT naap_auth.balance_feedback(%s, %s, %s, %s)::text", session.digest, analysis, payload.feedback,
         payload.comment.replace("\x00", ""))
    return Response(status_code=204)


@router.delete("/{analysis}", status_code=204)
def delete_analysis(analysis: UUID, session: Session, request: Request):
    writing(request, session)
    call("SELECT naap_auth.balance_delete(%s, %s)::text", session.digest, analysis)
    return Response(status_code=204)


# ---------- Worker ----------

def worker_call(sql: str, *params):
    with accounts.connect_api() as db:
        return db.execute(sql, params).fetchone()[0]


def record_usage(analysis, step: str, usage: dict | None):
    # Grava cada chamada assim que ela termina, mesmo se a análise falhar depois: o consumo já aconteceu.
    if not usage:
        return
    try:
        with accounts.connect_api() as db:
            db.execute("SELECT naap_auth.ai_usage_balance(%s, %s, %s, %s::bigint, %s::bigint, %s::bigint, %s::bigint, "
                       "%s::numeric)",
                       (analysis, step, usage["model"], usage["input_tokens"], usage["output_tokens"],
                        usage["cache_read_input_tokens"], usage["cache_creation_input_tokens"], usage["cost_usd"]))
    except psycopg.Error:
        log.exception("Não foi possível registrar o consumo de IA da análise %s (%s)", analysis, usage)


def load_files(analysis) -> list[balance_ai.Document]:
    with accounts.connect_api() as db:
        rows = db.execute("SELECT file_name, media_type, statement, content FROM naap_auth.balance_worker_files(%s)",
                          (analysis,)).fetchall()
    return [balance_ai.Document(name, media_type, statement, bytes(content))
            for name, media_type, statement, content in rows]


def _text(value, limit: int) -> str:
    return str(value or "").replace("\x00", "")[:limit]


def findings_from(raw: dict) -> list[dict]:
    severities = {"alta", "media", "baixa"}
    items = []
    for item in (raw.get("achados") or [])[:40]:
        if not isinstance(item, dict):
            continue
        severity = str(item.get("gravidade", "")).lower()
        items.append({"severity": severity if severity in severities else "media",
                      "statement": _text(item.get("demonstrativo"), 120), "title": _text(item.get("titulo"), 200),
                      "description": _text(item.get("descricao"), 2000), "evidence": _text(item.get("evidencia"), 1000),
                      "recommendation": _text(item.get("recomendacao"), 1000)})
    return items


def drafting_data(extraction: dict, indicators: list, checks: list, findings: list) -> dict:
    return {
        "entidade": extraction["entidade"],
        "demonstrativos_recebidos": extraction["demonstrativos"],
        "valores_extraidos": {section: {key: value for key, value in fields.items() if value is not None}
                              for section, fields in extraction["valores"].items()},
        "indicadores": [{"indicador": item["name"], "valor": item["value"], "tipo": item["kind"],
                         "formula": item["formula"], "situacao": item["status"]} for item in indicators],
        "conferencias": [{"conferencia": item["title"], "situacao": item["status"], "esperado": item["expected"],
                          "encontrado": item["found"], "diferenca": item["difference"]}
                         for item in checks if item["status"] != "nao_verificado"],
        "achados_da_leitura": [{"gravidade": item["severity"], "titulo": item["title"], "descricao": item["description"]}
                               for item in findings],
        "observacoes_da_leitura": extraction["observacoes"],
    }


def process(job: dict):
    analysis, started = job["id"], job["started_at"]

    def stage(name: str) -> bool:
        return bool(worker_call("SELECT naap_auth.balance_worker_stage(%s, %s, %s)", analysis, started, name))

    step = "leitura"
    try:
        documents = load_files(analysis)
        if not documents:
            raise balance_ai.AiError("A análise não tem arquivos.")
        blocks = [balance_ai.content_block(document) for document in documents]
        api = balance_ai.client()
        raw, usage_reading = balance_ai.extract(api, blocks, job["client"], job["year"])
        record_usage(analysis, step, usage_reading)
        if not stage("conferindo"):
            return
        values, sources = balance_ai.values_from(raw)
        values, indicators, checks = balance_rules.evaluate(values)
        entity = raw.get("entidade") if isinstance(raw.get("entidade"), dict) else {}
        extraction = {
            "entidade": {key: _text(entity.get(key), 300) for key in ("nome", "cnpj", "municipio", "uf", "poder_orgao",
                                                                     "consolidado")}
                        | {"exercicio": entity.get("exercicio") if isinstance(entity.get("exercicio"), int) else 0},
            "demonstrativos": [str(item) for item in (raw.get("demonstrativos") or [])][:12],
            "valores": values, "fontes": sources,
            "observacoes": _text(raw.get("observacoes_leitura"), 3000), "editado": False,
        }
        findings = findings_from(raw)
        if not stage("redigindo"):
            return
        step = "redacao"
        drafted, usage_drafting = balance_ai.draft(api, blocks, job["client"], job["year"],
                                                   drafting_data(extraction, indicators, checks, findings),
                                                   job["context"] or "")
        record_usage(analysis, step, usage_drafting)
        notes = [{"title": _text(note.get("titulo"), 200), "text": _text(note.get("texto"), 30000)}
                 for note in (drafted.get("notas") or [])[:60] if isinstance(note, dict)]
        pending = [{"note": _text(item.get("nota"), 200), "description": _text(item.get("descricao"), 1000)}
                   for item in (drafted.get("pendencias") or [])[:80] if isinstance(item, dict)]
        result = {"summary": _text(drafted.get("resumo"), 4000), "extraction": extraction, "indicators": indicators,
                  "checks": checks, "findings": findings, "notes": notes, "pending": pending,
                  "model": usage_drafting["model"], "usage": {"leitura": usage_reading, "redacao": usage_drafting}}
        worker_call("SELECT naap_auth.balance_worker_finish(%s, %s, %s)", analysis, started, Jsonb(result))
        log.info("Análise %s concluída (%s)", analysis, result["usage"])
    except balance_ai.AiError as exc:
        record_usage(analysis, step, exc.usage)
        worker_call("SELECT naap_auth.balance_worker_fail(%s, %s, %s)", analysis, started, str(exc))
    except Exception:  # noqa: BLE001 - a falha precisa voltar para o contador
        log.exception("Falha inesperada na análise %s", analysis)
        worker_call("SELECT naap_auth.balance_worker_fail(%s, %s, %s)", analysis, started,
                    "Falha inesperada ao analisar. Tente de novo; se repetir, avise a administração.")


async def worker(number: int):
    while True:
        try:
            job = await run_in_threadpool(worker_call, "SELECT naap_auth.balance_worker_claim()")
            if job:
                await run_in_threadpool(process, job)
                continue
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - o worker não pode derrubar a API
            log.exception("Worker %s de análise de balanços falhou; nova tentativa em instantes", number)
        wake.clear()
        try:
            await asyncio.wait_for(wake.wait(), IDLE_SECONDS)
        except TimeoutError:
            pass


def start() -> list[asyncio.Task]:
    if os.environ.get("NAAP_BALANCE_WORKER", "1") == "0":
        return []
    return [asyncio.create_task(worker(number), name=f"naap-balance-worker-{number}") for number in range(WORKERS)]
