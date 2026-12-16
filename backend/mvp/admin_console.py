"""Central técnica do administrador geral (migração 0038, infrastructure/auth/admin_console.sql).

O painel junta o que está gravado no banco (rotinas, filas, backups, entradas, IA) com o estado deste processo
da API (tempo no ar, laços ligados, canais e chaves configurados). Nada é estimado: sem registro, vem vazio.
"""
import os
import platform
from datetime import datetime, timezone
from typing import Literal

import psycopg
from fastapi import APIRouter, HTTPException, Query, Request

from . import access, accounts, auth, balance_ai, fiscal, notifier
from .general_admin import session_digest

router = APIRouter(prefix="/api/gestao/sistema")
STARTED_AT = datetime.now(timezone.utc)


def runtime() -> dict:
    flag = lambda name: os.environ.get(name, "1") != "0"  # noqa: E731
    return {
        "started_at": STARTED_AT.isoformat(),
        "python": platform.python_version(),
        "loops": {
            "pncp": flag("NAAP_NOTIFIER"), "notifications": flag("NAAP_NOTIFIER"), "backup": flag("NAAP_BACKUP_SCHEDULER"),
            "balance": flag("NAAP_BALANCE_WORKER"), "fiscal": flag("NAAP_FISCAL_MONITOR"),
        },
        "intervals": {"pncp_minutes": int(notifier.COLLECT_EVERY.total_seconds() // 60),
                      "notifications_seconds": notifier.DELIVER_EVERY, "fiscal_hours": fiscal.CHECK_EVERY // 3600},
        "running": {"pncp": notifier.status["running"], "fiscal": fiscal.status["running"]},
        "channels": notifier.available(),
        "ai": {"configured": balance_ai.configured(), "model": balance_ai.MODEL},
        "access": {"tunnel": bool(auth.TUNNEL_ORIGIN), "zero_trust": access.CONFIGURED,
                   "admin_emails": len(access.ADMIN_EMAILS)},
    }


def call(digest: str, sql: str, *params):
    try:
        with accounts.connect_general_admin() as db:
            return db.execute(sql, (digest, *params)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "A sessão não permite esta operação.") from exc


@router.get("")
def console(request: Request):
    digest = session_digest(request)
    return {**call(digest, "SELECT naap_auth.general_admin_console(%s)"), "runtime": runtime()}


@router.get("/logs")
def logs(request: Request, tipo: Literal["acessos", "envios", "administracao"] = "acessos",
         antes: datetime | None = None, limite: int = Query(50, ge=1, le=200)):
    digest = session_digest(request)
    items = call(digest, "SELECT naap_auth.general_admin_console_log(%s, %s, %s, %s)", tipo, antes, limite + 1)
    return {"items": items[:limite], "more": len(items) > limite}
