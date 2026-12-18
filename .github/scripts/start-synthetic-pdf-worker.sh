#!/usr/bin/env bash
set -euo pipefail

worker_dir="${RUNNER_TEMP:?}/sgs-flow-worker"
mkdir -p "$worker_dir"

npm run start:worker > "$worker_dir/worker.log" 2>&1 &
echo "$!" > "$worker_dir/worker.pid"

for attempt in $(seq 1 60); do
  if curl --silent --fail http://127.0.0.1:18081/health/ready >/dev/null; then
    echo 'Worker sintético pronto.'
    exit 0
  fi

  worker_pid="$(cat "$worker_dir/worker.pid")"
  if ! kill -0 "$worker_pid" 2>/dev/null; then
    echo 'Worker sintético encerrou antes de ficar pronto.'
    exit 1
  fi

  sleep 2
done

echo 'Worker sintético não ficou pronto no prazo.'
exit 1
