from typing import Annotated

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict

from . import accounts, auth

router = APIRouter(prefix="/api/perfil/notificacoes")
ActiveSession = Annotated[auth.Session, Depends(auth.require_session)]


class Preferences(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    publications: bool
    changes: bool
    deadlines: bool


def preferences(session: auth.Session, choices: Preferences | None = None):
    connect = accounts.connect_general_admin if session.general else accounts.connect_api
    payload = Jsonb(choices.model_dump()) if choices else None
    try:
        with connect() as db:
            return db.execute("SELECT naap_auth.notification_preferences(%s, %s)",
                              (session.digest, payload)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(401, "Sua sessão encerrou. Entre novamente.") from exc


@router.get("", response_model=Preferences)
def read_preferences(session: ActiveSession):
    return preferences(session)


@router.put("", response_model=Preferences)
def save_preferences(choices: Preferences, session: ActiveSession, request: Request):
    auth.require_origin(request, required=True)
    auth.require_browser_session(request, session, required=True)
    return preferences(session, choices)
