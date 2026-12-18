#!/usr/bin/env bash
set -euo pipefail

worker_dir="${RUNNER_TEMP:?}/sgs-flow-worker"
mkdir -p "$worker_dir"

report_sanitized_diagnostics() {
  local diagnostics
  diagnostics="$(
    grep -Eo '"(event|errorName)"[[:space:]]*:[[:space:]]*"[^"]+"|"code"[[:space:]]*:[[:space:]]*"[A-Z0-9_]+"|EnvironmentContractError: [A-Z0-9_]+: [A-Z_]+|(errorName|error_name)["[:space:]=:]+[A-Za-z0-9_]+' "$worker_dir/worker.log" |
      sort -u || true
  )"
  if [ -n "$diagnostics" ]; then
    printf 'Diagnóstico sanitizado do worker:\n%s\n' "$diagnostics"
  fi

  if grep -Eqi 'UnknownDependenciesException|Nest.*cannot resolve dependencies' "$worker_dir/worker.log"; then
    echo 'Categoria do erro: dependência Nest não resolvida.'
  elif grep -Eqi 'ENVIRONMENT_CONTRACT_INVALID|EnvironmentContractError' "$worker_dir/worker.log"; then
    echo 'Categoria do erro: contrato de ambiente.'
  elif grep -Eqi 'ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET' "$worker_dir/worker.log"; then
    echo 'Categoria do erro: conexão de dependência.'
  elif grep -Eqi '28P01|password authentication failed|permission denied for schema' "$worker_dir/worker.log"; then
    echo 'Categoria do erro: autenticação ou autorização do PostgreSQL.'
  elif grep -Eqi 'MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND' "$worker_dir/worker.log"; then
    echo 'Categoria do erro: módulo ausente.'
  elif grep -Eqi 'EADDRINUSE|address already in use' "$worker_dir/worker.log"; then
    echo 'Categoria do erro: porta de saúde ocupada.'
  elif grep -Eqi 'SIGKILL|out of memory|oom' "$worker_dir/worker.log"; then
    echo 'Categoria do erro: encerramento por limite de memória.'
  else
    echo 'Categoria do erro: não classificada; nenhum valor de log foi exibido.'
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
