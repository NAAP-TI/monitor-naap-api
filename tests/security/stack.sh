#!/usr/bin/env bash
# Sobe uma cópia descartável do Monitor NAAP (PostgreSQL + API + SPA) num Linux sem Docker,
# só para a auditoria de segurança. Nunca aponta para homologação ou produção.
# Uso: bash tests/security/stack.sh [up|down]   (exige PostgreSQL 16+, Python 3.12+, Node 20+)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="${NAAP_AUDIT_WORK:-/tmp/naap-audit}"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
PORT="${NAAP_AUDIT_PORT:-8010}"
PGPORT="${NAAP_AUDIT_PGPORT:-54329}"
ADMIN=naap_monitor_local_admin
SECRETS="$WORK/secrets"
as_pg() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }

if [ "${1:-up}" = down ]; then
  [ -f "$WORK/api.pid" ] && kill "$(cat "$WORK/api.pid")" 2>/dev/null || true
  as_pg "$PGBIN/pg_ctl -D $WORK/pg -m fast stop" 2>/dev/null || true
  exit 0
fi

mkdir -p "$WORK" "$SECRETS/notifications"
[ "$(id -u)" = 0 ] && chown postgres "$WORK"
for name in postgres_password mvp_db_password auth_db_password demo_password; do
  [ -s "$SECRETS/$name" ] || python3 -c "import secrets;print(secrets.token_hex(16),end='')" > "$SECRETS/$name"
done
chmod 600 "$SECRETS"/*

if [ ! -d "$WORK/pg" ]; then
  echo "$(cat "$SECRETS/postgres_password")" > "$WORK/pwfile"; [ "$(id -u)" = 0 ] && chown postgres "$WORK/pwfile"
  as_pg "$PGBIN/initdb -D $WORK/pg -U $ADMIN --pwfile=$WORK/pwfile --auth-host=scram-sha-256 --auth-local=scram-sha-256 -E UTF8" >/dev/null
  rm -f "$WORK/pwfile"
fi
as_pg "$PGBIN/pg_ctl -D $WORK/pg -o '-p $PGPORT -k /tmp -c listen_addresses=127.0.0.1' -l $WORK/pg.log -w start" >/dev/null 2>&1 || true

export PGOPTIONS="-c client_min_messages=warning" PIP_DISABLE_PIP_VERSION_CHECK=1 PGHOST=127.0.0.1 PGPORT PGUSER=$ADMIN PGPASSWORD="$(cat "$SECRETS/postgres_password")"
psql -X -q -d postgres -tc "SELECT 1 FROM pg_database WHERE datname='naap_monitor'" | grep -q 1 \
  || { psql -X -q -d postgres -c "CREATE DATABASE naap_monitor"; \
       sed "s#/run/secrets/mvp_db_password#$SECRETS/mvp_db_password#" "$ROOT/infrastructure/mvp/init.sh" \
       | POSTGRES_USER=$ADMIN POSTGRES_DB=naap_monitor sh; }
export PGDATABASE=naap_monitor
NAAP_AUTH_DB_PASSWORD="$(cat "$SECRETS/auth_db_password")" NAAP_MVP_ROLE_PASSWORD="$(cat "$SECRETS/mvp_db_password")" \
  psql -X -q --no-password -v ON_ERROR_STOP=1 -f "$ROOT/infrastructure/database/migrate.sql" -f "$ROOT/infrastructure/auth/migrate.sql" >/dev/null

VENV="$WORK/venv"
[ -x "$VENV/bin/python" ] || python3 -m venv "$VENV"
"$VENV/bin/pip" install -q -r "$ROOT/backend/mvp/requirements.txt" pip-audit

if [ ! -f "$WORK/dist/index.html" ] || [ -n "$(find "$ROOT/frontend/src" -newer "$WORK/dist/index.html" -print -quit)" ]; then
  rm -rf "$WORK/web" && mkdir -p "$WORK/web"
  cp -r "$ROOT/frontend/package.json" "$ROOT/frontend/package-lock.json" "$ROOT/frontend/index.html" \
        "$ROOT/frontend/vite.config.js" "$ROOT/frontend/public" "$ROOT/frontend/src" "$WORK/web/"
  (cd "$WORK/web" && npm ci --ignore-scripts --no-audit --no-fund -s && npx vite build --outDir "$WORK/dist" --emptyOutDir >/dev/null)
fi

cat > "$WORK/env" <<ENV
export NAAP_MVP_DB_HOST=127.0.0.1 NAAP_MVP_DB_NAME=naap_monitor PGPORT=$PGPORT
export NAAP_MVP_DB_PASSWORD_FILE=$SECRETS/mvp_db_password NAAP_AUTH_DB_PASSWORD_FILE=$SECRETS/auth_db_password
export NAAP_DB_ADMIN_USER=$ADMIN NAAP_DB_ADMIN_PASSWORD_FILE=$SECRETS/postgres_password
export NAAP_FRONTEND_DIR=$WORK/dist NAAP_NOTIFICATIONS_DIR=$SECRETS/notifications NAAP_NOTIFIER=0 NAAP_BACKUP_SCHEDULER=0 NAAP_FISCAL_MONITOR=0 NAAP_BALANCE_WORKER=0 NAAP_AI_KEY_FILE=/nonexistent
export NAAP_TUNNEL_ORIGIN=\${NAAP_TUNNEL_ORIGIN:-https://monitor.audit.invalid}
ENV
. "$WORK/env"
[ -f "$WORK/api.pid" ] && kill "$(cat "$WORK/api.pid")" 2>/dev/null && sleep 1 || true
cd "$ROOT"
setsid "$VENV/bin/uvicorn" backend.mvp.app:app --host 127.0.0.1 --port "$PORT" \
  --no-proxy-headers --no-access-log > "$WORK/api.log" 2>&1 < /dev/null &
echo $! > "$WORK/api.pid"
for _ in $(seq 30); do curl -fs -H "Host: 127.0.0.1:$PORT" "http://127.0.0.1:$PORT/api/saude" >/dev/null && break; sleep 1; done
curl -fs "http://127.0.0.1:$PORT/api/saude" >/dev/null || { tail -30 "$WORK/api.log"; exit 1; }
("$VENV/bin/python" -m backend.mvp.demo < "$SECRETS/demo_password") >/dev/null
echo "API em http://127.0.0.1:$PORT  ·  env: $WORK/env  ·  senha demo: $SECRETS/demo_password"
