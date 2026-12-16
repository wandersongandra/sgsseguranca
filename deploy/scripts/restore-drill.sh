#!/usr/bin/env bash
set -Eeuo pipefail

compose_env="${SGS_COMPOSE_ENV_FILE:-/etc/sgs/staging/compose.env}"
compose_file="${SGS_COMPOSE_FILE:-/opt/sgs/deploy/compose.yml}"
project_root="${SGS_PROJECT_ROOT:-/opt/sgs}"
compose_args=(--env-file "$compose_env" -f "$compose_file")
if [[ -n "${SGS_COMPOSE_OVERLAY_FILE:-}" ]]; then
  if [[ ! -r "$SGS_COMPOSE_OVERLAY_FILE" ]]; then
    echo '[sgs-restore] optional Compose overlay is missing or unreadable' >&2
    exit 2
  fi
  compose_args+=(-f "$SGS_COMPOSE_OVERLAY_FILE")
fi
if [[ ! -r "$compose_env" || ! -r "$compose_file" ]]; then
  echo '[sgs-restore] configuration file missing or unreadable' >&2
  exit 2
fi
if ! awk -F= '$1 == "SGS_ENVIRONMENT" { gsub(/\r$/, "", $2); count++; value=$2 } END { exit !(count == 1 && value == "staging") }' "$compose_env"; then
  echo '[sgs-restore] restore is allowed only for an explicitly staging environment file' >&2
  exit 2
fi
if [[ "${RESTORE_CONFIRMATION:-}" != "RESTORE_TO_EMPTY_VALIDATION_VOLUME" ]]; then
  echo '[sgs-restore] explicit empty-volume confirmation is required' >&2
  exit 2
fi
database_name="$(awk -F= '$1 == "POSTGRES_DB" { print substr($0, index($0, "=") + 1); exit }' "$compose_env")"
if [[ -z "$database_name" || ! "$database_name" =~ ^[a-zA-Z0-9_]+$ ]]; then
  echo '[sgs-restore] database name is missing or invalid' >&2
  exit 2
fi

cd "$project_root"
docker compose --profile ingress "${compose_args[@]}" stop cloudflared
docker compose "${compose_args[@]}" stop api worker frontend caddy
docker compose --profile restore "${compose_args[@]}" run --rm restore
docker compose --profile restore "${compose_args[@]}" up -d --wait restore-verify
docker compose --profile restore "${compose_args[@]}" exec -T restore-verify sh -lc \
  'PGPASSWORD="$POSTGRES_PASSWORD" psql --no-password -U sgs_app -d "$POSTGRES_DB" -Atqc "SELECT current_database(), count(*) FROM pg_catalog.pg_tables WHERE schemaname = current_schema();"'
echo '[sgs-restore] validation query passed; restore volume retained for review'
