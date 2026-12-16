#!/usr/bin/env bash
set -Eeuo pipefail

mode="${1:-}"
case "$mode" in
  daily|monthly) ;;
  *) echo 'usage: run-backup.sh daily|monthly' >&2; exit 2 ;;
esac

compose_env="${SGS_COMPOSE_ENV_FILE:-/etc/sgs/production/compose.env}"
compose_file="${SGS_COMPOSE_FILE:-/opt/sgs/deploy/compose.yml}"
project_root="${SGS_PROJECT_ROOT:-/opt/sgs}"
compose_args=(--env-file "$compose_env" -f "$compose_file")
if [[ -n "${SGS_COMPOSE_OVERLAY_FILE:-}" ]]; then
  if [[ ! -r "$SGS_COMPOSE_OVERLAY_FILE" ]]; then
    echo '[sgs-backup] optional Compose overlay is missing or unreadable' >&2
    exit 2
  fi
  compose_args+=(-f "$SGS_COMPOSE_OVERLAY_FILE")
fi
stanza="${PGBACKREST_STANZA:-sgs}"
repo=1
if [[ "$mode" == "monthly" ]]; then repo=2; fi

if [[ ! -r "$compose_env" || ! -r "$compose_file" ]]; then
  echo '[sgs-backup] configuration file missing or unreadable' >&2
  exit 2
fi

mkdir -p /var/lock/sgs
exec 9>/var/lock/sgs/pgbackrest.lock
if ! flock -n 9; then
  echo '[sgs-backup] another backup is running' >&2
  exit 1
fi

notify_failure() {
  logger -p user.crit -t sgs-pgbackrest 'backup failed; inspect restricted system journal'
  if [[ -n "${BACKUP_ALERT_WEBHOOK_URL:-}" ]]; then
    curl --silent --fail --max-time 10 \
      --header 'Content-Type: application/json' \
      --data '{"text":"SGS pgBackRest backup failed; inspect the restricted system journal."}' \
      "$BACKUP_ALERT_WEBHOOK_URL" >/dev/null 2>&1 || true
  fi
}
trap notify_failure ERR

cd "$project_root"
docker compose "${compose_args[@]}" \
  exec -T postgres pgbackrest --stanza="$stanza" --repo="$repo" backup --type=full
# O monitor do host lê os marcadores daqui; o CI aponta para um diretório temporário.
marker_dir="${SGS_BACKUP_MARKER_DIR:-/var/lib/sgs-backup}"
install -d -m 0700 "$marker_dir"
date -u +%s > "$marker_dir/last-$mode-success"
chmod 0600 "$marker_dir/last-$mode-success"
logger -p user.notice -t sgs-pgbackrest "completed $mode full backup"
