"""Gestão > Consumo de IA: tokens e custo estimado por pessoa e limite mensal (infrastructure/auth/ai_usage.sql).

O registro de cada chamada é feito pelas ferramentas que usam IA (hoje, balance.py). O limite vale por mês do
calendário no horário de Brasília: um padrão para todos e, se a Gestão quiser, um limite próprio por pessoa.
"""
import re
from datetime import date

import psycopg
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from . import accounts
from .general_admin import session_digest, validate_write_origin

router = APIRouter(prefix="/api/gestao/ia")
MAX_LIMIT = 1_000_000_000


class DefaultLimit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    limit: int = Field(ge=0, le=MAX_LIMIT)


class AccountLimit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    limit: int | None = Field(default=None, ge=0, le=MAX_LIMIT)


def call(digest: str, sql: str, *params):
    try:
        with accounts.connect_general_admin() as db:
            return db.execute(sql, (digest, *params)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "A sessão não permite esta operação.") from exc
    except psycopg.errors.NoDataFound as exc:
        raise HTTPException(404, "Pessoa não encontrada. Atualize a página.") from exc


@router.get("")
def usage(request: Request, mes: str | None = None):
    digest = session_digest(request)
    month = None
    if mes:
        if not re.fullmatch(r"20[0-9]{2}-(0[1-9]|1[0-2])", mes):
            raise HTTPException(422, "Mês inválido. Use AAAA-MM.")
        month = date(int(mes[:4]), int(mes[5:]), 1)
    return call(digest, "SELECT naap_auth.general_admin_ai_usage(%s, %s)", month)


@router.put("/limite", status_code=204)
def set_default_limit(payload: DefaultLimit, request: Request):
    validate_write_origin(request)
    digest = session_digest(request, required=True)
    call(digest, "SELECT naap_auth.general_admin_ai_default_limit(%s, %s)", payload.limit)
    return Response(status_code=204)


@router.put("/pessoas/{username}", status_code=204)
def set_account_limit(username: str, payload: AccountLimit, request: Request):
    validate_write_origin(request)
    digest = session_digest(request, required=True)
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,63}", username):
        raise HTTPException(404, "Pessoa não encontrada. Atualize a página.")
    call(digest, "SELECT naap_auth.general_admin_ai_account_limit(%s, %s, %s)", username, payload.limit)
    return Response(status_code=204)
