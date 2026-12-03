#!/usr/bin/env bash
set -euo pipefail

scratch="$(mktemp -d)"
export PGHOST="$scratch" PGUSER=postgres
initdb -D "$scratch/data" --auth-local=trust --auth-host=reject --no-instructions
pg_ctl -D "$scratch/data" -o "-c listen_addresses='' -k $scratch" -w start
trap 'pg_ctl -D "$scratch/data" -m immediate -w stop' EXIT

createdb naap_sprint3
export PGDATABASE=naap_sprint3
psql -X -q -v ON_ERROR_STOP=1 -f /naap-db/migrate.sql
psql -X -q -v ON_ERROR_STOP=1 -f /naap-db/migrate.sql
test "$(psql -X -Atqc 'SELECT count(*) FROM naap_portfolio.schema_migration')" = 1
echo 'PASS: migration applied and safely re-run.'

createdb naap_sprint3_collision
if psql -X -q -d naap_sprint3_collision -v ON_ERROR_STOP=1 -f /naap-db/migrate.sql >"$scratch/collision.log" 2>&1; then
    echo 'FAIL: migration adopted a previously existing cluster-wide role.' >&2
    exit 1
fi
grep -q 'Role naap_portfolio_runtime already exists' "$scratch/collision.log"
test "$(psql -X -d naap_sprint3_collision -Atqc "SELECT to_regnamespace('naap_portfolio') IS NULL")" = t
echo 'PASS: role collision rolls back the migration.'

psql -X -q -v ON_ERROR_STOP=1 --single-transaction -f /naap-db/fixtures.sql
psql -X -q -v ON_ERROR_STOP=1 -f /naap-db/verify.sql

write_event() {
    psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SET LOCAL ROLE naap_portfolio_runtime;
SET LOCAL naap.tenant_id = '00000000-0000-4000-a000-000000000001';
INSERT INTO naap_portfolio.procurement_event (tenant_id, pncp_control, event_key, event_kind)
VALUES ('00000000-0000-4000-a000-000000000001', 'synthetic-control', 'publication-1', 'publication')
ON CONFLICT (tenant_id, pncp_control, event_key) DO NOTHING;
SELECT pg_sleep(0.4);
COMMIT;
SQL
}

write_event & first=$!
write_event & second=$!
wait "$first"
wait "$second"
test "$(psql -X -Atqc 'SELECT count(*) FROM naap_portfolio.procurement_event')" = 1
echo 'PASS: two concurrent writers persisted one event.'

pg_dump --format=custom --file="$scratch/portfolio.dump"
createdb -T template0 naap_sprint3_restore
pg_restore --exit-on-error --single-transaction --dbname=naap_sprint3_restore "$scratch/portfolio.dump"

for table in tenant account municipality organization assignment procurement procurement_event audit_event schema_migration; do
    original="$(psql -X -Atqc "SELECT count(*) FROM naap_portfolio.$table")"
    restored="$(psql -X -d naap_sprint3_restore -Atqc "SELECT count(*) FROM naap_portfolio.$table")"
    test "$original" = "$restored"
done
restored_title="$(psql -X -d naap_sprint3_restore -qAt -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SET LOCAL ROLE naap_portfolio_runtime;
SET LOCAL naap.tenant_id = '00000000-0000-4000-a000-000000000002';
SELECT title FROM naap_portfolio.procurement;
COMMIT;
SQL
)"
test "$restored_title" = 'Procurement B'
echo 'PASS: backup restored in a separate database in the same cluster with RLS, records and audit trail.'
