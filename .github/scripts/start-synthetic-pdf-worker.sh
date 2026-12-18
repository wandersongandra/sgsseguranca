#!/usr/bin/env bash
set -euo pipefail

worker_dir="${RUNNER_TEMP:?}/sgs-flow-worker"
mkdir -p "$worker_dir"

report_sanitized_diagnostics() {
  local diagnostics
  diagnostics="$(
    grep -Eo '"(event|errorName)"[[:space:]]*:[[:space:]]*"[^"]+"|"code"[[:space:]]*:[[:space:]]*"[A-Z0-9_]+"|EnvironmentContractError: [A-Z0-9_]+: [A-Z_]+' "$worker_dir/worker.log" |
      sort -u || true
  )"
  if [ -n "$diagnostics" ]; then
    printf 'Diagnóstico sanitizado do worker:\n%s\n' "$diagnostics"
  fi
}

(
  if npm run start:worker > "$worker_dir/worker.log" 2>&1; then
    exit_code=0
  else
    exit_code=$?
  fi
  printf '%s\n' "$exit_code" > "$worker_dir/worker.exit"
) &
echo "$!" > "$worker_dir/worker.pid"

for attempt in $(seq 1 60); do
  if curl --silent --fail http://127.0.0.1:18081/health/ready >/dev/null; then
    echo 'Worker sintético pronto.'
    exit 0
  fi

  worker_pid="$(cat "$worker_dir/worker.pid")"
  if ! kill -0 "$worker_pid" 2>/dev/null; then
    report_sanitized_diagnostics
    if [ -f "$worker_dir/worker.exit" ]; then
      printf 'Worker saiu com código %s.\n' "$(cat "$worker_dir/worker.exit")"
    else
      echo 'Processo do worker terminou sem registrar código de saída.'
    fi
    echo 'Worker sintético encerrou antes de ficar pronto.'
    exit 1
  fi

  sleep 2
done

report_sanitized_diagnostics
if [ -f "$worker_dir/worker.exit" ]; then
  printf 'Worker saiu com código %s.\n' "$(cat "$worker_dir/worker.exit")"
fi
echo 'Worker sintético não ficou pronto no prazo.'
exit 1
