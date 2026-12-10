"""Contas de demonstração para o ambiente local (usado por dev.ps1).

Só roda em banco vazio e fora de produção. A senha chega por stdin e vale para as três contas.
"""
import os
import sys
from argparse import Namespace

from .accounts import connection, hash_password
from .provision import manage

ACCOUNTS = (
    ("lider.demo", "Renata Alves · Contadora-líder", True),
    ("contador.demo", "Paulo Nunes · Contador", False),
)


def seed(db, password):
    if os.environ.get("NAAP_PUBLIC_ORIGIN"):
        raise SystemExit("Demonstração bloqueada: NAAP_PUBLIC_ORIGIN indica ambiente publicado.")
    db.execute("SELECT pg_advisory_xact_lock(737773730009::bigint)")
    if db.execute("SELECT 1 FROM naap_auth.credential LIMIT 1").fetchone():
        print("Banco já tem contas; nada foi alterado.")
        return
    stored = hash_password(password)

    def run(command, **fields):
        return manage(db, Namespace(command=command, **fields), stored)

    run("bootstrap-admin", username="admin.demo", name="Administração NAAP")
    group = run("group", name="Equipe Demonstração")
    for ibge, name in (("9900001", "Serra Azul (demo)"), ("9900002", "Rio Claro do Sul (demo)")):
        run("municipality", tenant=group, ibge=ibge, name=name)
    for ibge, cnpj, name in (
        ("9900001", "99000000000101", "Prefeitura de Serra Azul"),
        ("9900001", "99000000000102", "Fundo Municipal de Saúde de Serra Azul"),
        ("9900002", "99000000000201", "Prefeitura de Rio Claro do Sul"),
    ):
        run("entity", tenant=group, ibge=ibge, cnpj=cnpj, name=name)
        run("monitoring", tenant=group, cnpj=cnpj, state="enable")
    for username, name, lead in ACCOUNTS:
        run("account", tenant=group, username=username, name=name)
        if lead:
            db.execute("UPDATE naap_auth.credential SET team_lead = true WHERE username = %s", (username,))
    run("assign", username="lider.demo", ibge="9900001", cnpj=None)
    run("assign", username="contador.demo", ibge="9900002", cnpj=None)
    run("assign", username="contador.demo", ibge="9900001", cnpj="99000000000102")
    print("Contas criadas: admin.demo, lider.demo, contador.demo")


def main():
    password = sys.stdin.readline(130).rstrip("\r\n")
    if not 15 <= len(password) <= 128:
        raise SystemExit("A senha de demonstração precisa ter de 15 a 128 caracteres.")
    with connection(os.environ.get("NAAP_DB_ADMIN_USER", "naap_monitor_local_admin"),
                    "NAAP_DB_ADMIN_PASSWORD_FILE") as db:
        seed(db, password)


if __name__ == "__main__":
    main()
