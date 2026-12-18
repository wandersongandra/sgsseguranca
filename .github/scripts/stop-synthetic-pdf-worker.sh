#!/usr/bin/env bash
set -euo pipefail

pid_file="${RUNNER_TEMP:?}/sgs-flow-worker/worker.pid"
if [ ! -f "$pid_file" ]; then
  exit 0
fi

worker_pid="$(cat "$pid_file")"
if kill -0 "$worker_pid" 2>/dev/null; then
  kill -TERM "$worker_pid" 2>/dev/null || true
fi
