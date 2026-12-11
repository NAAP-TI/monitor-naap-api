import argparse
import getpass
import os
import sys
from uuid import UUID

import psycopg

from .accounts import USERNAME_PATTERN, connection, hash_password
from .collector import lock_target


def parser():
    root = argparse.ArgumentParser(description="Administração local de carteiras NAAP.")
    commands = root.add_subparsers(dest="command", required=True)
    commands.add_parser("group").add_argument("name")
    account = commands.add_parser("account")
    account.add_argument("tenant", type=UUID)
    account.add_argument("username")
    account.add_argument("name")
    temporary = commands.add_parser("temporary-admin")
    temporary.add_argument("username")
    temporary.add_argument("--password-stdin", action="store_true")
    bootstrap = commands.add_parser("bootstrap-admin", help="Cria o primeiro administrador geral.")
    bootstrap.add_argument("username")
    bootstrap.add_argument("name")
    bootstrap.add_argument("--password-stdin", action="store_true", help="Lê a senha de um arquivo privado redirecionado para stdin.")
    municipality = commands.add_parser("municipality")
    municipality.add_argument("tenant", type=UUID)
    municipality.add_argument("ibge")
    municipality.add_argument("name")
    entity = commands.add_parser("entity")
    entity.add_argument("tenant", type=UUID)
    entity.add_argument("ibge")
    entity.add_argument("cnpj")
    entity.add_argument("name")
    monitoring = commands.add_parser("monitoring", help="Habilita ou pausa a coleta do órgão no grupo.")
    monitoring.add_argument("tenant", type=UUID)
    monitoring.add_argument("cnpj")
    monitoring.add_argument("state", choices=("enable", "disable"))
    for name in ("assign", "revoke"):
        command = commands.add_parser(name)
        command.add_argument("username")
        command.add_argument("ibge")
        command.add_argument("--cnpj")
    commands.add_parser("disable").add_argument("username")
    commands.add_parser("reset-password", help="Redefine a senha de uma conta operacional e revoga suas sessões.").add_argument("username")
    return root


def audit(db, tenant, action, kind, key):
    db.execute(
        """
        INSERT INTO naap_portfolio.audit_event
            (tenant_id, actor_service, action, resource_type, resource_key, outcome)
        VALUES (%s, 'local-operator', %s, %s, %s, 'success')
        """,
        (tenant, action, kind, str(key)),
    )


def manage(db, args, stored_password):
    if args.command == "group":
        tenant = db.execute(
            "INSERT INTO naap_portfolio.tenant (name) VALUES (%s) RETURNING tenant_id",
            (args.name,),
        ).fetchone()[0]
        audit(db, tenant, "group.created", "tenant", tenant)
        return str(tenant)
    if args.command in {"account", "temporary-admin", "bootstrap-admin"}:
        general_admin = args.command == "bootstrap-admin"
        if general_admin:
            db.execute("SELECT pg_advisory_xact_lock(737773730004::bigint)")
            if db.execute("SELECT 1 FROM naap_auth.credential WHERE general_admin").fetchone():
                raise ValueError("O administrador geral inicial já foi criado.")
            args.tenant = manage(db, argparse.Namespace(command="group", name="Administração geral"), None)
        if args.command == "temporary-admin":
            args.tenant = manage(db, argparse.Namespace(command="group", name="Administração de teste"), None)
            args.name = "Administrador temporário"
        account = db.execute(
            """
            INSERT INTO naap_portfolio.account (tenant_id, display_name)
            VALUES (%s, %s) RETURNING account_id
            """,
            (args.tenant, args.name),
        ).fetchone()[0]
        db.execute(
            """
            INSERT INTO naap_auth.credential (username, tenant_id, account_id, password_hash, general_admin)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (args.username, args.tenant, account, stored_password, general_admin),
        )
        audit(db, args.tenant, "account.created", "account", account)
        if general_admin:
            audit(db, args.tenant, "general_admin.granted", "account", account)
        if args.command == "temporary-admin":
            db.execute(
                """
                UPDATE naap_auth.credential
                SET temporary_admin_until = clock_timestamp() + INTERVAL '24 hours'
                WHERE username = %s
                """,
                (args.username,),
            )
            audit(db, args.tenant, "demo_admin.granted", "account", account)
        return args.username
    if args.command == "municipality":
        db.execute(
            "INSERT INTO naap_portfolio.municipality (tenant_id, ibge_code, name) VALUES (%s, %s, %s)",
            (args.tenant, args.ibge, args.name),
        )
        audit(db, args.tenant, "municipality.created", "municipality", args.ibge)
        return args.ibge
    if args.command == "entity":
        db.execute(
            "INSERT INTO naap_portfolio.organization (tenant_id, municipality_code, cnpj, name) VALUES (%s, %s, %s, %s)",
            (args.tenant, args.ibge, args.cnpj, args.name),
        )
        audit(db, args.tenant, "entity.created", "organization", args.cnpj)
        return args.cnpj
    if args.command == "monitoring":
        cnpj = args.cnpj.upper()
        enabled = args.state == "enable"
        lock_target(db, cnpj)
        current = db.execute("SELECT monitoring_enabled FROM naap_portfolio.organization "
                             "WHERE tenant_id = %s AND cnpj = %s", (args.tenant, cnpj)).fetchone()
        if current is None:
            raise ValueError("O órgão não está cadastrado neste grupo.")
        if current[0] == enabled:
            return cnpj
        if enabled and db.execute("SELECT 1 FROM naap_portfolio.organization "
                                  "WHERE cnpj = %s AND monitoring_enabled", (cnpj,)).fetchone():
            raise ValueError("O CNPJ já está habilitado para monitoramento em outro grupo.")
        db.execute("UPDATE naap_portfolio.organization SET monitoring_enabled = %s "
                   "WHERE tenant_id = %s AND cnpj = %s", (enabled, args.tenant, cnpj))
        audit(db, args.tenant, f"monitoring.{args.state}", "organization", cnpj)
        return cnpj

    account = db.execute(
        "SELECT tenant_id, account_id, enabled, temporary_admin_until IS NOT NULL "
        "FROM naap_auth.credential WHERE username = %s AND NOT general_admin FOR UPDATE",
        (args.username,),
    ).fetchone()
    if not account:
        raise ValueError("Usuário não encontrado.")
    tenant, account_id, enabled, temporary = account
    if args.command == "reset-password":
        if not enabled or temporary:
            raise ValueError("Redefina apenas a senha de uma conta operacional ativa.")
        db.execute("UPDATE naap_auth.credential SET password_hash = %s, must_change_password = true "
                   "WHERE username = %s", (stored_password, args.username))
        db.execute("DELETE FROM naap_auth.session WHERE username = %s", (args.username,))
        audit(db, tenant, "account.password_reset", "account", account_id)
        return args.username
    if args.command == "disable":
        db.execute("UPDATE naap_auth.credential SET enabled = false WHERE username = %s", (args.username,))
        db.execute("DELETE FROM naap_auth.session WHERE username = %s", (args.username,))
        db.execute("DELETE FROM naap_auth.general_session WHERE username = %s", (args.username,))
        audit(db, tenant, "account.disabled", "account", account_id)
        return args.username
    if args.command == "assign":
        assignment = db.execute(
            """
            INSERT INTO naap_portfolio.assignment (tenant_id, account_id, municipality_code, cnpj)
            VALUES (%s, %s, %s, %s) RETURNING assignment_id
            """,
            (tenant, account_id, args.ibge, args.cnpj),
        ).fetchone()[0]
        audit(db, tenant, "assignment.created", "assignment", assignment)
        return str(assignment)
    assignment = db.execute(
        """
        UPDATE naap_portfolio.assignment SET revoked_at = clock_timestamp()
        WHERE tenant_id = %s AND account_id = %s AND municipality_code = %s
          AND cnpj IS NOT DISTINCT FROM %s AND revoked_at IS NULL
        RETURNING assignment_id
        """,
        (tenant, account_id, args.ibge, args.cnpj),
    ).fetchone()
    if not assignment:
        raise ValueError("Atribuição ativa não encontrada.")
    audit(db, tenant, "assignment.revoked", "assignment", assignment[0])
    return str(assignment[0])


def main():
    cli = parser()
    args = cli.parse_args()
    if hasattr(args, "username"):
        args.username = args.username.strip().lower()
        if not USERNAME_PATTERN.fullmatch(args.username):
            cli.error("Usuário deve ter 3 a 64 caracteres: letras ASCII, números, ponto, hífen ou sublinhado.")
    stored_password = None
    if args.command == "bootstrap-admin":
        args.name = args.name.strip()
        if not 1 <= len(args.name) <= 100:
            cli.error("Informe um nome de 1 a 100 caracteres.")
    if args.command in {"account", "temporary-admin", "bootstrap-admin", "reset-password"}:
        if getattr(args, "password_stdin", False):
            if sys.stdin.isatty():
                cli.error("Use um pipe seguro ou omita --password-stdin.")
            password = confirmation = sys.stdin.readline(130).rstrip("\r\n")
        else:
            if not sys.stdin.isatty():
                cli.error("Use um terminal interativo para informar a senha sem exibi-la.")
            password = getpass.getpass("Nova senha: " if args.command == "reset-password" else "Senha inicial: ")
            confirmation = getpass.getpass("Confirme a senha: ")
        if password != confirmation or not 15 <= len(password) <= 128:
            cli.error("As senhas precisam coincidir e conter de 15 a 128 caracteres.")
        stored_password = hash_password(password)
    try:
        with connection(os.environ.get("NAAP_DB_ADMIN_USER", "naap_monitor_local_admin"),
                        "NAAP_DB_ADMIN_PASSWORD_FILE") as db:
            value = manage(db, args, stored_password)
    except ValueError as exc:
        cli.error(str(exc))
    except psycopg.Error as exc:
        cli.error(f"Operação recusada pelo banco (SQLSTATE {exc.sqlstate or 'conexão'}).")
    print(value)


if __name__ == "__main__":
    main()
