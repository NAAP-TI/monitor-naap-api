from typing import Annotated

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from . import accounts, auth

router = APIRouter(prefix="/api/perfil/carteiras")
Session = Annotated[auth.Session, Depends(auth.require_session)]
Municipality = Annotated[str, Path(pattern=r"^[0-9]{7}$")]
Cnpj = Annotated[str | None, Query(pattern=r"^[A-Z0-9]{12}[0-9]{2}$")]


class Note(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    content: Annotated[str, StringConstraints(max_length=2000)]
    revision: Annotated[int, Field(ge=0, le=2147483647)]


class NoteView(BaseModel):
    content: str
    revision: int
    # Falso quando o cliente saiu da carteira: a dona ainda lê a anotação, mas não edita (migração 0047).
    editable: bool = True


class KeptNote(BaseModel):
    ibge: str
    cnpj: str | None
    city: str
    name: str
    content: str


def note(session: auth.Session, municipality: str, cnpj: str | None, update: Note | None = None):
    if session.general or session.temporary:
        raise HTTPException(403, "As anotações pertencem à carteira do contador.")
    try:
        with accounts.connect_api() as db:
            content, revision = (update.content.strip(), update.revision) if update else (None, None)
            return db.execute("SELECT naap_auth.portfolio_note(%s, %s, %s, %s, %s)",
                              (session.digest, municipality, cnpj, content, revision)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(401, "Sua sessão encerrou. Entre novamente.") from exc
    except psycopg.errors.NoDataFound as exc:
        raise HTTPException(404, "Este cliente não está disponível na sua carteira.") from exc
    except psycopg.errors.SerializationFailure as exc:
        raise HTTPException(409, "A anotação foi alterada em outra tela. Carregue a versão salva.") from exc


@router.get("/anotacoes-guardadas", response_model=list[KeptNote])
def kept_notes(session: Session, request: Request):
    """Anotações da pessoa sobre clientes que não estão mais na carteira dela (só leitura)."""
    auth.require_browser_session(request, session, required=True)
    if session.general or session.temporary:
        return []
    try:
        with accounts.connect_api() as db:
            return db.execute("SELECT naap_auth.portfolio_notes_kept(%s)", (session.digest,)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(401, "Sua sessão encerrou. Entre novamente.") from exc


@router.get("/{municipality}/anotacao", response_model=NoteView)
def read_note(municipality: Municipality, session: Session, request: Request, cnpj: Cnpj = None):
    auth.require_browser_session(request, session, required=True)
    return note(session, municipality, cnpj)


@router.put("/{municipality}/anotacao", response_model=NoteView)
def save_note(municipality: Municipality, payload: Note, session: Session, request: Request, cnpj: Cnpj = None):
    auth.require_origin(request, required=True)
    auth.require_browser_session(request, session, required=True)
    if "\x00" in payload.content:
        raise HTTPException(422, "A anotação contém um caractere inválido.")
    return note(session, municipality, cnpj, payload)
