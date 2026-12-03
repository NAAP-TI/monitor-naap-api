import os
from datetime import UTC, datetime
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb

from .pncp import Search


def connect():
    secret = Path(os.environ["NAAP_MVP_DB_PASSWORD_FILE"]).read_text(encoding="utf-8").strip()
    return psycopg.connect(
        host=os.environ.get("NAAP_MVP_DB_HOST", "postgres"),
        dbname=os.environ.get("NAAP_MVP_DB_NAME", "naap_monitor"),
        user="naap_mvp_reader",
        password=secret,
        connect_timeout=5,
        options="-c statement_timeout=5000",
    )


def load(search: Search) -> dict | None:
    with connect() as connection:
        row = connection.execute(
            "SELECT result, fetched_at FROM naap_mvp.query_snapshot WHERE query_key = %s",
            (search.model_dump_json(),),
        ).fetchone()
    if row is None:
        return None
    result, fetched_at = row
    return {**result, "fetched_at": fetched_at.isoformat(), "cached": True}


def save(search: Search, result: dict) -> dict:
    with connect() as connection:
        fetched_at = connection.execute(
            """
            INSERT INTO naap_mvp.query_snapshot (query_key, result, fetched_at)
            VALUES (%s, %s, %s)
            ON CONFLICT (query_key) DO UPDATE
              SET result = excluded.result, fetched_at = excluded.fetched_at
            RETURNING fetched_at
            """,
            (search.model_dump_json(), Jsonb(result), datetime.now(UTC)),
        ).fetchone()[0]
    return {**result, "fetched_at": fetched_at.isoformat(), "cached": False}
