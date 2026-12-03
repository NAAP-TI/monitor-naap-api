from uuid import UUID

import psycopg
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator

from . import accounts, auth

router = APIRouter(prefix="/api/administracao")


class GroupInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=100)

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, value):
        return value.strip() if isinstance(value, str) else value


class AccountInput(GroupInput):
    group_id: UUID
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=15, max_length=128)

    @field_validator("username")
    @classmethod
    def check_username(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not accounts.USERNAME_PATTERN.fullmatch(normalized):
            raise ValueError("Informe um usuário com letras ASCII, números, ponto, hífen ou sublinhado.")
        return normalized


def session_digest(request: Request, *, write: bool = False) -> str:
    if write and request.headers.get("origin") != f"http://{request.headers['host']}":
        raise HTTPException(403, "Origem da solicitação inválida.")
    digest = auth.read_token(request)
    if not digest:
        raise HTTPException(401, "Entre com a conta temporária de administração.")
    auth.require_browser_session(request, auth.Session(digest))
    return digest


@router.get("")
def list_groups(request: Request):
    digest = session_digest(request)
    try:
        with accounts.connect_api() as db:
            rows = db.execute("SELECT * FROM naap_auth.list_demo_groups(%s)", (digest,)).fetchall()
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "O acesso de administração está indisponível ou expirou.") from exc
    return {
        "expires_at": rows[0][3],
        "groups": [{"id": key, "name": name, "members": members} for key, name, members, _ in rows if key],
    }


@router.post("/grupos", status_code=201)
def create_group(group: GroupInput, request: Request):
    digest = session_digest(request, write=True)
    try:
        with accounts.connect_api() as db:
            row = db.execute("SELECT naap_auth.create_demo_group(%s, %s)", (digest, group.name)).fetchone()
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "O acesso de administração está indisponível ou expirou.") from exc
    except psycopg.errors.UniqueViolation as exc:
        raise HTTPException(409, "Você já criou um grupo com esse nome.") from exc
    return {"id": row[0]}


@router.post("/usuarios", status_code=201)
def create_account(account: AccountInput, request: Request):
    digest = session_digest(request, write=True)
    if not auth.login_lock.acquire(blocking=False):
        raise HTTPException(429, "Aguarde um momento antes de cadastrar novamente.")
    try:
        with accounts.connect_api() as db:
            group = db.execute(
                "SELECT id FROM naap_auth.list_demo_groups(%s) WHERE id = %s",
                (digest, account.group_id),
            ).fetchone()
            if not group:
                raise HTTPException(403, "Selecione um grupo administrado por esta conta.")
            db.execute(
                "SELECT naap_auth.create_demo_account(%s, %s, %s, %s, %s)",
                (digest, account.group_id, account.username, account.name, accounts.hash_password(account.password)),
            )
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "O acesso de administração está indisponível ou expirou.") from exc
    except psycopg.errors.UniqueViolation as exc:
        raise HTTPException(409, "Esse nome de usuário está indisponível. Escolha outro.") from exc
    finally:
        auth.login_lock.release()
    return {"username": account.username}
