#!/usr/bin/env bash
set -Eeuo pipefail

compose_env="${SGS_COMPOSE_ENV_FILE:-/etc/sgs/production/compose.env}"
compose_file="${SGS_COMPOSE_FILE:-/opt/sgs/deploy/compose.yml}"
project_root="${SGS_PROJECT_ROOT:-/opt/sgs}"
disk_limit="${SGS_DISK_ALERT_PERCENT:-80}"
alerts=()

alert() {
  local code="$1"
  alerts+=("$code")
  logger -p user.warning -t sgs-monitor "alert=$code"
}

notify() {
  local message="$1"
  if [[ -z "${BACKUP_ALERT_WEBHOOK_URL:-}" ]]; then
    return 2
  fi

  curl --silent --fail --max-time 10 \
    --header 'Content-Type: application/json' \
    --data "{\"text\":\"SGS monitor alert: $message\"}" \
    "$BACKUP_ALERT_WEBHOOK_URL" >/dev/null 2>&1
}

disk_percent="$(df -P /var/lib/docker 2>/dev/null | awk 'NR == 2 { gsub(/%/, "", $5); print $5 }')"
if [[ "$disk_percent" =~ ^[0-9]+$ ]] && (( disk_percent >= disk_limit )); then
  alert disk-usage-high
fi

now="$(date -u +%s)"
marker_dir="${SGS_BACKUP_MARKER_DIR:-/var/lib/sgs-backup}"
daily_stamp="$marker_dir/last-daily-success"
monthly_stamp="$marker_dir/last-monthly-success"
is_stale() {
  local stamp="$1"
  local max_age="$2"
  local recorded
  if [[ ! -r "$stamp" ]]; then return 0; fi
  recorded="$(cat "$stamp")"
  [[ "$recorded" =~ ^[0-9]+$ ]] || return 0
  (( now - recorded > max_age ))
}
if is_stale "$daily_stamp" 93600; then
  alert daily-backup-stale-or-missing
fi
if is_stale "$monthly_stamp" 3024000; then
  alert monthly-backup-stale-or-missing
fi

if [[ -r "$compose_env" && -r "$compose_file" ]]; then
  cd "$project_root"
  mapfile -t container_ids < <(docker compose --env-file "$compose_env" -f "$compose_file" ps -q)
  for container_id in "${container_ids[@]}"; do
    details="$(docker inspect --format '{{.Name}}|{{.RestartCount}}|{{.State.Status}}' "$container_id")"
    IFS='|' read -r _name restart_count state <<< "$details"
    if [[ "$state" != running ]]; then
      alert container-not-running
    elif [[ "$restart_count" =~ ^[0-9]+$ ]] && (( restart_count >= 5 )); then
      alert container-restart-loop
    fi
  done

  status_counts="$(docker compose --env-file "$compose_env" -f "$compose_file" \
    logs --since=5m --no-color caddy 2>/dev/null | awk '
      match($0, /"status":[0-9]+/) {
        code = substr($0, RSTART + 9, RLENGTH - 9)
        total++
        if (code >= 500) errors++
      }
      END { printf "%d %d\n", total, errors }
    ')"
  read -r request_count error_count <<< "$status_counts"
  if [[ "$request_count" =~ ^[0-9]+$ && "$error_count" =~ ^[0-9]+$ ]] && (( request_count >= 20 )); then
    if (( error_count * 100 >= request_count * 5 )); then
      alert caddy-5xx-rate-high
    fi
  fi
else
  alert monitor-compose-config-missing
fi

if (( ${#alerts[@]} > 0 )); then
  alert_codes="$(printf '%s,' "${alerts[@]}")"
  alert_codes="${alert_codes%,}"
  channel_status=0
  notify "$alert_codes" || channel_status=$?
  if (( channel_status == 2 )); then
    alert_codes="$alert_codes,monitor-alert-channel-missing"
  elif (( channel_status != 0 )); then
    alert_codes="$alert_codes,monitor-alert-channel-failed"
  fi
  printf '[sgs-monitor] alerts=%s\n' "$alert_codes"
  if (( channel_status != 0 )); then
    exit 1
  fi
else
  printf '%s\n' '[sgs-monitor] status=ok'
fi
