"""Painel do cliente da carteira (migração 0042, infrastructure/auth/client_panel.sql).

GET /api/carteira/cliente abre o cliente para qualquer perfil com ele na carteira (migração 0044) e devolve,
para quem tem Licitações liberada, o que o monitor do PNCP já gravou para a prefeitura ou entidade.
GET /api/carteira/cliente/pncp consulta o PNCP na hora (propostas em aberto e atualizações dos últimos
dias) só para aquele cliente, sem gravar nada nem gerar alertas: serve para o cliente que o monitor ainda
não acompanha e para conferir o que mudou desde a última coleta.
GET/PUT /api/carteira/cliente/alertas liga e desliga os alertas de licitação de um cliente (migração 0043).
"""

import asyncio
from datetime import datetime, timedelta
from typing import Annotated

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict

from . import accounts, auth, notifier, pncp

router = APIRouter(prefix="/api/carteira/cliente")
Session = Annotated[auth.Session, Depends(auth.require_session)]
City = Annotated[str, Query(pattern=r"^[0-9]{7}$")]
Cnpj = Annotated[str | None, Query(pattern=r"^[A-Z0-9]{12}[0-9]{2}$")]
LIVE_SECONDS = 30
UPDATED_DAYS = 10
MAX_ENTITIES = 4


def panel(session: auth.Session, ibge: str, cnpj: str | None) -> dict:
    if session.general or session.temporary:
        raise HTTPException(403, "O painel do cliente é das contas com carteira.")
    try:
        with accounts.connect_api() as db:
            return db.execute("SELECT naap_auth.member_client_panel(%s, %s, %s)", (session.digest, ibge, cnpj)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, exc.diag.message_primary or "Este cliente não está na sua carteira.") from exc
    except psycopg.errors.InvalidParameterValue as exc:
        raise HTTPException(422, "Cliente inválido.") from exc


@router.get("")
def stored(session: Session, ibge: City, cnpj: Cnpj = None):
    return panel(session, ibge, cnpj)


def card(item: dict) -> dict:
    value = item.get("value")
    return {
        "kind": "compra", "control": item["id"], "cnpj": item["cnpj"], "title": (item.get("title") or "")[:400],
        "organization": item.get("organization"), "sphere": item.get("sphere"), "status": item.get("status"),
        "modality": item.get("modality"),
        "supplier": None, "value": float(value) if value else None,
        "published_at": notifier.moment(item.get("published")), "updated_at": notifier.moment(item.get("updated")),
        "deadline_at": notifier.moment(item.get("deadline")), "link": item.get("portal_url"),
    }


async def query(url: str, params: dict, gate: asyncio.Semaphore) -> list[dict]:
    async with gate:
        collected, page, total = [], 1, 1
        while page <= min(total, 4):
            await asyncio.sleep(notifier.PNCP_PACE)
            items, total = await pncp.fetch_monitor_page(url, {**params, "pagina": page})
            collected.extend(items)
            page += 1
        return collected


async def live_search(scopes: list[dict]) -> dict:
    """Propostas abertas + atualizações recentes. O PNCP recusa rajadas: o que falhar é tentado mais uma vez."""
    today = datetime.now(notifier.BRT).date()
    since = (today - timedelta(days=UPDATED_DAYS)).strftime("%Y%m%d")
    specs = []
    for scope in scopes:
        base = {"tamanhoPagina": 50, **scope}
        specs.append((pncp.OPEN_PROPOSALS_URL, {**base, "dataFinal": (today + timedelta(days=60)).strftime("%Y%m%d")}))
        specs += [(pncp.UPDATES_URL, {**base, "dataInicial": since, "dataFinal": today.strftime("%Y%m%d"),
                                      "codigoModalidadeContratacao": modality}) for modality in pncp.ALL_MODALITIES]
    if not specs:
        return {"ok": True, "partial": False, "records": [], "days": UPDATED_DAYS}

    async def run(batch, width):
        gate = asyncio.Semaphore(width)
        return await asyncio.gather(*(query(url, params, gate) for url, params in batch), return_exceptions=True)

    async def both():
        results = await run(specs, 3)
        failed = [index for index, result in enumerate(results) if isinstance(result, BaseException)]
        if failed and len(failed) < len(specs):
            await asyncio.sleep(1.5)
            for index, result in zip(failed, await run([specs[index] for index in failed], 2)):
                results[index] = result
        return results

    results = await asyncio.wait_for(both(), LIVE_SECONDS)
    found, failures = {}, 0
    for result in results:
        if isinstance(result, BaseException):
            failures += 1
            continue
        for item in result:
            found[item["id"]] = card(item)
    if failures == len(results):
        raise pncp.PncpError("O PNCP não respondeu agora.")
    return {"ok": True, "partial": failures > 0, "records": list(found.values()), "days": UPDATED_DAYS}


@router.get("/pncp")
async def live(session: Session, ibge: City, cnpj: Cnpj = None):
    # Confere acesso antes de ir ao PNCP (mesma regra do painel gravado).
    data = await asyncio.to_thread(panel, session, ibge, cnpj)
    if not data["bids"]:
        raise HTTPException(403, "As licitações não estão liberadas para o seu perfil. Peça à administração.")
    client = data["client"]
    if cnpj:
        scopes = [{"cnpj": cnpj}]
    elif client["whole"]:
        scopes = [{"codigoMunicipioIbge": ibge}]
    else:  # Só algumas entidades do município estão na carteira.
        scopes = [{"cnpj": entity["cnpj"]} for entity in client["entities"][:MAX_ENTITIES]]
    try:
        return await live_search(scopes)
    except (pncp.PncpError, TimeoutError) as exc:
        message = str(exc) if isinstance(exc, pncp.PncpError) else "O PNCP demorou para responder."
        return {"ok": False, "message": message or "O PNCP não respondeu agora.", "records": []}


# ---------- Alertas por cliente (migração 0043) ----------

class AlertsIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    enabled: bool


def member_only(session: auth.Session):
    if session.general or session.temporary:
        raise HTTPException(403, "Os alertas por cliente são das contas com carteira.")


@router.get("/alertas")
def mutes(session: Session):
    member_only(session)
    with accounts.connect_api() as db:
        return db.execute("SELECT naap_auth.member_client_mutes(%s)", (session.digest,)).fetchone()[0]


@router.put("/alertas", status_code=204)
def set_alerts(payload: AlertsIn, session: Session, request: Request, ibge: City, cnpj: Cnpj = None):
    auth.require_origin(request, required=True)
    auth.require_browser_session(request, session, required=True)
    member_only(session)
    try:
        with accounts.connect_api() as db:
            db.execute("SELECT naap_auth.member_client_alerts(%s, %s, %s, %s)::text",
                       (session.digest, ibge, cnpj, payload.enabled))
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, exc.diag.message_primary or "Este cliente não está na sua carteira.") from exc
    return Response(status_code=204)
