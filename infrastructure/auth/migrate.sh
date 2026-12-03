#!/bin/sh
set -eu

PGPASSWORD="$(cat /run/secrets/postgres_password)"
NAAP_AUTH_DB_PASSWORD="$(cat /run/secrets/auth_db_password)"
NAAP_MVP_ROLE_PASSWORD="$(cat /run/secrets/mvp_db_password)"
test -n "$PGPASSWORD"
test -n "$NAAP_AUTH_DB_PASSWORD"
test -n "$NAAP_MVP_ROLE_PASSWORD"
export PGPASSWORD NAAP_AUTH_DB_PASSWORD NAAP_MVP_ROLE_PASSWORD

psql -X --no-password -v ON_ERROR_STOP=1 -f /naap-db/migrate.sql -f /naap-auth/migrate.sql
