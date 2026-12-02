#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"

project="${1:-}"
if [[ ! "$project" =~ ^naap-(ci-[0-9]+-[0-9]+|monitor-test-[a-f0-9]{32})$ ]]; then
  echo "Informe um nome de projeto reservado para o teste sintético." >&2
  exit 2
fi

if [[ -n "${DOCKER_CONTEXT:-}" || -z "${DOCKER_HOST:-}" ]]; then
  endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
else
  endpoint="$DOCKER_HOST"
fi
if [[ "$endpoint" != unix:///* ]]; then
  echo "O teste requer o socket Unix de um Docker Engine local." >&2
  exit 2
fi
unset DOCKER_CONTEXT
export DOCKER_HOST="$endpoint"
export POSTGRES_DB=naap_monitor POSTGRES_USER=naap_monitor_local_admin

compose() {
  docker compose --env-file /dev/null -f compose.yaml -p "$project" "$@"
}

docker compose version
docker version --format 'Docker Engine {{.Server.Version}}'
label="label=com.docker.compose.project=$project"
containers="$(docker ps -aq --filter "$label")"
networks="$(docker network ls -q --filter "$label")"
volumes="$(docker volume ls -q --filter "$label")"
network_names="$(docker network ls --format '{{.Name}}')"
volume_names="$(docker volume ls --format '{{.Name}}')"
if [[ -n "$containers$networks$volumes" ]] ||
  grep -Fxq -- "${project}_private" <<< "$network_names" ||
  grep -Fxq -e "${project}_postgres_data" -e "${project}_redis_data" <<< "$volume_names"; then
  echo "O projeto de teste já tem recursos Docker." >&2
  exit 2
fi

umask 077
mkdir -- secrets
started=false
cleanup() {
  result=$?
  if "$started"; then
    compose down --volumes || result=1
  fi
  rm -f -- secrets/postgres_password secrets/redis.conf || result=1
  rmdir -- secrets || result=1
  exit "$result"
}
trap cleanup EXIT
openssl rand -hex 32 > secrets/postgres_password
redis_password="$(openssl rand -hex 32)"
printf 'requirepass %s\n' "$redis_password" > secrets/redis.conf
unset redis_password
chmod 0444 secrets/postgres_password secrets/redis.conf
compose config --quiet

postgres_sql() {
  compose exec -T postgres sh -ec '
    export PGPASSWORD="$(cat /run/secrets/postgres_password)"
    exec psql -w -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atq -v ON_ERROR_STOP=1 "$@"
  ' sh "$@"
}

redis_command() {
  compose exec -T redis sh -ec '
    export REDISCLI_AUTH="$(awk "/^requirepass / { print \$2 }" /run/secrets/redis_config)"
    exec redis-cli -e --raw "$@"
  ' sh "$@"
}

started=true
compose up -d --wait --wait-timeout 120
test "$(docker network inspect --format '{{.Internal}}' "${project}_private")" = true
for service in postgres redis; do
  container_id="$(compose ps -q "$service")"
  test "$(docker inspect --format '{{len .HostConfig.PortBindings}}' "$container_id")" = 0
done
postgres_sql -c 'SELECT 1' >/dev/null
if postgres_denial="$(compose exec -T postgres sh -c 'LC_ALL=C PGPASSWORD=invalid psql -Xw -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT 1"' 2>&1)"; then
  echo "PostgreSQL aceitou a senha inválida do teste." >&2
  exit 1
fi
if [[ "$postgres_denial" != *"password authentication failed"* ]]; then
  echo "A tentativa no PostgreSQL falhou sem confirmação de rejeição da senha." >&2
  exit 1
fi
redis_denial="$(compose exec -T redis redis-cli --raw ping 2>&1 || true)"
[[ "$redis_denial" == *"NOAUTH Authentication required."* ]]
echo "PASS: saúde, rede interna, portas e autenticação."

postgres_sql -c 'CREATE TABLE ci_probe (value integer NOT NULL); INSERT INTO ci_probe VALUES (42);'
test "$(redis_command SET ci_probe 42)" = OK
compose down
compose up -d --wait --wait-timeout 120
test "$(postgres_sql -c 'SELECT value FROM ci_probe')" = 42
test "$(redis_command GET ci_probe)" = 42
echo "PASS: volumes preservados após recriação."
