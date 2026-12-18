#!/usr/bin/env bash
set -euo pipefail

worker_dir="${RUNNER_TEMP:?}/sgs-flow-worker"
mkdir -p "$worker_dir"

report_sanitized_diagnostics() {
  local diagnostics
  diagnostics="$(
    grep -Eo '"(event|errorName)"[[:space:]]*:[[:space:]]*"[^"]+"|"code"[[:space:]]*:[[:space:]]*"[A-Z0-9_]+' "$worker_dir/worker.log" |
      sort -u || true
  )"
  if [ -n "$diagnostics" ]; then
    printf 'Diagnóstico sanitizado do worker:\n%s\n' "$diagnostics"
  fi
}

npm run start:worker > "$worker_dir/worker.log" 2>&1 &
echo "$!" > "$worker_dir/worker.pid"

for attempt in $(seq 1 60); do
  if curl --silent --fail http://127.0.0.1:18081/health/ready >/dev/null; then
    echo 'Worker sintético pronto.'
    exit 0
  fi

  worker_pid="$(cat "$worker_dir/worker.pid")"
  if ! kill -0 "$worker_pid" 2>/dev/null; then
    report_sanitized_diagnostics
    echo 'Worker sintético encerrou antes de ficar pronto.'
    exit 1
  fi

  sleep 2
done

report_sanitized_diagnostics
echo 'Worker sintético não ficou pronto no prazo.'
exit 1
