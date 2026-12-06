import argparse
import asyncio
import json
import os
from dataclasses import asdict, dataclass, replace
from datetime import date, datetime
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from . import pncp
from .accounts import connection

MAX_PAGE = 5000


@dataclass(frozen=True)
class Progress:
    pages_processed: int
    new_publications: int
    next_page: int | None
    error: str | None = None


def lock_target(db, cnpj):
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"naap-monitor-target:{cnpj}",))


def check_enabled(db, tenant, cnpj):
    lock_target(db, cnpj)
    if not db.execute("SELECT 1 FROM naap_portfolio.organization "
                      "WHERE tenant_id = %s AND cnpj = %s AND monitoring_enabled", (tenant, cnpj)).fetchone():
        raise ValueError("O CNPJ não está habilitado para monitoramento neste grupo.")


def audit(db, tenant, key, outcome):
    db.execute("""INSERT INTO naap_portfolio.audit_event
        (tenant_id, actor_service, action, resource_type, resource_key, outcome)
        VALUES (%s, 'local-collector', 'collection.page', 'collection_checkpoint', %s, %s)""",
               (tenant, key, outcome))


def timestamp_with_offset(raw):
    if raw:
        try:
            parsed = datetime.fromisoformat(raw)
            if parsed.tzinfo:
                return parsed
        except ValueError:
            pass
    return None


def save_publication(db, tenant, cnpj, item):
    control = item["id"]
    db.execute("""INSERT INTO naap_portfolio.procurement
        (tenant_id, pncp_control, organization_cnpj, title, source_published_at, source_updated_at)
        VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (tenant_id, pncp_control) DO NOTHING""",
               (tenant, control, cnpj, item["title"], timestamp_with_offset(item["published"]),
                timestamp_with_offset(item["updated"])))
    owner = db.execute("SELECT organization_cnpj FROM naap_portfolio.procurement "
                       "WHERE tenant_id = %s AND pncp_control = %s", (tenant, control)).fetchone()
    if owner[0] != cnpj:
        raise pncp.PncpError("O controle PNCP está associado a outro órgão neste grupo.")
    return db.execute("""INSERT INTO naap_portfolio.procurement_event
        (tenant_id, pncp_control, event_key, event_kind, source_snapshot)
        VALUES (%s, %s, 'publication', 'publication', %s) ON CONFLICT DO NOTHING""",
                      (tenant, control, Jsonb(item))).rowcount


def set_checkpoint(db, scope, next_page, error):
    db.execute("""UPDATE naap_portfolio.collection_checkpoint
        SET next_page = %s, last_error = %s, updated_at = clock_timestamp()
        WHERE (tenant_id, cnpj, window_start, window_end, modality) = (%s, %s, %s, %s, %s)""",
               (next_page, error, *scope))


async def collect(db, tenant, search, max_pages, *, replay=False, fetch=pncp.fetch_page):
    if not search.cnpj or search.page != 1 or search.uf or not 1 <= max_pages <= 20:
        raise ValueError("Informe um CNPJ e um limite entre 1 e 20 páginas.")
    scope = (tenant, search.cnpj, search.start, search.end, search.modality)
    key = ":".join(map(str, scope))
    lock = f"naap-monitor-run:{key}"
    if not db.execute("SELECT pg_try_advisory_lock(hashtextextended(%s, 0))", (lock,)).fetchone()[0]:
        raise ValueError("Já existe uma coleta em andamento para esta janela.")
    try:
        with db.transaction():
            check_enabled(db, tenant, search.cnpj)
            db.execute("""INSERT INTO naap_portfolio.collection_checkpoint
                (tenant_id, cnpj, window_start, window_end, modality)
                VALUES (%s, %s, %s, %s, %s) ON CONFLICT DO NOTHING""", scope)
            next_page = db.execute("""SELECT next_page FROM naap_portfolio.collection_checkpoint
                WHERE (tenant_id, cnpj, window_start, window_end, modality) = (%s, %s, %s, %s, %s)""", scope).fetchone()[0]
            if next_page is None and replay:
                next_page = 1
                set_checkpoint(db, scope, next_page, None)
        progress = Progress(0, 0, next_page)
        while progress.next_page is not None and progress.pages_processed < max_pages:
            page_number = progress.next_page
            try:
                with db.transaction():
                    check_enabled(db, tenant, search.cnpj)
                page = await fetch(search.model_copy(update={"page": page_number}))
                page_count = page["pages"]
                empty_first_page = page_number == 1 and page_count == 0 and not page["items"]
                if (page["page"] != page_number or page_count is None
                        or not (empty_first_page or page_number <= page_count <= MAX_PAGE and page["items"])
                        or any(item["cnpj"] != search.cnpj for item in page["items"])):
                    raise pncp.PncpError("O PNCP retornou uma página fora do escopo ou dos limites da coleta.")
                with db.transaction():
                    check_enabled(db, tenant, search.cnpj)
                    inserted = sum(save_publication(db, tenant, search.cnpj, item) for item in page["items"])
                    next_page = page_number + 1 if page_number < page_count else None
                    set_checkpoint(db, scope, next_page, None)
                    audit(db, tenant, f"{key}:{page_number}", "success")
                progress = Progress(progress.pages_processed + 1, progress.new_publications + inserted, next_page)
            except (pncp.PncpError, psycopg.Error) as exc:
                if isinstance(exc, psycopg.Error):
                    if db.closed or not exc.sqlstate:
                        raise
                    error = f"Gravação interrompida pelo banco (SQLSTATE {exc.sqlstate})."
                else:
                    error = str(exc)
                with db.transaction():
                    check_enabled(db, tenant, search.cnpj)
                    set_checkpoint(db, scope, page_number, error)
                    audit(db, tenant, f"{key}:{page_number}", "failure")
                return replace(progress, error=error)
        return progress
    finally:
        if not db.closed:
            db.execute("SELECT pg_advisory_unlock(hashtextextended(%s, 0))", (lock,))


def configure_connection(db, tenant):
    db.autocommit = True
    db.execute("SET ROLE naap_monitoring_runtime")
    db.execute("SELECT set_config('naap.tenant_id', %s, false)", (str(tenant),))


def main():
    cli = argparse.ArgumentParser(description="Consulta de publicações PNCP de uma carteira habilitada.")
    cli.add_argument("tenant", type=UUID, help="Identificador do grupo")
    cli.add_argument("cnpj", help="CNPJ cadastrado e habilitado")
    cli.add_argument("start", type=date.fromisoformat)
    cli.add_argument("end", type=date.fromisoformat)
    cli.add_argument("modality", type=int, choices=sorted(pncp.MODALITIES))
    cli.add_argument("--max-pages", type=int, default=3, choices=range(1, 21), metavar="1..20")
    cli.add_argument("--replay", action="store_true", help="Consulta novamente uma janela já concluída.")
    args = cli.parse_args()
    try:
        search = pncp.Search(start=args.start, end=args.end, modality=args.modality, cnpj=args.cnpj.upper())
        with connection(os.environ.get("NAAP_DB_ADMIN_USER", "naap_monitor_local_admin"),
                        "NAAP_DB_ADMIN_PASSWORD_FILE") as db:
            configure_connection(db, args.tenant)
            progress = asyncio.run(collect(db, args.tenant, search, args.max_pages, replay=args.replay))
    except ValidationError:
        cli.error("Informe um CNPJ válido e um intervalo de até 31 dias.")
    except ValueError as exc:
        cli.error(str(exc))
    except psycopg.Error as exc:
        cli.error(f"Coleta interrompida pelo banco (SQLSTATE {exc.sqlstate or 'conexão'}).")
    print(json.dumps(asdict(progress), ensure_ascii=False))
    return 1 if progress.error else 0


if __name__ == "__main__":
    raise SystemExit(main())
