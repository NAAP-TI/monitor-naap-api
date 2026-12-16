"""Backup e restauração (Gestão > Backup e restauração).

O conteúdo da cópia é montado e restaurado pelo PostgreSQL (infrastructure/auth/backup.sql);
aqui ficam as rotas da Gestão, o arquivo .json.gz para baixar/enviar e o agendador diário.
"""
import asyncio
import gzip
import json
import logging
import os
import zlib
from datetime import datetime
from time import monotonic
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg
from fastapi import APIRouter, HTTPException, Request, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from . import accounts
from .general_admin import session_digest, validate_write_origin

router = APIRouter(prefix="/api/gestao/backups")
log = logging.getLogger("naap.backup")
MAX_UPLOAD = 50 * 1024 * 1024
MAX_EXPANDED = 400 * 1024 * 1024
LOCAL_TIME = ZoneInfo("America/Sao_Paulo")
SCHEDULER_INTERVAL = 10 * 60
CONFIRMATION = "RESTAURAR"


class NewBackup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: str | None = Field(default=None, max_length=200)


class Restore(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: Literal["RESTAURAR"]


class Schedule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool
    hour: int = Field(ge=0, le=23)
    keep: int = Field(ge=1, le=90)


def connect():
    db = accounts.connect_general_admin()
    # Montar ou restaurar a base inteira passa do limite de 5 s das demais rotas.
    db.execute("SET statement_timeout = '180s'")
    return db


def call(digest: str, sql: str, *params):
    try:
        with connect() as db:
            return db.execute(sql, (digest, *params)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "A sessão não permite esta operação.") from exc
    except psycopg.errors.NoDataFound as exc:
        raise HTTPException(404, "Este backup não existe mais.") from exc
    except psycopg.errors.ObjectNotInPrerequisiteState as exc:
        raise HTTPException(409, "Este backup é de outra versão do sistema. Atualize o sistema de destino para a "
                                 "mesma versão do backup antes de restaurar.") from exc
    except psycopg.errors.InvalidParameterValue as exc:
        raise HTTPException(422, "O arquivo não é um backup válido do NAAP Monitor.") from exc
    except psycopg.errors.IntegrityError as exc:
        # Restauração é uma transação só: nada foi alterado.
        raise HTTPException(409, "O backup tem dados inconsistentes e não foi restaurado. Nada foi alterado.") from exc


@router.get("")
def list_backups(request: Request):
    digest = session_digest(request)
    return call(digest, "SELECT naap_auth.general_admin_backups(%s)")


@router.post("", status_code=201)
def create_backup(command: NewBackup, request: Request):
    validate_write_origin(request)
    digest = session_digest(request, required=True)
    return call(digest, "SELECT naap_auth.general_admin_backup_create(%s, %s)", command.note)


@router.get("/{backup_id}/arquivo")
def download_backup(backup_id: UUID, request: Request):
    digest = session_digest(request, required=True)
    payload = call(digest, "SELECT naap_auth.general_admin_backup_payload(%s, %s)", backup_id)
    created = datetime.fromisoformat(payload["created_at"]).astimezone(LOCAL_TIME)
    content = gzip.compress(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode(), mtime=0)
    name = f"naap-monitor-backup-{created:%Y%m%d-%H%M}-v{payload['schema_version']}.json.gz"
    return Response(content, media_type="application/gzip",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


def read_upload(body: bytes) -> dict:
    if body[:2] == b"\x1f\x8b":
        inflater = zlib.decompressobj(wbits=31)
        try:
            body = inflater.decompress(body, MAX_EXPANDED)
        except zlib.error as exc:
            raise HTTPException(422, "O arquivo compactado está corrompido.") from exc
        if inflater.unconsumed_tail:
            raise HTTPException(413, "O backup descompactado passa do limite aceito.")
    try:
        payload = json.loads(body)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(422, "O arquivo não é um backup válido do NAAP Monitor.") from exc
    if not isinstance(payload, dict):
        raise HTTPException(422, "O arquivo não é um backup válido do NAAP Monitor.")
    return payload


@router.post("/enviar", status_code=201)
async def upload_backup(request: Request, note: str | None = None):
    validate_write_origin(request)
    digest = session_digest(request, required=True)
    if note is not None and len(note) > 200:
        raise HTTPException(422, "A observação pode ter até 200 caracteres.")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_UPLOAD:
            raise HTTPException(413, "O arquivo passa de 50 MB.")
    payload = await run_in_threadpool(read_upload, bytes(body))
    return await run_in_threadpool(call, digest, "SELECT naap_auth.general_admin_backup_upload(%s, %s, %s)",
                                   Jsonb(payload), note)


@router.post("/{backup_id}/restaurar")
def restore_backup(backup_id: UUID, command: Restore, request: Request):
    validate_write_origin(request)
    digest = session_digest(request, required=True)
    log.warning("Restauração da cópia %s solicitada", backup_id)
    return call(digest, "SELECT naap_auth.general_admin_backup_restore(%s, %s)", backup_id)


@router.delete("/{backup_id}", status_code=204)
def delete_backup(backup_id: UUID, request: Request):
    validate_write_origin(request)
    digest = session_digest(request, required=True)
    call(digest, "SELECT naap_auth.general_admin_backup_delete(%s, %s)::text", backup_id)
    return Response(status_code=204)


@router.put("/agenda", status_code=204)
def update_schedule(command: Schedule, request: Request):
    validate_write_origin(request)
    digest = session_digest(request, required=True)
    call(digest, "SELECT naap_auth.general_admin_backup_settings(%s, %s, %s, %s)::text",
         command.enabled, command.hour, command.keep)
    return Response(status_code=204)


# ---------- Agendador ----------

def run_scheduled() -> str | None:
    with connect() as db:
        created = db.execute("SELECT naap_auth.backup_scheduled_run()").fetchone()[0]
    return str(created) if created else None


def report_job(ok: bool, started: float, error: str | None, created: str | None):
    # Última verificação do agendador para a central técnica (naap_auth.job_run, migração 0038).
    try:
        with accounts.connect_general_admin() as db:
            db.execute("SELECT naap_auth.job_report('backup-agendado', %s, %s, %s, %s)",
                       (ok, int((monotonic() - started) * 1000), error, Jsonb({"created": created} if created else {})))
    except psycopg.Error:
        log.warning("Não foi possível registrar a execução do agendador de backup.")


async def scheduler():
    while True:
        started = monotonic()
        try:
            created = await run_in_threadpool(run_scheduled)
            if created:
                log.info("Cópia automática %s criada", created)
            await run_in_threadpool(report_job, True, started, None, created)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - o agendador não pode derrubar a API
            log.exception("Falha na cópia automática; nova tentativa em %s s", SCHEDULER_INTERVAL)
            await run_in_threadpool(report_job, False, started, (str(exc) or type(exc).__name__)[:300], None)
        await asyncio.sleep(SCHEDULER_INTERVAL)


def start() -> list[asyncio.Task]:
    if os.environ.get("NAAP_BACKUP_SCHEDULER", "1") == "0":
        return []
    return [asyncio.create_task(scheduler(), name="naap-backup-scheduler")]
