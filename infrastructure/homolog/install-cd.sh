#!/usr/bin/env bash
set -euo pipefail
umask 077

mode="${1:---poll}"
if (( $# > 1 )) || [[ "$mode" != --poll && "$mode" != --runner ]]; then
  echo 'Uso: install-cd.sh [--poll|--runner]' >&2
  exit 1
fi

source_dir="$(cd -- "$(dirname -- "$0")" && pwd -P)"
root="$HOME/naap-monitor-homolog"
state="$root/cd"
units="$HOME/.config/systemd/user"

[[ -d "$root" && ! -L "$root" && -O "$root" && "$(stat -c %a -- "$root")" == 700 ]]
[[ -d "$root/stack" && ! -L "$root/stack" && -O "$root/stack" && ! -L "$state" ]]
[[ -x "$root/stack/compose.sh" && ! -L "$root/stack/compose.sh" ]]
[[ -f "$root/stack/.naap-homolog-revision" && ! -L "$root/stack/.naap-homolog-revision" ]]
command -v python3 >/dev/null
systemctl --user show-environment >/dev/null
if [[ "$mode" == --runner ]]; then
  previous_state="$(systemctl --user show naap-monitor-homolog-cd.service --property=ActiveState --value || true)"
  if systemctl --user is-enabled --quiet naap-monitor-homolog-cd.timer ||
     systemctl --user is-active --quiet naap-monitor-homolog-cd.timer ||
     [[ "$previous_state" =~ ^(active|activating|reloading|deactivating)$ ]]; then
    echo 'Desative o timer anterior e aguarde o fim do serviço antes de mudar para o runner.' >&2
    exit 1
  fi
elif [[ "$(loginctl show-user "$(id -un)" -p Linger --value)" != yes ]]; then
  echo 'Ative o linger para a conta antes de instalar o CD.' >&2
  exit 1
fi
"$root/stack/compose.sh" ps postgres mvp
install -d -m 0700 -- "$state"
if [[ "$mode" == --runner ]]; then
  exec 9>"$state/lock"
  flock -n 9 || { echo 'Há uma atualização em andamento. Aguarde antes de instalar o modo runner.' >&2; exit 1; }
fi
install -m 0700 -- "$source_dir/reconcile.py" "$state/reconcile.py"
install -m 0700 -- "$source_dir/update-admin.sh" "$state/update-admin.sh"
install -m 0600 -- "$source_dir/../compose.yaml" "$source_dir/../compose.mvp.yaml" "$state/"
install -m 0600 -- "$source_dir/../../backend/mvp/Dockerfile" "$source_dir/../../backend/mvp/Dockerfile.dockerignore" "$state/"
install -m 0600 -- "$source_dir/../auth/migrate.sh" "$source_dir/../mvp/init.sh" "$state/"
if [[ "$mode" == --runner ]]; then
  printf 'Atualizador pronto para o runner da homologação.\n'
  exit 0
fi
mkdir -p -- "$units"
install -m 0644 -- "$source_dir/naap-monitor-homolog-cd.service" "$source_dir/naap-monitor-homolog-cd.timer" "$units/"

if [[ ! -e "$state/github-token" ]]; then
  [[ ! -L "$state/github-token" ]]
  read -rs -p 'Token de leitura do GitHub: ' token
  printf '\n'
  [[ "$token" =~ ^[A-Za-z0-9_]+$ ]] || { echo 'Token inválido.' >&2; exit 1; }
  (set -o noclobber; printf '%s\n' "$token" > "$state/github-token")
  unset token
fi
systemctl --user daemon-reload
# Run once interactively so a bad token or a broken installation is visible before enabling the timer.
systemctl --user start naap-monitor-homolog-cd.service
systemctl --user enable --now naap-monitor-homolog-cd.timer
systemctl --user list-timers naap-monitor-homolog-cd.timer
