import asyncio
import os
import sys
from argparse import Namespace
from datetime import date

from backend.mvp import collector, pncp, provision
from backend.mvp.accounts import connection

TEST_CNPJ = "00000000000101"
LIVE_CNPJ = "01597627000134"


def database():
    return connection(os.environ["NAAP_DB_ADMIN_USER"], "NAAP_DB_ADMIN_PASSWORD_FILE")


def setup(cnpj):
    with database() as db:
        tenant, other = (provision.manage(db, Namespace(command="group", name=name), None)
                         for name in ("Coleta de teste A", "Coleta de teste B"))
        for scope in (tenant, other):
            provision.manage(db, Namespace(command="municipality", tenant=scope, ibge="0000001", name="Município"), None)
            provision.manage(db, Namespace(command="entity", tenant=scope, ibge="0000001", cnpj=cnpj, name="Órgão"), None)
        provision.manage(db, Namespace(command="monitoring", tenant=tenant, cnpj=cnpj, state="enable"), None)
        try:
            provision.manage(db, Namespace(command="monitoring", tenant=other, cnpj=cnpj, state="enable"), None)
        except ValueError:
            pass
        else:
            raise AssertionError("Monitoramento habilitado em dois grupos.")
    return tenant, other


def search(cnpj):
    return pncp.Search(start="2026-12-01", end="2026-12-01", modality=6, cnpj=cnpj)


def record(identifier, cnpj=TEST_CNPJ):
    return {"id": identifier, "cnpj": cnpj, "title": "Publicação descartável", "published": "2026-12-01T10:00:00",
            "updated": None, "source_url": "https://example.invalid/publicacao"}


async def verify():
    tenant, other = setup(TEST_CNPJ)
    filters = search(TEST_CNPJ)
    attempts = []

    async def unavailable(query):
        attempts.append(query.page)
        if query.page == 2:
            raise pncp.PncpError("Exemplo de timeout", 504)
        return {"page": 1, "pages": 2, "items": [record("p1")]}

    async def invalid(query):
        assert query.page == 2
        return {"page": 2, "pages": 2, "items": [record("p2"), record("externa", LIVE_CNPJ)]}

    async def write_error(query):
        assert query.page == 2
        return {"page": 2, "pages": 2, "items": [record("p2"), dict(record("p3"), title=None)]}

    async def resumed(query):
        assert query.page == 2
        with database() as contender:
            collector.configure_connection(contender, tenant)
            try:
                await collector.collect(contender, tenant, filters, 1, fetch=invalid)
            except ValueError as error:
                assert "em andamento" in str(error)
            else:
                raise AssertionError("Coleta simultânea na mesma janela aceita.")
        return {"page": 2, "pages": 2, "items": [record("p1"), record("p2")]}

    async def empty(query):
        assert query.page == 1
        return {"page": 1, "pages": 0, "items": []}

    async def late_publication(query):
        assert query.page == 1
        return {"page": 1, "pages": 1, "items": [record("publicação-tardia")]}

    with database() as db:
        collector.configure_connection(db, tenant)
        failed = await collector.collect(db, tenant, filters, 2, fetch=unavailable)
        assert attempts == [1, 2] and failed == collector.Progress(1, 1, 2, "Exemplo de timeout")
        assert db.execute("SELECT next_page FROM naap_portfolio.collection_checkpoint").fetchone() == (2,)
        assert db.execute("SELECT source_published_at FROM naap_portfolio.procurement").fetchall() == [(None,)]
        assert (await collector.collect(db, tenant, filters, 1, fetch=invalid)).error
        database_failure = await collector.collect(db, tenant, filters, 1, fetch=write_error)
        assert database_failure == collector.Progress(0, 0, 2, "Gravação interrompida pelo banco (SQLSTATE 23502).")
        assert db.execute("SELECT next_page, last_error FROM naap_portfolio.collection_checkpoint").fetchone() == (2, database_failure.error)
        assert db.execute("SELECT count(*) FROM naap_portfolio.procurement").fetchone() == (1,)
        assert await collector.collect(db, tenant, filters, 1, fetch=resumed) == collector.Progress(1, 1, None)
        assert await collector.collect(db, tenant, filters, 1, fetch=resumed) == collector.Progress(0, 0, None)
        assert db.execute("SELECT count(*) FROM naap_portfolio.procurement").fetchone() == (2,)
        closed_day = date(2026, 12, 2)
        closed = filters.model_copy(update={"start": closed_day, "end": closed_day})
        assert await collector.collect(db, tenant, closed, 1, fetch=empty) == collector.Progress(1, 0, None)
        assert await collector.collect(db, tenant, closed, 1, replay=True, fetch=late_publication) == collector.Progress(1, 1, None)
        assert await collector.collect(db, tenant, closed, 1, replay=True, fetch=late_publication) == collector.Progress(1, 0, None)
    with database() as db:
        collector.configure_connection(db, other)
        assert db.execute("SELECT count(*) FROM naap_portfolio.collection_checkpoint").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM naap_portfolio.procurement").fetchone() == (0,)
        try:
            await collector.collect(db, other, filters, 1, fetch=invalid)
        except ValueError as error:
            assert "não está habilitado" in str(error)
        else:
            raise AssertionError("Coleta sem habilitação aceita.")
    with database() as db:
        assert db.execute("SELECT count(*) FROM naap_portfolio.procurement_event WHERE source_snapshot IS NOT NULL").fetchone() == (3,)
        assert db.execute("SELECT count(*) FROM naap_portfolio.audit_event WHERE action = 'collection.page'").fetchone() == (8,)
    print("PASS: coleta, retomada, rollback, replay, concorrência, habilitação e isolamento de carteiras.")


async def verify_live():
    tenant, _ = setup(LIVE_CNPJ)
    with database() as db:
        collector.configure_connection(db, tenant)
        result = await collector.collect(db, tenant, search(LIVE_CNPJ), 1)
        if result.error:
            raise AssertionError(result.error)
        assert result.new_publications > 0
        print(f"PASS PNCP real: {result.new_publications} publicações registradas no banco descartável.")
        files = await pncp.fetch_documents(f"{LIVE_CNPJ}-1-000048/2026")
        assert files and all(item["source_url"].startswith("https://pncp.gov.br/") for item in files)
        print(f"PASS PNCP real: metadados de {len(files)} documentos consultados sem baixar arquivos.")


if __name__ == "__main__":
    asyncio.run(verify_live() if "--live" in sys.argv else verify())
