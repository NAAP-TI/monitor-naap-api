"""Modelos de notas do time (/api/notas-modelos): o Word padrão com os campos a preencher grifados.

O contador envia o .docx uma vez; cada trecho grifado vira um campo com o conteúdo sugerido pelo sistema (campos
vinculados como {{bfa.receita_orcamentaria}}), que o time confere e ajusta. Em cada documento de notas (/notas), o
modelo é preenchido com o demonstrativo em PDF, a ficha da entidade e os dados informados (ver notes.py).
Leitura e preenchimento do .docx em team_template; acesso pelas funções de infrastructure/auth/team_templates.sql.
"""
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from . import auth, balance_notes as engine, team_template
from .notes import call as notes_call, member, writing

router = APIRouter(prefix="/api/notas-modelos")
Session = Annotated[auth.Session, Depends(auth.require_session)]
Statement = Literal["bf", "bp", "bo", "dvp", "dfc", "geral"]
MAX_TEMPLATE = 5 * 1024 * 1024
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
# Chaves guardadas de cada campo (o resto do que detect() devolve é recalculado no preenchimento).
FIELD_KEYS = ("id", "heading", "before", "after", "placeholder", "row", "column", "kind", "items", "list_item",
              "in_grid", "end", "content", "suggested", "reviewed")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class FieldIn(Strict):
    id: Annotated[str, StringConstraints(pattern=r"^c[0-9]{1,4}$")]
    content: Annotated[str, StringConstraints(max_length=8000)]
    reviewed: bool = False


class TemplateIn(Strict):
    name: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    statement: Statement
    fields: list[FieldIn] = Field(default_factory=list, max_length=team_template.MAX_FIELDS)


def call(sql: str, *params):
    try:
        return notes_call(sql, *params)
    except HTTPException as exc:
        if exc.status_code == 404:
            raise HTTPException(404, "Este modelo não existe mais ou não é do seu grupo.") from exc
        if exc.status_code == 429:
            raise HTTPException(429, "Limite de 30 modelos do time. Exclua os que não usam mais.") from exc
        raise


def editable(session: auth.Session, template: UUID) -> dict:
    item = load(session, template)
    if not item["can_edit"]:
        raise HTTPException(403, "Só quem enviou o modelo ou a liderança pode alterá-lo ou excluí-lo.")
    return item


def clean_fields(fields: list[dict]) -> list[dict]:
    return [{key: field[key] for key in FIELD_KEYS if key in field} for field in fields]


def load(session: auth.Session, template: UUID) -> dict:
    return call("SELECT naap_auth.note_template_get(%s, %s)", session.digest, template)


def content_of(session: auth.Session, template: UUID) -> bytes:
    return bytes(call("SELECT naap_auth.note_template_file(%s, %s)", session.digest, template))


@router.get("")
def list_templates(session: Session):
    member(session)
    return {"templates": call("SELECT naap_auth.note_templates(%s)", session.digest),
            "fields": field_catalog()}


def field_catalog() -> list[dict]:
    """Campos que um modelo do time pode usar (sem valores: os valores dependem do documento)."""
    ctx = engine.Context(year=2000, client="", cnpj=None, values=None)
    groups = {"Entidade", "Ficha da entidade", "Balanço Financeiro (PDF)", "Dados informados"}
    return [{"key": item["key"], "group": item["group"], "label": item["label"].replace("(2000", "(exercício")
             .replace("(1999", "(anterior")} for item in ctx.catalog() if item["group"] in groups]


@router.post("", status_code=201)
async def upload_template(request: Request, session: Session,
                          nome: Annotated[str, Query(min_length=1, max_length=120)],
                          arquivo: Annotated[str, Query(min_length=1, max_length=200)],
                          demonstrativo: Statement = "bf"):
    """Recebe o modelo (corpo da requisição: .docx, .doc, .odt, .rtf ou PDF) e acha os campos grifados, já com o conteúdo sugerido."""
    writing(request, session)
    file_name = arquivo.strip().replace("\x00", "").replace("/", "_").replace("\\", "_")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_TEMPLATE:
            raise HTTPException(413, "O modelo pode ter até 5 MB.")
    file_name, content = await run_in_threadpool(as_docx, file_name, bytes(body))
    same = await run_in_threadpool(existing, session, content)
    if same:
        return same  # o mesmo arquivo já é um modelo do grupo: reaproveita a conferência feita
    try:
        fields = await run_in_threadpool(team_template.detect, content)
    except team_template.InvalidTemplate as exc:
        raise HTTPException(422, str(exc)) from exc
    if not fields:
        raise HTTPException(422, "Não encontrei trechos grifados neste documento. Marque com o marca-texto do Word "
                                 "os campos a preencher e envie de novo.")
    fields = [{**field, "reviewed": False} for field in team_template.with_suggestions(fields)]
    return await run_in_threadpool(call, "SELECT naap_auth.note_template_create(%s, %s, %s, %s, %s, %s)",
                                   session.digest, nome.strip(), demonstrativo, file_name, content,
                                   Jsonb(clean_fields(fields)))


SIGNATURES = {".docx": b"PK\x03\x04", ".odt": b"PK\x03\x04", ".doc": b"\xd0\xcf\x11\xe0", ".rtf": b"{\\rtf",
              ".pdf": b"%PDF"}


def as_docx(file_name: str, content: bytes) -> tuple[str, bytes]:
    """Modelo em .doc, .odt ou .rtf vira .docx (LibreOffice) e em PDF é remontado (pdf_template), sempre com os
    grifos; o .docx segue como veio."""
    stem, dot, suffix = file_name.rpartition(".")
    suffix = f".{suffix.lower()}" if dot else ""
    if suffix not in SIGNATURES:
        raise HTTPException(415, "Envie o modelo em Word (.docx, .doc), PDF, .odt ou .rtf.")
    if not content.startswith(SIGNATURES[suffix]):
        raise HTTPException(415, f"O arquivo não é um documento {suffix} válido.")
    if suffix == ".docx":
        return file_name, content
    if suffix == ".pdf":
        from . import pdf_template  # noqa: PLC0415
        try:
            return f"{stem}.docx"[-200:], pdf_template.to_docx(content)
        except pdf_template.InvalidPdf as exc:
            raise HTTPException(422, str(exc)) from exc
    from . import pdf_export  # noqa: PLC0415
    try:
        converted = next(iter(pdf_export.convert({f"modelo{suffix}": content}, "docx").values()))
    except pdf_export.Unavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    return f"{stem}.docx"[-200:], converted


def existing(session: auth.Session, content: bytes) -> dict | None:
    for item in call("SELECT naap_auth.note_templates(%s)", session.digest):
        if item["size"] == len(content) and content_of(session, UUID(item["id"])) == content:
            return load(session, UUID(item["id"]))
    return None


@router.get("/{template}")
def read_template(template: UUID, session: Session):
    member(session)
    return load(session, template)


@router.put("/{template}")
def save_template(template: UUID, payload: TemplateIn, session: Session, request: Request):
    """Nome, demonstrativo e o conteúdo conferido de cada campo."""
    writing(request, session)
    current = editable(session, template)
    changes = {field.id: field for field in payload.fields}
    fields = []
    for field in current["fields"]:
        change = changes.get(field["id"])
        if change:
            field = {**field, "content": change.content.replace("\x00", ""), "reviewed": change.reviewed}
        fields.append(field)
    return call("SELECT naap_auth.note_template_update(%s, %s, %s, %s, %s)", session.digest, template,
                payload.name.strip(), payload.statement, Jsonb(clean_fields(fields)))


@router.delete("/{template}", status_code=204)
def delete_template(template: UUID, session: Session, request: Request):
    writing(request, session)
    editable(session, template)
    call("SELECT naap_auth.note_template_delete(%s, %s)::text", session.digest, template)
    return Response(status_code=204)


@router.get("/{template}/arquivo")
def download_template(template: UUID, session: Session):
    member(session)
    item = load(session, template)
    return Response(content_of(session, template), media_type=DOCX,
                    headers={"Content-Disposition": f'attachment; filename="{engine.slug(item["name"])}.docx"',
                             "Cache-Control": "no-store"})


# ---------- Preenchimento de um modelo com os dados de um documento ----------

def filled_fields(ctx: engine.Context, template: dict, overrides: dict) -> list[dict]:
    """Cada campo com o texto final. status: ok, completar (falta valor) ou conferir (campo que o time não conferiu)."""
    result = []
    for field in template["fields"]:
        override = overrides.get(field["id"])
        source = override if isinstance(override, str) else field.get("content") or ""
        text, missing = engine.render_text(ctx, source)
        keys = [found.group(1) for found in engine.TOKEN.finditer(source)
                if (ctx.fields.get(found.group(1)) or {}).get("text") is None]
        text = team_template.punctuate(field, text)
        unchecked = override is None and field.get("suggested") is False and not field.get("reviewed")
        status = "completar" if missing else "conferir" if unchecked else "ok"
        result.append({"id": field["id"], "heading": field.get("heading", ""), "before": field.get("before", ""),
                       "after": field.get("after", ""), "row": field.get("row", ""), "column": field.get("column", ""),
                       "placeholder": field.get("placeholder", ""), "kind": field.get("kind", "texto"),
                       "content": field.get("content", ""), "override": override if isinstance(override, str) else None,
                       "text": text, "missing": missing, "missing_keys": keys, "status": status})
    return result


def filled_docx(content: bytes, fields: list[dict]) -> bytes:
    """O que está completo e conferido sai sem grifo; o resto continua grifado para o contador ver no Word."""
    return team_template.fill(content, {field["id"]: (field["text"], field["status"] == "ok") for field in fields})


def needs(fields: list[dict]) -> list[dict]:
    """O que falta para completar o Word, já como campos para o contador informar (sem repetir)."""
    labels = {key: label for key, label in engine.DATA}
    profile = {key: (label, hint, long) for key, label, hint, long in engine.PROFILE}
    result, seen = [], set()

    def add(item):
        if item["key"] not in seen:
            seen.add(item["key"])
            result.append(item)

    for field in fields:
        for key in field.get("missing_keys", []):
            base = key.removesuffix(".numero")
            if base.startswith("dado.fundeb_"):
                for part in engine.FUNDEB_PARTS:
                    add({"key": part, "source": "dados", "label": labels[part], "kind": "valor"})
            elif base.startswith("dado.") and base[5:] in labels:
                add({"key": base[5:], "source": "dados", "label": labels[base[5:]], "kind": "valor"})
            elif base.startswith("info.") and base[5:] in profile or base == "cnpj":
                name = "cnpj" if base == "cnpj" else base[5:]
                label, hint, long = profile[name]
                add({"key": name, "source": "ficha", "label": label, "hint": hint,
                     "kind": "lista" if long == "lista" else "texto"})
            elif base.startswith("bfa."):
                add({"key": base, "source": "pdf", "label": "Não encontrado no PDF: " + base[4:].replace("_", " "),
                     "kind": "aviso"})
    return result
