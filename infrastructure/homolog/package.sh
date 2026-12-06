#!/usr/bin/env bash
set -euo pipefail

revision="$1"
output="$2"
[[ "$revision" =~ ^[a-f0-9]{40}$ && "$(git rev-parse HEAD)" == "$revision" ]]
mkdir -- "$output"

# Only tracked application, Compose and migration files belong in this artifact.
entries="$(git ls-tree -r --full-tree "$revision" -- .dockerignore backend/mvp frontend/mvp \
  infrastructure/compose.yaml infrastructure/compose.mvp.yaml infrastructure/database/migrate.sql \
  infrastructure/database/migrations infrastructure/mvp/init.sh infrastructure/auth)"
files=()
while IFS=$'\t' read -r metadata path; do
  case "$path" in
    frontend/mvp/react/package.json|frontend/mvp/react/package-lock.json|frontend/mvp/react/panels.jsx|frontend/mvp/react/vite.config.js)
      [[ "$metadata" == '100644 blob '* || "$metadata" == '100755 blob '* ]]
      files+=("$path")
      ;;
    frontend/mvp/*/*) ;;
    .dockerignore|backend/mvp/*.py|backend/mvp/Dockerfile|backend/mvp/requirements.txt|\
    frontend/mvp/*.html|frontend/mvp/*.js|frontend/mvp/*.css|infrastructure/compose*.yaml|\
    infrastructure/database/*.sql|infrastructure/mvp/init.sh|infrastructure/auth/*.sql|infrastructure/auth/migrate.sh)
      [[ "$metadata" == '100644 blob '* || "$metadata" == '100755 blob '* ]]
      files+=("$path")
      ;;
  esac
done <<< "$entries"
((${#files[@]} > 0))

git archive --format=tar "$revision" -- "${files[@]}" | gzip -n > "$output/source.tar.gz"
printf '%s\n' "$revision" > "$output/revision"
