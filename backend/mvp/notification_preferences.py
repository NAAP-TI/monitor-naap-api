"""Notificações da conta: serviços monitorados, canais de envio e alertas do sino."""

import re
import secrets
from typing import Annotated, Literal

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from starlette.concurrency import run_in_threadpool

from . import accounts, auth, notifier

router = APIRouter(prefix="/api")
ActiveSession = Annotated[auth.Session, Depends(auth.require_session)]
Channel = Literal["email", "telegram", "slack", "whatsapp"]
Topic = Literal["publications", "changes", "deadlines", "contracts", "notices", "requests", "fiscal"]
EMAIL = re.compile(r"[^@\s]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}\Z")
SLACK = re.compile(r"[UWCGD][A-Z0-9]{6,20}\Z")
LABELS = {"email": "e-mail", "telegram": "Telegram", "slack": "Slack", "whatsapp": "WhatsApp"}


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Preferences(Strict):
    publications: bool
    changes: bool
    deadlines: bool
    contracts: bool
    notices: bool
    requests: bool
    fiscal: bool = True  # Situação fiscal (CAUC), migração 0035.
    deadline_days: Annotated[int, Field(ge=1, le=7)]
    paused: bool


class ChannelIn(Strict):
    address: Annotated[str, Field(max_length=254)] = ""
    enabled: bool
    topics: Annotated[list[Topic], Field(max_length=7)]

    @field_validator("topics")
    @classmethod
    def distinct(cls, topics):
        if len(set(topics)) != len(topics):
            raise ValueError("Tópicos repetidos.")
        return topics


class Settings(Strict):
    preferences: Preferences
    channels: dict[Channel, ChannelIn] = {}

    @model_validator(mode="after")
    def normalize(self):
        for name, channel in self.channels.items():
            channel.address = normalize_address(name, channel.address.strip())
            if channel.enabled and not channel.address and name != "telegram":
                raise ValueError(f"Informe o endereço do canal {LABELS[name]} antes de ativá-lo.")
        return self


def normalize_address(channel: str, value: str) -> str:
    if not value or channel == "telegram":
        return value
    if channel == "email":
        if not EMAIL.fullmatch(value):
            raise ValueError("Informe um e-mail válido.")
        return value.lower()
    if channel == "whatsapp":
        digits = re.sub(r"[\s().+-]", "", value)
        if not digits.isdigit():
            raise ValueError("Informe o WhatsApp só com números, com DDD.")
        if len(digits) in (10, 11):
            digits = "55" + digits  # Número nacional: inclui o código do Brasil.
        if not 12 <= len(digits) <= 15:
            raise ValueError("Informe o WhatsApp com DDD (ex.: 98 99999-0000) ou com o código do país.")
        return digits
    value = value.upper()
    if not SLACK.fullmatch(value):
        raise ValueError("Informe o ID de membro do Slack (ex.: U01AB2CD3EF) ou o ID de um canal.")
    return value


def call(session: auth.Session, sql: str, *params):
    if session.general or session.temporary:
        raise HTTPException(403, "As notificações acompanham a carteira das contas de contador e liderança.")
    try:
        with accounts.connect_api() as db:
            return db.execute(sql, params).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(401, "Sua sessão encerrou. Entre novamente.") from exc
    except psycopg.errors.NoDataFound as exc:
        raise HTTPException(409, "Salve o endereço do canal antes de testar.") from exc
    except psycopg.errors.UniqueViolation as exc:
        raise HTTPException(429, "Aguarde um minuto antes de enviar outro teste por este canal.") from exc
    except (psycopg.errors.CheckViolation, psycopg.errors.InvalidParameterValue) as exc:
        raise HTTPException(422, "Revise as preferências informadas.") from exc


def writing(request: Request, session: auth.Session):
    auth.require_origin(request, required=True)
    auth.require_browser_session(request, session, required=True)


async def describe(data: dict, session: auth.Session) -> dict:
    # Catálogo: só os tipos de notificação liberados para a pessoa, com o que cada um representa.
    catalog = await run_in_threadpool(call, session, "SELECT naap_auth.member_notification_catalog(%s)", session.digest)
    return {**data, "catalog": catalog, "available": notifier.available(), "telegram_bot": await notifier.telegram_bot(),
            "monitor": {key: notifier.status[key] for key in ("last_collect_at", "last_collect_error", "running")}}


@router.get("/perfil/notificacoes")
async def read_settings(session: ActiveSession):
    data = await run_in_threadpool(call, session, "SELECT naap_auth.notification_settings(%s, NULL)", session.digest)
    return await describe(data, session)


@router.put("/perfil/notificacoes")
async def save_settings(choices: Settings, session: ActiveSession, request: Request):
    writing(request, session)
    payload = {"preferences": choices.preferences.model_dump(),
               "channels": {name: channel.model_dump() for name, channel in choices.channels.items()}}
    data = await run_in_threadpool(call, session, "SELECT naap_auth.notification_settings(%s, %s)",
                                   session.digest, Jsonb(payload))
    return await describe(data, session)


@router.post("/perfil/notificacoes/telegram")
async def link_telegram(session: ActiveSession, request: Request):
    writing(request, session)
    if session.general or session.temporary:
        raise HTTPException(403, "As notificações acompanham a carteira das contas de contador e liderança.")
    bot = await notifier.telegram_bot()
    if not bot:
        raise HTTPException(503, "O Telegram ainda não foi configurado no servidor.")
    code = secrets.token_urlsafe(24)
    await run_in_threadpool(call, session, "SELECT naap_auth.notification_telegram_code(%s, %s)::text",
                            session.digest, code)
    return {"link": f"https://t.me/{bot}?start={code}"}


@router.post("/perfil/notificacoes/{channel}/teste", status_code=202)
def test_channel(channel: Channel, session: ActiveSession, request: Request):
    writing(request, session)
    if not notifier.available()[channel]:
        raise HTTPException(503, f"O canal {LABELS[channel]} ainda não foi configurado no servidor.")
    call(session, "SELECT naap_auth.notification_test(%s, %s)::text", session.digest, channel)
    return Response(status_code=202)


@router.get("/alertas")
def alerts(session: ActiveSession):
    if session.general or session.temporary:
        return {"unread": 0, "items": []}
    return call(session, "SELECT naap_auth.member_alerts(%s, false)", session.digest)


@router.post("/alertas/lidos")
def mark_read(session: ActiveSession, request: Request):
    writing(request, session)
    return call(session, "SELECT naap_auth.member_alerts(%s, true)", session.digest)
