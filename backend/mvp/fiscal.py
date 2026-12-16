"""Situação fiscal dos municípios (migração 0035, infrastructure/auth/fiscal_monitor.sql).

Fontes públicas e gratuitas do Tesouro Nacional, sem certificado nem cadastro:
- CAUC: relatório diário com todos os municípios (CSV no portal de dados abertos Tesouro Transparente).
  Cada exigência traz a data de validade da comprovação ou "!" quando o CAUC não conseguiu comprovar.
- Siconfi: extrato de entregas (RREO, RGF, DCA, MSC) pela API aberta, só para os municípios atendidos.

O monitor roda dentro da API (tarefa asyncio no lifespan) com o papel de banco do notificador. A comparação com
o dia anterior e os alertas ficam no banco (naap_auth.fiscal_cauc_ingest). NAAP_FISCAL_MONITOR=0 desliga.
"""

import asyncio
import csv
import io
import logging
import os
import re
from datetime import date, datetime, timedelta, timezone
from typing import Annotated

import httpx
import psycopg
from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb

from . import accounts, auth, notifier, permissions

log = logging.getLogger("naap.fiscal")
router = APIRouter(prefix="/api")
BRT = timezone(timedelta(hours=-3), "BRT")
CAUC_DATASET = os.environ.get(
    "NAAP_CAUC_DATASET_URL",
    "https://www.tesourotransparente.gov.br/ckan/api/3/action/package_show?id=72b5f371-0c35-4613-8076-c99c821a6410")
# Endereço do CSV conhecido em 2026-12; usado se o catálogo do portal não responder.
CAUC_FALLBACK = (
    "https://www.tesourotransparente.gov.br/ckan/dataset/72b5f371-0c35-4613-8076-c99c821a6410/resource/"
    "07af297a-5e59-494a-a88a-55ddfd2f4b01/download/relatorio-situacao-de-varios-entes---municipios---uf-todas---abrangencia-1.csv")
SICONFI_URL = os.environ.get("NAAP_SICONFI_URL", "https://apidatalake.tesouro.gov.br/ords/siconfi/tt/extrato_entregas")
CHECK_EVERY = 3 * 3600  # Confere a cada 3 h se o Tesouro publicou um relatório novo.
SICONFI_PACE = 1.0  # Um município por segundo: a API é pública e compartilhada.
BATCH = 300
LOCK = "naap-fiscal-monitor"
ITEM = re.compile(r"[1-9](\.[0-9]{1,2}){1,2}")
ROMAN = re.compile(r"(I|II|III|IV|V|VI|VII|VIII|IX|X)")
USER_AGENT = "NAAP-Monitor/1.0 (monitor de dados abertos)"

status = {"running": False}


class SourceError(Exception):
    pass


# ---------- Leitura do CSV do CAUC ----------

def decode(raw: bytes) -> str:
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw.decode("latin-1")  # O Tesouro publica em ISO-8859-1.


def cauc_value(raw: str) -> str:
    """Normaliza a célula: data (dd/mm/aa ou dd/mm/aaaa) vira ISO; "!" fica; "Desabilitado" vira 'desabilitado'."""
    value = (raw or "").strip()
    match = re.fullmatch(r"([0-9]{2})/([0-9]{2})/([0-9]{2}|[0-9]{4})", value)
    if match:
        day, month, year = int(match[1]), int(match[2]), int(match[3])
        try:
            return date(year + 2000 if year < 100 else year, month, day).isoformat()
        except ValueError:
            return ""
    if value == "!":
        return "!"
    if value.lower().startswith("desabilitado"):
        return "desabilitado"
    return value[:40]


def parse_cauc(raw: bytes) -> dict:
    """Devolve {"searched": date, "rows": [...], "legend": [...]} a partir do CSV do CAUC (municípios)."""
    rows = list(csv.reader(io.StringIO(decode(raw)), delimiter=";"))
    searched = None
    header = None
    data, legend = [], []
    section = ""
    in_legend = False
    for row in rows:
        if not row or not any(cell.strip() for cell in row):
            continue
        first = row[0].strip()
        if searched is None and (match := re.search(r"Data da Pesquisa:\s*([0-9]{2})/([0-9]{2})/([0-9]{4})", first)):
            searched = date(int(match[3]), int(match[2]), int(match[1]))
            continue
        if header is None:
            if first == "UF":
                header = [cell.strip() for cell in row]
            continue
        if first.lower().startswith("código do") or first.lower().startswith("codigo do"):
            in_legend = True
            continue
        if in_legend:
            label = row[1].strip() if len(row) > 1 else ""
            if ROMAN.fullmatch(first):
                section = label
            elif ITEM.fullmatch(first) and section:
                legend.append({"code": first, "section": section, "label": label})
            continue
        if not re.fullmatch(r"[A-Z]{2}", first):
            continue
        record = dict(zip(header, (cell.strip() for cell in row)))
        code = re.sub(r"\D", "", record.get("Código IBGE", record.get("Codigo IBGE", "")))
        if len(code) != 7:
            continue
        items = {key: cauc_value(record.get(key, "")) for key in header if ITEM.fullmatch(key)}
        data.append({"ibge": code, "uf": first, "name": record.get("Nome do Ente Federado", "")[:120],
                     "population": re.sub(r"\D", "", record.get("População", record.get("Populacao", ""))),
                     "items": items})
    if header is None or searched is None or not data:
        raise SourceError("O arquivo do CAUC mudou de formato (cabeçalho, data da pesquisa ou linhas ausentes).")
    # Subitens (2.1.1) herdam o rótulo do item pai na legenda quando o rótulo é curto (ex.: "Transferegov.br").
    parents = {entry["code"]: entry["label"] for entry in legend}
    for entry in legend:
        parent = entry["code"].rsplit(".", 1)[0]
        if entry["code"].count(".") == 2 and parent in parents and len(entry["label"]) < 40:
            entry["label"] = f"{parents[parent]}: {entry['label']}"
    # Só as exigências que são colunas do relatório (a legenda também traz itens agrupadores e futuros).
    columns = {key for key in header if ITEM.fullmatch(key)}
    return {"searched": searched, "rows": data, "legend": [entry for entry in legend if entry["code"] in columns]}


# ---------- Extrato do Siconfi ----------

def compact_deliveries(items: list[dict]) -> list[dict]:
    keep = []
    for item in items:
        keep.append({
            "institution": str(item.get("instituicao") or "")[:160],
            "deliverable": str(item.get("entregavel") or "")[:120],
            "period": item.get("periodo"),
            "periodicity": str(item.get("periodicidade") or "")[:2],
            "status": item.get("status_relatorio"),
            "date": str(item.get("data_status") or "")[:25] or None,
            "form": item.get("forma_envio"),
        })
    keep.sort(key=lambda row: (row["institution"], row["deliverable"], row["period"] or 0))
    return keep


# ---------- Banco ----------

def db_value(sql, *params):
    with notifier.connect() as db:
        return db.execute(sql, params).fetchone()[0]


async def db(sql, *params):
    return await asyncio.to_thread(db_value, sql, *params)


def try_lock():
    connection = notifier.connect()
    if connection.execute("SELECT pg_try_advisory_lock(hashtextextended(%s, 0))", (LOCK,)).fetchone()[0]:
        return connection
    connection.close()
    return None


async def report(source, ok, marker=None, searched=None, error=None):
    await db("SELECT naap_auth.fiscal_source_report(%s, %s, %s, %s, %s)::text", source, ok, marker, searched,
             (error or "")[:300] or None)


# ---------- Coleta ----------

def client():
    return httpx.AsyncClient(timeout=httpx.Timeout(60, connect=10), follow_redirects=True,
                             headers={"User-Agent": USER_AGENT})


async def cauc_resource(http) -> tuple[str, str | None]:
    """Endereço e data de modificação do CSV de municípios, pelo catálogo do portal (com reserva fixa)."""
    try:
        response = await http.get(CAUC_DATASET)
        response.raise_for_status()
        for resource in response.json()["result"]["resources"]:
            name = (resource.get("name") or "").lower()
            if "munic" in name and (resource.get("format") or "").lower() == "csv" and resource.get("url", "").startswith("https://"):
                return resource["url"], resource.get("last_modified") or resource.get("metadata_modified")
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        log.warning("Catálogo do Tesouro Transparente indisponível (%s); usando o endereço conhecido do CSV.", exc)
    return CAUC_FALLBACK, None


async def collect_cauc(state: dict) -> int:
    async with client() as http:
        url, modified = await cauc_resource(http)
        if modified and modified == (state.get("cauc") or {}).get("marker"):
            return 0  # Arquivo já carregado.
        try:
            response = await http.get(url)
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise SourceError(f"Falha ao baixar o CSV do CAUC: {exc}") from exc
    parsed = await asyncio.to_thread(parse_cauc, response.content)
    if parsed["legend"]:
        await db("SELECT naap_auth.fiscal_cauc_legend(%s)", Jsonb(parsed["legend"]))
    raised = 0
    rows = parsed["rows"]
    for start in range(0, len(rows), BATCH):
        raised += await db("SELECT naap_auth.fiscal_cauc_ingest(%s, %s)", parsed["searched"], Jsonb(rows[start:start + BATCH]))
    await report("cauc", True, modified or parsed["searched"].isoformat(), parsed["searched"])
    log.info("CAUC de %s: %s municípios, %s alerta(s).", parsed["searched"], len(rows), raised)
    return raised


async def fetch_siconfi(http, code: str, year: int) -> list[dict]:
    items, offset = [], 0
    for _ in range(5):
        response = await http.get(SICONFI_URL, params={"id_ente": code, "an_referencia": year, "offset": offset})
        response.raise_for_status()
        data = response.json()
        items += data.get("items") or []
        if not data.get("hasMore"):
            break
        offset += int(data.get("limit") or 5000)
    return compact_deliveries(items)


async def collect_siconfi(state: dict, *, force: bool = False) -> int:
    today = datetime.now(BRT).date()
    last = (state.get("siconfi") or {}).get("last_ok_at")
    done_today = bool(last) and datetime.fromisoformat(last).astimezone(BRT).date() == today
    if done_today and not force:
        return 0
    targets = await db("SELECT naap_auth.fiscal_targets()")
    failures = 0
    async with client() as http:
        for code in targets:
            for year in (today.year, today.year - 1):
                try:
                    deliveries = await fetch_siconfi(http, code, year)
                except (httpx.HTTPError, ValueError) as exc:
                    failures += 1
                    log.warning("Siconfi (%s/%s): %s", code, year, exc)
                    continue
                await db("SELECT naap_auth.fiscal_siconfi_store(%s, %s, %s)::text", code, year, Jsonb(deliveries))
                await asyncio.sleep(SICONFI_PACE)
    if targets and failures == 2 * len(targets):
        raise SourceError("A API do Siconfi não respondeu para nenhum município.")
    await report("siconfi", True, None, today)
    return len(targets)


async def collect_once():
    lock = await asyncio.to_thread(try_lock)
    if lock is None:
        return  # Outra instância da API está coletando.
    status["running"] = True
    try:
        state = await db("SELECT naap_auth.fiscal_source_state()")
        for source, step in (("cauc", collect_cauc), ("siconfi", collect_siconfi)):
            try:
                await step(state)
            except (SourceError, httpx.HTTPError) as exc:
                log.warning("%s: %s", source, exc)
                await report(source, False, error=str(exc))
        await db("SELECT naap_auth.fiscal_housekeeping()::text")
    finally:
        status["running"] = False
        await asyncio.to_thread(lock.close)


async def loop():
    await asyncio.sleep(30)  # Deixa a API subir antes da primeira coleta.
    while True:
        try:
            await collect_once()
        except asyncio.CancelledError:
            raise
        except psycopg.Error as exc:
            log.warning("Situação fiscal: banco indisponível (%s).", exc.sqlstate or type(exc).__name__)
        except Exception:  # noqa: BLE001
            log.exception("Situação fiscal: coleta falhou.")
        await asyncio.sleep(CHECK_EVERY)


def start() -> list[asyncio.Task]:
    if os.environ.get("NAAP_FISCAL_MONITOR", "1") == "0":
        return []
    return [asyncio.create_task(loop())]


# ---------- Rota da tela ----------

@router.get("/situacao-fiscal")
def overview(session: Annotated[auth.Session, Depends(permissions.require_feature("situacao-fiscal"))]):
    try:
        if session.general:
            with accounts.connect_general_admin() as connection:
                data = connection.execute("SELECT naap_auth.general_admin_fiscal_overview(%s)", (session.digest,)).fetchone()[0]
        else:
            with accounts.connect_api() as connection:
                data = connection.execute("SELECT naap_auth.member_fiscal_overview(%s)", (session.digest,)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "A situação fiscal não está liberada para o seu perfil.") from exc
    for source in (data.get("sources") or {}).values():
        source.pop("marker", None)
    return {**data, "running": status["running"]}
