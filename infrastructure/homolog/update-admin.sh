#!/usr/bin/env bash
set -euo pipefail
umask 077

digest="$1"
[[ "$digest" =~ ^[a-f0-9]{64}$ ]]
project=naap-monitor-homolog
original=3dbb540e6821e687da53684bfb054289ffedd90bb85ca4bd69275be20d517c3e
root="$HOME/$project"
stack="$root/stack"
release="gestao-${digest:0:16}"
marker="$stack/.naap-homolog-revision"
base_runner="$stack/compose-0a3d927.sh"
runner="$stack/compose-$release.sh"
new_env="$stack/homolog-$release.env"

[[ -d "$root" && ! -L "$root" && -O "$root" && "$(stat -c %a -- "$root")" == 700 ]]
[[ -d "$stack" && ! -L "$stack" && -O "$stack" ]]
exec 9>"$root/.deploy.lock"
flock -n 9 || { echo 'Já existe um deploy em andamento para esta stack.' >&2; exit 1; }
[[ -f "$marker" && ! -L "$marker" && -f "$stack/compose.sh" && ! -L "$stack/compose.sh" ]]
installed="$(cat "$marker")"
[[ "$installed" =~ ^[a-f0-9]{64}$ ]]
if [[ "$installed" != "$original" ]]; then
  previous_release="gestao-${installed:0:16}"
  previous_source="$stack/app-$previous_release/.source-digest"
  [[ -f "$previous_source" && ! -L "$previous_source" && "$(cat "$previous_source")" == "$installed" ]] || {
    echo 'A revisão da stack difere de uma atualização conhecida.' >&2; exit 1;
  }
  [[ -x "$stack/compose-$previous_release.sh" && ! -L "$stack/compose-$previous_release.sh" ]]
fi

work="$(mktemp -d "$root/.update-admin.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
cat > "$work/source.tar.gz"
printf '%s  %s\n' "$digest" "$work/source.tar.gz" | sha256sum --check --status

if [[ ! -e "$base_runner" ]]; then
  grep -Fq 'app-0a3d927/infrastructure/compose.mvp.yaml' "$stack/compose.sh"
  install -m 0700 "$stack/compose.sh" "$base_runner"
fi
[[ -f "$base_runner" && ! -L "$base_runner" ]]
[[ -f "$stack/homolog.env" && ! -L "$stack/homolog.env" ]]
grep -Fxq 'NAAP_APP_IMAGE=naap-monitor:homolog-0a3d927' "$stack/homolog.env"
grep -Fxq 'NAAP_HTTP_PORT=8011' "$stack/homolog.env"
grep -Fxq 'NAAP_PUBLIC_ORIGIN=' "$stack/homolog.env"
grep -Fxq 'NAAP_LOCAL_ADMIN_DEMO=0' "$stack/homolog.env"
pg="$("$base_runner" ps -q postgres)"
[[ -n "$pg" && "$(stat -c %a -- "$stack")" == 700 ]]
exec_db() { "$base_runner" exec -T postgres "$@"; }
exec_db pg_isready -U naap_monitor_local_admin -d naap_monitor

if [[ -e "$stack/app-$release" ]]; then
  [[ ! -L "$stack/app-$release" && "$(cat "$stack/app-$release/.source-digest")" == "$digest" ]]
else
  mkdir "$work/source"
  tar --same-permissions --no-same-owner -xzf "$work/source.tar.gz" -C "$work/source"
  # These directories are bind-mounted and traversed by the container's postgres user.
  chmod 0755 "$work/source/infrastructure/auth" "$work/source/infrastructure/database" \
    "$work/source/infrastructure/database/migrations"
  chmod 0644 "$work/source/infrastructure/auth/"*.sh "$work/source/infrastructure/auth/"*.sql \
    "$work/source/infrastructure/database/migrate.sql" "$work/source/infrastructure/database/migrations/0001_portfolio.sql"
  printf '%s\n' "$digest" > "$work/source/.source-digest"
  mv -T -- "$work/source" "$stack/app-$release"
fi
sed -e "s/app-0a3d927/app-$release/g" -e "s/homolog\.env/homolog-$release.env/g" \
  "$base_runner" > "$work/compose.sh"
sed "s/naap-monitor:homolog-0a3d927/naap-monitor:homolog-$release/" \
  "$stack/homolog.env" > "$work/compose.env"
install -m 0700 "$work/compose.sh" "$runner"
install -m 0600 "$work/compose.env" "$new_env"
"$runner" config --quiet
"$runner" build mvp

backup="$(mktemp "$root/pre-gestao-XXXXXXXX.dump")"
if ! exec_db sh -ec 'export PGPASSWORD="$(cat /run/secrets/postgres_password)"
    exec pg_dump -w -h 127.0.0.1 -U naap_monitor_local_admin -d naap_monitor --format=custom' > "$backup" ||
   ! exec_db pg_restore --list < "$backup" >/dev/null; then
  rm -f -- "$backup"
  echo 'Falha ao preparar o backup. A atualização foi interrompida.' >&2
  exit 1
fi
printf 'Backup do banco: %s\n' "$backup"

health() {
  curl --fail --silent --show-error --max-time 10 'http://127.0.0.1:8011/api/saude' &&
  [[ "$(curl --silent --show-error --max-time 10 --output /dev/null --write-out '%{http_code}' \
       'http://127.0.0.1:8011/api/gestao')" == 401 ]] &&
  [[ "$(curl --silent --show-error --max-time 10 --output /dev/null --write-out '%{http_code}' \
       'http://127.0.0.1:8011/perfil/licitacoes')" == 303 ]]
}
if ! "$runner" run --rm --no-deps -T portfolio-migrations; then
  echo 'A migração não concluiu. A aplicação anterior continua instalada.' >&2
  exit 1
fi
cat > "$work/dispatch.sh" <<'RUNNER'
#!/usr/bin/env bash
set -euo pipefail
root="$(cd -- "$(dirname -- "$0")" && pwd -P)"
revision="$(cat "$root/.naap-homolog-revision")"
[[ "$revision" =~ ^[a-f0-9]{64}$ ]]
if [[ "$revision" == 3dbb540e6821e687da53684bfb054289ffedd90bb85ca4bd69275be20d517c3e ]]; then
  exec "$root/compose-0a3d927.sh" "$@"
fi
exec "$root/compose-gestao-${revision:0:16}.sh" "$@"
RUNNER
chmod 0700 "$work/dispatch.sh"
mv -fT -- "$work/dispatch.sh" "$stack/compose.sh"
if ! { "$runner" up -d --no-deps --no-build --wait --wait-timeout 120 mvp && health; }; then
  echo 'Falha na atualização. Tentando restaurar a aplicação anterior no mesmo banco.' >&2
  "$stack/compose.sh" up -d --no-deps --no-build --wait --wait-timeout 120 mvp || "$runner" ps -a
  exit 1
fi
printf '%s\n' "$digest" > "$work/revision"
mv -fT -- "$work/revision" "$marker"
printf '\nAplicação atualizada na homologação privada.\n'
