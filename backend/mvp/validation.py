"""Validação de clientes: código IBGE oficial, dígitos do CNPJ e município de sede do CNPJ.

O município vem da tabela oficial do IBGE (municipios.py), então nome e código nunca ficam trocados.
O CNPJ tem os dígitos conferidos localmente e a sede consultada na Receita (BrasilAPI) ou no PNCP;
as respostas ficam em naap_auth.cnpj_directory por 30 dias.
"""

import logging
import re
import unicodedata
from typing import Annotated

import httpx
import psycopg
from fastapi import APIRouter, Depends, HTTPException

from . import accounts, auth
from .municipios import MUNICIPIOS

router = APIRouter(prefix="/api")
Session = Annotated[auth.Session, Depends(auth.require_session)]
log = logging.getLogger("naap.validation")
CNPJ_PATTERN = re.compile(r"[A-Z0-9]{12}[0-9]{2}")
RECEITA_URL = "https://brasilapi.com.br/api/cnpj/v1/{cnpj}"
PNCP_UNITS_URL = "https://pncp.gov.br/api/pncp/v1/orgaos/{cnpj}/unidades"
HEADERS = {"User-Agent": "NAAP-Monitor/2.0", "Accept": "application/json"}
CACHE_DAYS = 30


def fold(value: str) -> str:
    plain = unicodedata.normalize("NFD", value or "").encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", plain).strip().lower()


def municipality(code: str) -> tuple[str, str]:
    """Nome oficial e UF do município, ou 422 se o código não existe no IBGE."""
    found = MUNICIPIOS.get(code or "")
    if not found:
        raise HTTPException(422, f"O código IBGE {code} não corresponde a nenhum município brasileiro.")
    return found


def normalize_cnpj(raw: str) -> str:
    return re.sub(r"[.\s/-]", "", raw or "").upper()


def cnpj_valid(cnpj: str) -> bool:
    if not CNPJ_PATTERN.fullmatch(cnpj) or re.fullmatch(r"(\d)\1{13}", cnpj):
        return False

    def digit(body: str) -> int:
        total, weight = 0, 2
        for char in reversed(body):
            total += (ord(char) - 48) * weight
            weight = 2 if weight == 9 else weight + 1
        rest = total % 11
        return 0 if rest < 2 else 11 - rest

    first = digit(cnpj[:12])
    return cnpj[12:] == f"{first}{digit(cnpj[:12] + str(first))}"


def require_cnpj(raw: str) -> str:
    cnpj = normalize_cnpj(raw)
    if not cnpj_valid(cnpj):
        raise HTTPException(422, "CNPJ inválido: confira os dígitos verificadores.")
    return cnpj


def city_code(name: str, uf: str) -> str | None:
    wanted = (fold(name), (uf or "").upper())
    return next((code for code, (city, state) in MUNICIPIOS.items() if (fold(city), state) == wanted), None)


def fetch_receita(client: httpx.Client, cnpj: str) -> dict | None:
    response = client.get(RECEITA_URL.format(cnpj=cnpj))
    if response.status_code in (400, 404):
        return None
    response.raise_for_status()
    data = response.json()
    code = str(data.get("codigo_municipio_ibge") or "").zfill(7) if data.get("codigo_municipio_ibge") else None
    code = code if code in MUNICIPIOS else city_code(data.get("municipio", ""), data.get("uf", ""))
    if not code:
        return None
    return {"name": (data.get("razao_social") or "").strip(), "ibge": [code], "source": "receita"}


def fetch_pncp(client: httpx.Client, cnpj: str) -> dict | None:
    response = client.get(PNCP_UNITS_URL.format(cnpj=cnpj))
    if response.status_code in (204, 400, 404):
        return None
    response.raise_for_status()
    units = response.json() or []
    codes = sorted({str((unit.get("municipio") or {}).get("codigoIbge") or "").zfill(7) for unit in units} & MUNICIPIOS.keys())
    if not codes:
        return None
    name = ((units[0].get("orgao") or {}).get("razaoSocial") or "").strip()
    return {"name": name, "ibge": codes, "source": "pncp"}


def lookup(cnpj: str) -> dict | None:
    """Sede do CNPJ: cache, depois Receita (BrasilAPI) e PNCP. None = CNPJ desconhecido; 503 = fontes fora do ar."""
    with accounts.connect_api() as db:
        cached = db.execute(
            "SELECT name, ibge_codes, source FROM naap_auth.cnpj_directory "
            "WHERE cnpj = %s AND fetched_at > clock_timestamp() - make_interval(days => %s)",
            (cnpj, CACHE_DAYS),
        ).fetchone()
    if cached:
        return {"name": cached[0], "ibge": list(cached[1]), "source": cached[2]}
    failures = 0
    found = None
    with httpx.Client(headers=HEADERS, timeout=8, follow_redirects=True) as client:
        for source in (fetch_receita, fetch_pncp):
            try:
                found = source(client, cnpj)
            except (httpx.HTTPError, ValueError) as exc:
                failures += 1
                log.warning("Consulta de CNPJ em %s falhou: %s", source.__name__, type(exc).__name__)
                continue
            if found:
                break
    if not found:
        if failures == 2:
            raise HTTPException(503, "Não foi possível confirmar o CNPJ na Receita nem no PNCP agora. Tente de novo em instantes.")
        return None
    with accounts.connect_api() as db:
        db.execute(
            "INSERT INTO naap_auth.cnpj_directory (cnpj, name, ibge_codes, source) VALUES (%s, %s, %s, %s) "
            "ON CONFLICT (cnpj) DO UPDATE SET name = excluded.name, ibge_codes = excluded.ibge_codes, "
            "source = excluded.source, fetched_at = clock_timestamp()",
            (cnpj, found["name"] or "Sem razão social", found["ibge"], found["source"]),
        )
    return found


def describe(code: str) -> str:
    name, uf = MUNICIPIOS[code]
    return f"{name}-{uf}"


def verify_entity(cnpj: str, ibge: str) -> dict:
    """Confere se o CNPJ é válido e tem sede no município escolhido. Devolve os dados oficiais."""
    municipality(ibge)
    cnpj = require_cnpj(cnpj)
    found = lookup(cnpj)
    if not found:
        raise HTTPException(422, "CNPJ não encontrado na Receita nem no PNCP. Confira o número.")
    if ibge not in found["ibge"]:
        raise HTTPException(409, f"Este CNPJ pertence a {', '.join(describe(code) for code in found['ibge'])}, "
                                 f"não a {describe(ibge)}. Confira o município ou o CNPJ.")
    return {"cnpj": cnpj, **found}


@router.get("/municipios")
def municipalities(_session: Session):
    return [[code, name, uf] for code, (name, uf) in MUNICIPIOS.items()]


@router.get("/cnpj")
def cnpj_details(numero: str, _session: Session):
    cnpj = require_cnpj(numero[:32])
    try:
        found = lookup(cnpj)
    except psycopg.Error as exc:
        raise HTTPException(503, "Consulta de CNPJ indisponível.") from exc
    if not found:
        raise HTTPException(404, "CNPJ não encontrado na Receita nem no PNCP. Confira o número.")
    return {"cnpj": cnpj, "name": found["name"], "source": found["source"],
            "municipalities": [{"ibge": code, "name": MUNICIPIOS[code][0], "uf": MUNICIPIOS[code][1]} for code in found["ibge"]]}
