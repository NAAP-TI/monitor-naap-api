import asyncio
import json
import os
from argparse import ArgumentParser
from dataclasses import asdict
from datetime import date

from backend.mvp.accounts import connection
from backend.mvp import collector, pncp
from lab_pncp import configure


def main():
    configure()
    parser = ArgumentParser(description="Coleta fictícia do laboratório local.")
    parser.add_argument("group", choices=("aurora", "vale"))
    parser.add_argument("day", type=date.fromisoformat)
    parser.add_argument("--replay", action="store_true")
    args = parser.parse_args()
    group, cnpj = ("Grupo Aurora (teste)", "00000000000101") if args.group == "aurora" else (
        "Grupo Vale (teste)", "00000000000202"
    )
    with connection(os.environ["NAAP_DB_ADMIN_USER"], "NAAP_DB_ADMIN_PASSWORD_FILE") as db:
        row = db.execute("SELECT tenant_id FROM naap_portfolio.tenant WHERE name = %s", (group,)).fetchone()
        if row is None:
            parser.error("Execute o provisionamento inicial do laboratório.")
        db.commit()
        tenant = row[0]
        collector.configure_connection(db, tenant)
        search = pncp.Search(start=args.day, end=args.day, modality=6, cnpj=cnpj)
        progress = asyncio.run(collector.collect(db, tenant, search, 3, replay=args.replay))
        print(json.dumps(asdict(progress), ensure_ascii=False))
        return int(progress.error is not None)


if __name__ == "__main__":
    raise SystemExit(main())
