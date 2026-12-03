import os
import re
import secrets
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from . import accounts

router = APIRouter()
SESSION_SECONDS = 8 * 60 * 60
TOKEN_PATTERN = re.compile(r"[A-Za-z0-9_-]{43}\Z")
LOCAL_HOSTS = ["127.0.0.1", "localhost"]
failed_attempts: dict[str, tuple[float, int]] = {}
login_lock = Lock()


def normalize_origin(value: str) -> str:
    if not value:
        return ""
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]+)?", value):
        raise ValueError("NAAP_PUBLIC_ORIGIN deve ser uma origem HTTPS sem caminho.")
    url = urlsplit(value)
    port = url.port
    return f"https://{url.hostname}" + (f":{port}" if port is not None and port != 443 else "")


PUBLIC_ORIGIN = normalize_origin(os.environ.get("NAAP_PUBLIC_ORIGIN", ""))
LOCAL_ADMIN_DEMO = os.environ.get("NAAP_LOCAL_ADMIN_DEMO") == "1" and not PUBLIC_ORIGIN
SECURE_COOKIE = bool(PUBLIC_ORIGIN)
COOKIE = "__Host-naap_session" if SECURE_COOKIE else "naap_session"


def allowed_hosts() -> list[str]:
    return LOCAL_HOSTS + ([urlsplit(PUBLIC_ORIGIN).hostname] if PUBLIC_ORIGIN else [])


def require_origin(request: Request):
    expected = PUBLIC_ORIGIN or f"http://{request.headers['host']}"
    if request.headers.get("origin") not in {None, expected}:
        raise HTTPException(403, "Origem da solicitação inválida.")


class Credentials(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=1, max_length=128)


def read_token(request: Request) -> str | None:
    token = request.cookies.get(COOKIE, "")
    return accounts.session_digest(token) if TOKEN_PATTERN.fullmatch(token) else None


@router.post("/api/sessao", status_code=204)
def sign_in(credentials: Credentials, request: Request, response: Response):
    require_origin(request)
    if not login_lock.acquire(blocking=False):
        raise HTTPException(429, "Aguarde antes de tentar novamente.")
    try:
        now = monotonic()
        username = credentials.username.strip().lower()
        expired = [key for key, (started, _) in failed_attempts.items() if started <= now - 60]
        for key in expired:
            del failed_attempts[key]
        first_failure, failures = failed_attempts.get(username, (now, 0))
        if failures >= 5:
            raise HTTPException(429, "Muitas tentativas para este usuário. Aguarde um minuto.")
        with accounts.connect_api() as db:
            row = db.execute(
                """
                SELECT password_hash FROM naap_auth.credential
                WHERE username = %s AND enabled
                  AND (temporary_admin_until IS NULL OR temporary_admin_until > clock_timestamp())
                """,
                (username,),
            ).fetchone()
            if not accounts.verify_password(credentials.password, row[0] if row else None):
                failed_attempts[username] = (first_failure, failures + 1)
                raise HTTPException(401, "Usuário ou senha inválidos.")
            failed_attempts.pop(username, None)
            previous = read_token(request)
            if previous:
                db.execute("DELETE FROM naap_auth.session WHERE token_digest = %s", (previous,))
            db.execute("DELETE FROM naap_auth.session WHERE expires_at <= CURRENT_TIMESTAMP")
            token = secrets.token_urlsafe(32)
            db.execute(
                """
                INSERT INTO naap_auth.session (token_digest, username, expires_at)
                VALUES (%s, %s, CURRENT_TIMESTAMP + %s * INTERVAL '1 second')
                """,
                (accounts.session_digest(token), username, SESSION_SECONDS),
            )
        response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True,
                            samesite="lax", secure=SECURE_COOKIE, path="/")
    finally:
        login_lock.release()


@router.delete("/api/sessao", status_code=204)
def sign_out(request: Request, response: Response):
    require_origin(request)
    digest = read_token(request)
    if digest:
        with accounts.connect_api() as db:
            db.execute("DELETE FROM naap_auth.session WHERE token_digest = %s", (digest,))
    response.delete_cookie(COOKIE, path="/", secure=SECURE_COOKIE, httponly=True, samesite="lax")


@router.get("/api/minhas-carteiras")
def portfolios(request: Request):
    digest = read_token(request)
    if not digest:
        raise HTTPException(401, "Entre para consultar suas carteiras.")
    with accounts.connect_api() as db:
        scope = db.execute(
            """
            SELECT c.tenant_id, c.account_id, c.temporary_admin_until IS NOT NULL
            FROM naap_auth.session AS s JOIN naap_auth.credential AS c USING (username)
            WHERE s.token_digest = %s AND s.expires_at > CURRENT_TIMESTAMP AND c.enabled
              AND (c.temporary_admin_until IS NULL OR c.temporary_admin_until > clock_timestamp())
            """,
            (digest,),
        ).fetchone()
        if not scope:
            raise HTTPException(401, "Sua sessão encerrou. Entre novamente.")
        tenant, account, temporary_admin = scope
        db.execute("SET LOCAL ROLE naap_portfolio_runtime")
        db.execute("SELECT set_config('naap.tenant_id', %s, true)", (str(tenant),))
        profile = db.execute(
            """
            SELECT a.display_name, t.name FROM naap_portfolio.account AS a
            JOIN naap_portfolio.tenant AS t USING (tenant_id)
            WHERE a.tenant_id = %s AND a.account_id = %s
            """,
            (tenant, account),
        ).fetchone()
        if not profile:
            raise HTTPException(401, "Sua conta não está disponível.")
        rows = db.execute(
            """
            SELECT m.ibge_code, m.name, o.cnpj, o.name, o.monitoring_enabled
            FROM naap_portfolio.municipality AS m
            LEFT JOIN naap_portfolio.organization AS o
              ON o.tenant_id = m.tenant_id AND o.municipality_code = m.ibge_code
             AND EXISTS (
                 SELECT 1 FROM naap_portfolio.assignment AS a
                 WHERE a.tenant_id = m.tenant_id AND a.municipality_code = m.ibge_code
                   AND a.account_id = %s AND a.revoked_at IS NULL
                   AND (a.cnpj IS NULL OR a.cnpj = o.cnpj)
             )
            WHERE m.tenant_id = %s AND EXISTS (
                SELECT 1 FROM naap_portfolio.assignment AS a
                WHERE a.tenant_id = m.tenant_id AND a.municipality_code = m.ibge_code
                  AND a.account_id = %s AND a.revoked_at IS NULL
            )
            ORDER BY m.name, m.ibge_code, o.name, o.cnpj
            """,
            (account, tenant, account),
        ).fetchall()
    cities = {}
    for code, city, cnpj, entity, enabled in rows:
        municipality = cities.setdefault(code, {"code": code, "name": city, "entities": []})
        if cnpj:
            municipality["entities"].append(
                {"cnpj": cnpj, "name": entity, "monitoring_enabled": enabled}
            )
    result = {"account": profile[0], "group": profile[1], "municipalities": list(cities.values())}
    if LOCAL_ADMIN_DEMO and temporary_admin:
        result["temporary_admin"] = True
    return result
