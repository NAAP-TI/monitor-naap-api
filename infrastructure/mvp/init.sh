#!/bin/sh
(
  set -eu
  NAAP_MVP_ROLE_PASSWORD="$(cat /run/secrets/mvp_db_password)"
  test -n "$NAAP_MVP_ROLE_PASSWORD"
  export NAAP_MVP_ROLE_PASSWORD
  psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 --single-transaction <<'SQL'
\getenv app_password NAAP_MVP_ROLE_PASSWORD
CREATE SCHEMA naap_mvp;
REVOKE ALL ON SCHEMA naap_mvp FROM PUBLIC;
CREATE TABLE naap_mvp.query_snapshot (
    query_key text PRIMARY KEY,
    result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
    fetched_at timestamptz NOT NULL
);
CREATE ROLE naap_mvp_reader LOGIN PASSWORD :'app_password'
    NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;
GRANT USAGE ON SCHEMA naap_mvp TO naap_mvp_reader;
GRANT SELECT, INSERT, UPDATE ON naap_mvp.query_snapshot TO naap_mvp_reader;
SQL
)
