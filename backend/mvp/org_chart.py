"""Organograma das equipes e sinal de presença (migração 0030, infrastructure/auth/org_chart.sql).

Diretoria no topo, líderes e contadores por grupo, com cargo, carteira e presença (online, ausente, offline).
Quem vê: função "organograma" (padrão: diretor financeiro e líder) e a administração geral.
"""

from typing import Annotated

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict

from . import accounts, auth, permissions

router = APIRouter(prefix="/api")


class PresenceIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    active: bool


@router.get("/organograma")
def org_chart(session: Annotated[auth.Session, Depends(permissions.require_feature("organograma"))]):
    try:
        if session.general:
            with accounts.connect_general_admin() as db:
                return db.execute("SELECT naap_auth.general_admin_org_chart(%s)", (session.digest,)).fetchone()[0]
        if session.temporary:
            raise HTTPException(403, "Esta visão pertence às contas da equipe.")
        with accounts.connect_api() as db:
            return db.execute("SELECT naap_auth.member_org_chart(%s)", (session.digest,)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "O organograma não está liberado para o seu perfil.") from exc


@router.post("/presenca", status_code=204)
def presence(payload: PresenceIn, request: Request, session: Annotated[auth.Session, Depends(auth.require_session)]):
    """Sinal leve da SPA aberta (a cada minuto). Administração geral e contas temporárias não aparecem."""
    auth.require_origin(request, required=True)
    auth.require_browser_session(request, session, required=True)
    if session.general or session.temporary:
        return Response(status_code=204)
    try:
        with accounts.connect_api() as db:
            db.execute("SELECT naap_auth.member_presence(%s, %s)", (session.digest, payload.active))
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(401, "Sua sessão encerrou. Entre novamente.") from exc
    return Response(status_code=204)
