"""Notas explicativas (/notas): ferramenta própria, separada da Análise de balanços.

Um documento por contador, cliente e exercício. As notas cuidam do contexto, dos critérios e das informações
qualitativas (ficha da entidade); os números vêm da análise de balanços do mesmo cliente e exercício, quando existe,
ou são digitados aqui. O motor (modelos, campos vinculados, renderização, conferência e .docx) fica em balance_notes.
Acesso pelas funções SECURITY DEFINER de infrastructure/auth/explanatory_notes.sql (migração 0028).
"""
from datetime import date
from typing import Annotated, Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from . import accounts, auth, balance_notes as engine, balance_rules

router = APIRouter(prefix="/api/notas")
Session = Annotated[auth.Session, Depends(auth.require_session)]
ModelKey = Literal[tuple(engine.MODEL_BY_KEY)]  # type: ignore[valid-type]
ProfileKey = Literal[tuple(key for key, *_ in engine.PROFILE)]  # type: ignore[valid-type]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class OpenIn(Strict):
    ibge: Annotated[str, StringConstraints(pattern=r"^[0-9]{7}$")]
    cnpj: Annotated[str, StringConstraints(pattern=r"^[A-Z0-9]{12}[0-9]{2}$")] | None = None
    year: int = Field(ge=2000, le=2100)


class NoteIn(Strict):
    title: Annotated[str, StringConstraints(max_length=200)]
    text: Annotated[str, StringConstraints(max_length=30000)]
    model: ModelKey | None = None


class NotesIn(Strict):
    notes: list[NoteIn] = Field(max_length=60)
    revision: int = Field(ge=0, le=2147483647)


class PreviewIn(Strict):
    notes: list[NoteIn] = Field(max_length=60)


class ModelsIn(Strict):
    models: list[ModelKey] = Field(min_length=1, max_length=len(engine.MODELS))
    mode: Literal["substituir", "acrescentar"] = "acrescentar"
    revision: int = Field(ge=0, le=2147483647)


class StartIn(Strict):
    origin: Literal["anterior", "ia"]
    revision: int = Field(ge=0, le=2147483647)


class ProfileIn(Strict):
    profile: dict[ProfileKey, Annotated[str, StringConstraints(max_length=4000)]]


class AmountsIn(Strict):
    values: dict[str, dict[str, float | None]]
    previous: dict[str, dict[str, float | None]] | None = None


def member(session: auth.Session):
    if session.general or session.temporary:
        raise HTTPException(403, "As notas explicativas são feitas nas contas de contador e liderança.")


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
        raise HTTPException(403, "A administração desligou as notas explicativas temporariamente.") from exc
    except psycopg.errors.NoDataFound as exc:
        raise HTTPException(404, "Estas notas ou este cliente não estão disponíveis na sua carteira.") from exc
    except psycopg.errors.SerializationFailure as exc:
        raise HTTPException(409, "As notas foram alteradas em outra tela. Recarregue para ver a versão salva.") from exc
    except psycopg.errors.ProgramLimitExceeded as exc:
        raise HTTPException(429, "Limite de 200 documentos de notas por conta. Exclua os que não usa mais.") from exc


def context(doc: dict) -> engine.Context:
    return engine.Context(year=doc["year"], client=doc["client"], cnpj=doc.get("cnpj"), values=doc.get("amounts"),
                          profile=doc.get("profile"))


def load(session: auth.Session, document: UUID) -> dict:
    return call("SELECT naap_auth.notes_get(%s, %s)", session.digest, document)


def sources(session: auth.Session, document: UUID) -> dict:
    return call("SELECT naap_auth.notes_sources(%s, %s)", session.digest, document)


def analysis_amounts(analysis: dict) -> dict:
    extraction = analysis.get("extraction") or {}
    values = balance_rules.clean_values(extraction.get("valores"))
    return {"valores": values, "anteriores": engine.previous_of(extraction)}


def import_analysis(session: auth.Session, document: UUID, analysis: dict):
    call("SELECT naap_auth.notes_amounts(%s, %s, %s, 'analise', %s)::text", session.digest, document,
         Jsonb(analysis_amounts(analysis)), analysis["id"])


def detail(session: auth.Session, document: UUID) -> dict:
    """Documento com o que a tela precisa: modelos sugeridos, campos, quadros, ficha e origens dos valores."""
    doc = load(session, document)
    ctx = context(doc)
    found = sources(session, document)
    analysis, previous = found["analysis"], found["previous"]
    return {**doc, "values": {"valores": ctx.values, "anteriores": ctx.previous},
            "support": {
                "catalog": {section: {"title": title, "fields": [{"key": key, "label": label} for key, label in fields]}
                            for section, (title, fields) in balance_rules.FIELDS.items()},
                "models": engine.model_catalog(ctx), "fields": ctx.catalog(), "tables": engine.table_catalog(),
                "profile_fields": [{"key": key, "label": label, "hint": hint, "long": long}
                                   for key, label, hint, long in engine.PROFILE],
                "analysis": analysis and {"id": analysis["id"], "updated_at": analysis["updated_at"],
                                          "ai_notes": len(analysis["notes"]) if analysis.get("model") != "regras" else 0},
                "previous": previous and {"id": previous["id"], "year": previous["year"],
                                          "notes": len(previous["notes"] or []),
                                          "values": (previous.get("amounts") or {}).get("valores")},
            }}


@router.get("")
def list_documents(session: Session):
    member(session)
    return {"documents": call("SELECT naap_auth.notes_list(%s)", session.digest)}


@router.post("")
def open_document(payload: OpenIn, session: Session, request: Request):
    """Abre (ou cria) as notas do cliente e exercício. Na criação, puxa os valores da análise de balanços, se houver."""
    writing(request, session)
    if payload.year > date.today().year:
        raise HTTPException(422, "O exercício não pode ser futuro.")
    doc = call("SELECT naap_auth.notes_open(%s, %s, %s, %s)", session.digest, payload.ibge, payload.cnpj, payload.year)
    if doc["created"]:
        analysis = sources(session, doc["id"])["analysis"]
        if analysis:
            import_analysis(session, doc["id"], analysis)
    return {**detail(session, doc["id"]), "created": doc["created"]}


@router.get("/{document}")
def read_document(document: UUID, session: Session):
    member(session)
    return detail(session, document)


@router.delete("/{document}", status_code=204)
def delete_document(document: UUID, session: Session, request: Request):
    writing(request, session)
    call("SELECT naap_auth.notes_delete(%s, %s)::text", session.digest, document)
    return Response(status_code=204)


@router.put("/{document}/notas")
def save_notes(document: UUID, payload: NotesIn, session: Session, request: Request):
    writing(request, session)
    notes = [clean_note(note.model_dump()) for note in payload.notes]
    return {"revision": call("SELECT naap_auth.notes_save(%s, %s, %s, %s)", session.digest, document, Jsonb(notes),
                             payload.revision)}


def clean_note(note: dict) -> dict:
    result = {"title": str(note.get("title", ""))[:200].replace("\x00", ""),
              "text": str(note.get("text", ""))[:30000].replace("\x00", "")}
    if note.get("model") in engine.MODEL_BY_KEY:
        result["model"] = note["model"]
    return result


def replace_notes(session: auth.Session, document: UUID, notes: list[dict], revision: int) -> dict:
    if len(notes) > 60:
        raise HTTPException(422, "Um documento pode ter até 60 notas. Remova algumas antes de inserir modelos.")
    call("SELECT naap_auth.notes_save(%s, %s, %s, %s)", session.digest, document,
         Jsonb([clean_note(note) for note in notes]), revision)
    return detail(session, document)


@router.post("/{document}/modelos")
def apply_models(document: UUID, payload: ModelsIn, session: Session, request: Request):
    """Inclui notas a partir dos modelos escolhidos. A versão anterior fica no histórico."""
    writing(request, session)
    created = engine.notes_from_models(list(dict.fromkeys(payload.models)))
    current = load(session, document)["notes"] if payload.mode == "acrescentar" else []
    return replace_notes(session, document, [*current, *created], payload.revision)


@router.post("/{document}/partir")
def start_from(document: UUID, payload: StartIn, session: Session, request: Request):
    """Parte das notas do exercício anterior ou do rascunho que a IA redigiu na análise de balanços."""
    writing(request, session)
    found = sources(session, document)
    if payload.origin == "anterior":
        notes = (found["previous"] or {}).get("notes") or []
        missing = "Não há notas do exercício anterior deste cliente."
    else:
        analysis = found["analysis"] or {}
        notes = (analysis.get("notes") or []) if analysis.get("model") != "regras" else []
        missing = "A análise de balanços deste cliente e exercício não tem rascunho de notas da IA."
    if not notes:
        raise HTTPException(404, missing)
    return replace_notes(session, document, [note for note in notes if isinstance(note, dict)], payload.revision)


@router.put("/{document}/ficha", status_code=204)
def save_profile(document: UUID, payload: ProfileIn, session: Session, request: Request):
    writing(request, session)
    call("SELECT naap_auth.notes_profile(%s, %s, %s)::text", session.digest, document,
         Jsonb(engine.clean_profile(payload.profile)))
    return Response(status_code=204)


@router.put("/{document}/valores")
def save_amounts(document: UUID, payload: AmountsIn, session: Session, request: Request):
    """Valores digitados nas notas (quando não há análise de balanços, ou para ajustar o que veio dela)."""
    writing(request, session)
    values, previous = engine.with_previous(balance_rules.clean_values(payload.values), payload.previous)
    call("SELECT naap_auth.notes_amounts(%s, %s, %s, 'manual', NULL)::text", session.digest, document,
         Jsonb({"valores": values, "anteriores": previous}))
    return detail(session, document)


@router.post("/{document}/valores/importar")
def import_amounts(document: UUID, session: Session, request: Request):
    """Atualiza os valores a partir da análise de balanços do mesmo cliente e exercício."""
    writing(request, session)
    analysis = sources(session, document)["analysis"]
    if not analysis:
        raise HTTPException(404, "Não há análise de balanços concluída deste cliente e exercício nas suas análises.")
    import_analysis(session, document, analysis)
    return detail(session, document)


@router.post("/{document}/previa")
def preview(document: UUID, payload: PreviewIn, session: Session):
    """Notas com os campos resolvidos e a conferência qualitativa (o que falta para publicar)."""
    member(session)
    ctx = context(load(session, document))
    notes = [note.model_dump() for note in payload.notes]
    rendered = engine.render(ctx, notes)
    return {"notes": rendered, "missing": sum(len(note["missing"]) for note in rendered),
            "text": engine.plain(rendered), "review": engine.review(ctx, notes, rendered)}


@router.get("/{document}/versoes")
def versions(document: UUID, session: Session):
    member(session)
    return call("SELECT naap_auth.notes_versions(%s, %s)", session.digest, document)


@router.get("/{document}/versoes/{version}")
def version(document: UUID, version: UUID, session: Session):
    member(session)
    return call("SELECT naap_auth.notes_version(%s, %s, %s)", session.digest, document, version)


@router.get("/{document}/notas.docx")
def download_docx(document: UUID, session: Session):
    member(session)
    doc = load(session, document)
    if not doc["notes"]:
        raise HTTPException(409, "Ainda não há notas para exportar.")
    content = engine.export_docx(doc["client"], doc["year"], engine.render(context(doc), doc["notes"]))
    name = f"notas-explicativas-{engine.slug(doc['client'])}-{doc['year']}.docx"
    return Response(content, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})
