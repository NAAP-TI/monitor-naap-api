from typing import Annotated, Literal, Union
from uuid import UUID

import psycopg
from fastapi import APIRouter, HTTPException, Request, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from . import accounts, auth

router = APIRouter(prefix="/api/gestao")
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
IBGE = Annotated[str, StringConstraints(pattern=r"^[0-9]{7}$")]
CNPJ = Annotated[str, StringConstraints(pattern=r"^[A-Z0-9]{12}[0-9]{2}$")]


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CreateGroup(Change):
    operation: Literal["create-group"]
    name: Name


class GroupChange(Change):
    group_id: UUID


class UserChange(GroupChange):
    username: str = Field(min_length=3, max_length=64)

    @field_validator("username")
    @classmethod
    def normalize_username(cls, username: str) -> str:
        username = username.strip().lower()
        if not accounts.USERNAME_PATTERN.fullmatch(username):
            raise ValueError("Informe um usuário com letras ASCII, números, ponto, hífen ou sublinhado.")
        return username


class CreateAccount(UserChange):
    operation: Literal["create-account"]
    name: Name
    password: str = Field(min_length=15, max_length=128)


class CreateMunicipality(GroupChange):
    operation: Literal["create-municipality"]
    name: Name
    ibge: IBGE


class CreateEntity(GroupChange):
    operation: Literal["create-entity"]
    name: Name
    ibge: IBGE
    cnpj: CNPJ


class Assign(UserChange):
    operation: Literal["assign"]
    ibge: IBGE
    cnpj: CNPJ | None


class Revoke(GroupChange):
    operation: Literal["revoke"]
    assignment_id: UUID


class DisableAccount(UserChange):
    operation: Literal["disable-account"]


ManagementChange = Annotated[
    Union[CreateGroup, CreateAccount, CreateMunicipality, CreateEntity, Assign, Revoke, DisableAccount],
    Field(discriminator="operation"),
]


def session_digest(request: Request) -> str:
    digest = auth.read_token(request, auth.GENERAL_COOKIE)
    if not digest and auth.read_token(request):
        raise HTTPException(403, "A conta atual não tem acesso à Gestão.")
    if not digest:
        raise HTTPException(401, "Entre com a conta de administrador geral.")
    auth.require_browser_session(request, auth.Session(digest, general=True))
    return digest


@router.get("")
def directory(request: Request, group_id: UUID | None = None):
    digest = session_digest(request)
    try:
        with accounts.connect_general_admin() as db:
            return db.execute("SELECT naap_auth.general_admin_directory(%s, %s)", (digest, group_id)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "A sessão ou o grupo não permite esta operação.") from exc


@router.post("", status_code=204)
def change(command: ManagementChange, request: Request):
    if request.headers.get("origin") != f"http://{request.headers['host']}":
        raise HTTPException(403, "Origem da solicitação inválida.")
    digest = session_digest(request)
    data = command.model_dump(mode="json", exclude={"operation", "password"})
    try:
        with accounts.connect_general_admin() as db:
            if isinstance(command, CreateAccount):
                authorized = db.execute("SELECT naap_auth.general_admin_profile(%s)", (digest,)).fetchone()[0]
                if not authorized:
                    raise HTTPException(403, "A sessão não permite esta operação.")
                if not auth.login_lock.acquire(blocking=False):
                    raise HTTPException(429, "Aguarde um momento antes de cadastrar novamente.")
                try:
                    data["password_hash"] = accounts.hash_password(command.password)
                finally:
                    auth.login_lock.release()
            db.execute("SELECT naap_auth.general_admin_change(%s, %s, %s)",
                       (digest, command.operation, Jsonb(data)))
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "A sessão ou o grupo não permite esta operação.") from exc
    except psycopg.errors.UniqueViolation as exc:
        raise HTTPException(409, "Já existe um registro com esses dados.") from exc
    except (psycopg.errors.ForeignKeyViolation, psycopg.errors.NoDataFound) as exc:
        raise HTTPException(409, "A conta, o município, a entidade ou a atribuição não está disponível neste grupo.") from exc
    return Response(status_code=204)
