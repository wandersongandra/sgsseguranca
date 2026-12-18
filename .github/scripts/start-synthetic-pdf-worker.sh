#!/usr/bin/env bash
set -euo pipefail

worker_dir="${RUNNER_TEMP:?}/sgs-flow-worker"
mkdir -p "$worker_dir"

report_sanitized_diagnostics() {
  local diagnostics
  local environment_variables
  diagnostics="$(
    grep -Eo '"(event|errorName|category)"[[:space:]]*:[[:space:]]*"[A-Za-z0-9_]+"|"environmentVariables"[[:space:]]*:[[:space:]]*\[[A-Z0-9_",[:space:]]*\]|"code"[[:space:]]*:[[:space:]]*"[A-Z0-9_]+"|EnvironmentContractError: [A-Z0-9_]+: [A-Z_]+|(errorName|error_name)["[:space:]=:]+[A-Za-z0-9_]+' "$worker_dir/worker.log" |
      sort -u || true
  )"
  if [ -n "$diagnostics" ]; then
    printf 'Diagnóstico sanitizado do worker:\n%s\n' "$diagnostics"
  fi

  for category in environment_contract nest_dependency_resolution module_load database_auth_or_permission database_connection redis_or_queue pdf_renderer dependency_connection nest_module_initialization; do
    if grep -Eq "\"category\"[[:space:]]*:[[:space:]]*\"$category\"" "$worker_dir/worker.log"; then
      printf 'Categoria do erro: %s.\n' "$category"
      environment_variables="$(
        grep -Eo '"environmentVariables"[[:space:]]*:[[:space:]]*\[[A-Z0-9_",[:space:]]*\]' "$worker_dir/worker.log" |
          sed -E 's/^"environmentVariables"[[:space:]]*:[[:space:]]*\[//; s/\][[:space:]]*$//' |
          tr -cd 'A-Z0-9_,' |
          sort -u || true
      )"
      if [ -n "$environment_variables" ]; then
        printf 'Variáveis envolvidas: %s\n' "$environment_variables"
      fi
      return
    fi
  done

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
