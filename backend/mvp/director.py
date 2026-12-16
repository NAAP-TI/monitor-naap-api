"""Área do diretor financeiro (migração 0031, infrastructure/auth/director_scope.sql).

O diretor não tem carteira: o painel e os alertas cobrem todos os clientes ativos de todos os grupos.
Os números vêm só do que o monitor do PNCP gravou (naap_auth.pncp_record).
"""

from typing import Annotated

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query

from . import accounts, auth

router = APIRouter(prefix="/api")


@router.get("/diretoria/panorama")
def panorama(session: Annotated[auth.Session, Depends(auth.require_session)],
             itens: Annotated[int, Query(ge=1, le=200)] = 12):
    if session.general or session.temporary:
        raise HTTPException(403, "O panorama da empresa é do perfil de diretor financeiro.")
    try:
        with accounts.connect_api() as db:
            return db.execute("SELECT naap_auth.member_bid_panorama(%s, %s)", (session.digest, itens)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "O panorama da empresa é do perfil de diretor financeiro.") from exc
