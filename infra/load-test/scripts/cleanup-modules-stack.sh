#!/usr/bin/env bash
set +e

if [[ -z "${RUNNER_TEMP:-}" ]]; then exit 0; fi
cleanup_status=0

if [[ -s "${RUNNER_TEMP:-}/sgs-modules-frontend.pid" ]]; then
  frontend_pid="$(cat "$RUNNER_TEMP/sgs-modules-frontend.pid")"
  if [[ "$frontend_pid" =~ ^[0-9]+$ ]]; then kill -TERM "$frontend_pid" 2>/dev/null; fi
fi
if [[ -s "${RUNNER_TEMP:-}/sgs-modules-edge-forwarder.pid" ]]; then
  forwarder_pid="$(cat "$RUNNER_TEMP/sgs-modules-edge-forwarder.pid")"
  if [[ "$forwarder_pid" =~ ^[0-9]+$ ]]; then kill -TERM "$forwarder_pid" 2>/dev/null; fi
fi
if [[ -s "${RUNNER_TEMP:-}/sgs-modules-edge-id" ]]; then
  edge_id="$(cat "$RUNNER_TEMP/sgs-modules-edge-id")"
  if [[ "$edge_id" =~ ^[0-9a-f]{12,64}$ ]] && \
    docker container inspect "$edge_id" >/dev/null 2>&1; then
    if ! docker rm -f "$edge_id" >/dev/null 2>&1; then
      echo 'Disposable edge container cleanup failed.' >&2
      cleanup_status=1
    fi
  fi
fi

if [[ -n "${SGS_CI_ENV_FILE:-}" && -f "$SGS_CI_ENV_FILE" ]]; then
  if ! docker compose -p "${COMPOSE_PROJECT_NAME:?COMPOSE_PROJECT_NAME is required}" \
    --env-file "$SGS_CI_ENV_FILE" -f infra/load-test/compose.yml \
    -f infra/load-test/compose.ci.yml -f infra/load-test/compose.modules.ci.yml \
    down --volumes --remove-orphans >/dev/null 2>&1; then
    echo 'Disposable stack cleanup failed.' >&2
    cleanup_status=1
  fi
fi

for path in \
  "${RUNNER_TEMP:-}/sgs-modules.env" \
  "${RUNNER_TEMP:-}/sgs-module-admin.json" \
  "${RUNNER_TEMP:-}/sgs-module-tst.json" \
  "${RUNNER_TEMP:-}/sgs-module-worker.json" \
  "${RUNNER_TEMP:-}/sgs-module-mfa-seed" \
  "${RUNNER_TEMP:-}/sgs-modules-caddy-root.crt" \
  "${RUNNER_TEMP:-}/sgs-modules-edge-id" \
  "${RUNNER_TEMP:-}/sgs-modules-edge-forwarder.pid" \
  "${RUNNER_TEMP:-}/sgs-modules-edge-forwarder.log" \
  "${RUNNER_TEMP:-}/sgs-modules-frontend.pid" \
  "${RUNNER_TEMP:-}/sgs-modules-frontend.log"; do
  if [[ -f "$path" ]] && ! rm -f -- "$path"; then
    echo 'Disposable runner file cleanup failed.' >&2
    cleanup_status=1
  fi
done

exit "$cleanup_status"
