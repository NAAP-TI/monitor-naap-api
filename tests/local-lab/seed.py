import os
from argparse import Namespace

from backend.mvp.accounts import connection, hash_password, read_secret
from backend.mvp.provision import manage


def seed(db):
    if db.execute("SELECT current_database()").fetchone()[0] != "naap_monitor_lab":
        raise RuntimeError("Carga permitida apenas no banco do laboratório.")
    db.execute("SELECT pg_advisory_xact_lock(737773730007::bigint)")
    if db.execute("SELECT to_regnamespace('naap_lab') IS NOT NULL").fetchone()[0]:
        db.execute("UPDATE naap_auth.credential SET temporary_admin_until = clock_timestamp() + interval '24 hours' "
                   "WHERE username = 'teste.temporario' AND temporary_admin_until IS NOT NULL AND enabled")
        print("Cenário existente preservado.")
        return

    password = read_secret("NAAP_LAB_PASSWORD_FILE")

    def provision(command, **fields):
        stored = hash_password(password) if command in {"account", "bootstrap-admin", "temporary-admin"} else None
        return manage(db, Namespace(command=command, **fields), stored)

    provision("bootstrap-admin", username="teste.admin", name="Marina Reis · Administração")
    provision("temporary-admin", username="teste.temporario")
    aurora = provision("group", name="Grupo Aurora (teste)")
    vale = provision("group", name="Grupo Vale (teste)")
    provision("municipality", tenant=aurora, ibge="0000011", name="Aurora Modelo")
    provision("municipality", tenant=vale, ibge="0000022", name="Vale Piloto")
    for tenant, ibge, cnpj, name in (
        (aurora, "0000011", "00000000000101", "Prefeitura de Aurora Modelo"),
        (aurora, "0000011", "00000000000102", "Fundo de Educação de Aurora Modelo"),
        (vale, "0000022", "00000000000202", "Prefeitura de Vale Piloto"),
    ):
        provision("entity", tenant=tenant, ibge=ibge, cnpj=cnpj, name=name)
        provision("monitoring", tenant=tenant, cnpj=cnpj, state="enable")

    for tenant, username, name in (
        (aurora, "teste.aurora", "Bianca Lopes · Contadora"),
        (aurora, "teste.entidade", "Caio Melo · Contador"),
        (vale, "teste.vale", "Lia Dias · Contadora"),
        (vale, "teste.semcarta", "Alex Lima · Contador"),
        (vale, "teste.inativo", "Noa Silva · Contador"),
    ):
        provision("account", tenant=tenant, username=username, name=name)
    provision("assign", username="teste.aurora", ibge="0000011", cnpj=None)
    provision("assign", username="teste.entidade", ibge="0000011", cnpj="00000000000102")
    provision("assign", username="teste.vale", ibge="0000022", cnpj=None)
    provision("disable", username="teste.inativo")
    db.execute("""INSERT INTO naap_auth.portfolio_note (tenant_id, account_id, municipality_code, content)
                SELECT tenant_id, account_id, '0000011', 'Exemplo de anotação particular: conferir o calendário de compras.'
                FROM naap_auth.credential WHERE username = 'teste.aurora'""")
    db.execute("CREATE SCHEMA naap_lab")
    print("Contas, carteiras e anotação fictícias provisionadas.")


if __name__ == "__main__":
    with connection(os.environ["NAAP_DB_ADMIN_USER"], "NAAP_DB_ADMIN_PASSWORD_FILE") as db:
        seed(db)
