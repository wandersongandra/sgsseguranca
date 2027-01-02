#!/usr/bin/env bash
set -euo pipefail

mode="${1:?usage: start-modules-stack.sh browser|stress}"
if [[ "$mode" != browser && "$mode" != stress ]]; then
  echo 'Unsupported disposable stack mode.'
  exit 2
fi

compose=(
  docker compose
  -p "${COMPOSE_PROJECT_NAME:?COMPOSE_PROJECT_NAME is required}"
  --env-file "${SGS_CI_ENV_FILE:?SGS_CI_ENV_FILE is required}"
  -f infra/load-test/compose.yml
  -f infra/load-test/compose.ci.yml
  -f infra/load-test/compose.modules.ci.yml
)

startup_ready=false
api_edge_http_status=000
api_edge_curl_exit=0
s3mock_http_status=000
s3mock_curl_exit=0
diagnose_startup_failure() {
  local exit_code=$?
  trap - EXIT
  if [[ "$startup_ready" != true && "$exit_code" -ne 0 ]]; then
    set +e
    printf 'Disposable stack startup diagnostics (service/process state only):\n'
    "${compose[@]}" ps -a --format '{{.Service}} state={{.State}}' 2>/dev/null || true
    printf 'API edge readiness probe: http_status=%s curl_exit=%s\n' \
      "$api_edge_http_status" "$api_edge_curl_exit"
    printf 'S3Mock readiness probe: http_status=%s curl_exit=%s\n' \
      "$s3mock_http_status" "$s3mock_curl_exit"

    for service in api-loadtest mailpit-loadtest migrations-loadtest postgres-loadtest proxy-loadtest s3mock-loadtest; do
      local container_id
      container_id="$("${compose[@]}" ps -a -q "$service" 2>/dev/null | head -n 1)"
      if [[ "$container_id" =~ ^[0-9a-f]{12,64}$ ]]; then
        docker inspect --format "$service state={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}" \
          "$container_id" 2>/dev/null || true
        if [[ "$service" == api-loadtest ]]; then
          docker inspect --format 'api-loadtest health={{if .State.Health}}{{.State.Health.Status}}{{else}}not-configured{{end}}' \
            "$container_id" 2>/dev/null || true
        fi
        if [[ "$service" == s3mock-loadtest ]]; then
          docker inspect --format 's3mock-loadtest health={{if .State.Health}}{{.State.Health.Status}}{{else}}not-configured{{end}} published_ports={{json .NetworkSettings.Ports}}' \
            "$container_id" 2>/dev/null || true
        fi
        if [[ "$service" == migrations-loadtest ]]; then
          printf 'Sanitized migrations error excerpts (sensitive values redacted):\n'
          docker logs --tail=120 "$container_id" 2>&1 |
            node "$GITHUB_WORKSPACE/infra/load-test/scripts/sanitize-startup-diagnostics.mjs" || true
        fi
        if [[ "$service" == migrations-loadtest ]]; then
          printf 'Last applied migrations (class names only):\n'
          docker logs --tail=400 "$container_id" 2>&1 |
            node "$GITHUB_WORKSPACE/infra/load-test/scripts/sanitize-startup-diagnostics.mjs" --deadlock || true
        fi
        if [[ "$service" == postgres-loadtest ]]; then
          printf 'Sanitized PostgreSQL lock context (deadlock cycles, numbers masked):\n'
          docker logs --tail=400 "$container_id" 2>&1 |
            node "$GITHUB_WORKSPACE/infra/load-test/scripts/sanitize-startup-diagnostics.mjs" --deadlock || true
        fi
        if [[ "$service" == mailpit-loadtest ]]; then
          printf 'Sanitized Mailpit startup error excerpts (sensitive values redacted):\n'
          docker logs --tail=120 "$container_id" 2>/dev/null |
            node "$GITHUB_WORKSPACE/infra/load-test/scripts/sanitize-startup-diagnostics.mjs" || true
        fi
      fi
    done

    local edge_container_id="${COMPOSE_PROJECT_NAME:?COMPOSE_PROJECT_NAME is required}-edge"
    if docker container inspect "$edge_container_id" >/dev/null 2>&1; then
      docker inspect --format 'module-edge state={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}' \
        "$edge_container_id" 2>/dev/null || true
      docker inspect --format 'module-edge private IPv4={{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' \
        "$edge_container_id" 2>/dev/null || true
      printf 'Sanitized module-edge startup error excerpts (sensitive values redacted):\n'
      docker logs --tail=120 "$edge_container_id" 2>/dev/null |
        node "$GITHUB_WORKSPACE/infra/load-test/scripts/sanitize-startup-diagnostics.mjs" || true
    fi
    if [[ -s "$RUNNER_TEMP/sgs-modules-edge-forwarder.pid" ]]; then
      local forwarder_pid
      forwarder_pid="$(cat "$RUNNER_TEMP/sgs-modules-edge-forwarder.pid")"
      if [[ "$forwarder_pid" =~ ^[0-9]+$ ]] && kill -0 "$forwarder_pid" 2>/dev/null; then
        printf 'module-edge loopback forwarder state=running\n'
      else
        printf 'module-edge loopback forwarder state=exited\n'
      fi
    fi
    if [[ -s "$RUNNER_TEMP/sgs-modules-edge-forwarder.log" ]]; then
      printf 'Sanitized loopback forwarder error excerpt (sensitive values redacted):\n'
      tail -n 40 "$RUNNER_TEMP/sgs-modules-edge-forwarder.log" |
        node "$GITHUB_WORKSPACE/infra/load-test/scripts/sanitize-startup-diagnostics.mjs" || true
    fi

    printf 'Sanitized API startup error excerpts (sensitive values redacted):\n'
    "${compose[@]}" logs --no-color --tail=120 api-loadtest 2>/dev/null |
      node "$GITHUB_WORKSPACE/infra/load-test/scripts/sanitize-startup-diagnostics.mjs" || true
  fi
  exit "$exit_code"
}
trap diagnose_startup_failure EXIT

"${compose[@]}" config --quiet
proxy_key="$(sed -n 's/^LOADTEST_PROXY_KEY=//p' "$SGS_CI_ENV_FILE")"
docker run --rm -e "LOADTEST_PROXY_KEY=$proxy_key" -e SGS_FRONTEND_GATEWAY=127.0.0.1 \
  -v "$GITHUB_WORKSPACE/infra/load-test/proxy/Caddyfile.modules.ci:/etc/caddy/Caddyfile:ro" \
  caddy:2.10.2-alpine@sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d \
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile

build_targets=(api-loadtest)
services=(api-loadtest proxy-loadtest s3mock-loadtest mailpit-loadtest)
if [[ "$mode" == browser ]]; then
  build_targets+=(worker-loadtest)
  services+=(worker-loadtest)
fi
"${compose[@]}" build "${build_targets[@]}"

# Uma queda do registro de imagens não é defeito do código: tenta de novo.
pull_images() {
  "${compose[@]}" pull --quiet --include-deps --ignore-buildable "${services[@]}"
}
pull_images || { sleep 15 && pull_images; } || { sleep 45 && pull_images; }
"${compose[@]}" up -d "${services[@]}"

edge_network="${COMPOSE_PROJECT_NAME:?COMPOSE_PROJECT_NAME is required}-edge"
frontend_gateway="$(docker network inspect "$edge_network" --format '{{(index .IPAM.Config 0).Gateway}}')"
edge_id="$(docker run -d --name "${COMPOSE_PROJECT_NAME:?COMPOSE_PROJECT_NAME is required}-edge" \
  --network "$edge_network" \
  -e "LOADTEST_PROXY_KEY=$proxy_key" -e "SGS_FRONTEND_GATEWAY=$frontend_gateway" \
  -v "$GITHUB_WORKSPACE/infra/load-test/proxy/Caddyfile.modules.ci:/etc/caddy/Caddyfile:ro" \
  caddy:2.10.2-alpine@sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d)"
printf '%s\n' "$edge_id" > "$RUNNER_TEMP/sgs-modules-edge-id"
edge_ip="$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$edge_id")"
s3mock_id="$("${compose[@]}" ps -q s3mock-loadtest)"
if [[ ! "$s3mock_id" =~ ^[0-9a-f]{12,64}$ ]]; then
  echo 'Disposable S3Mock container ID was unavailable.'
  exit 1
fi
printf 'SGS_MODULE_S3MOCK_CONTAINER_ID=%s\n' "$s3mock_id" >> "$GITHUB_ENV"
s3mock_ip="$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$s3mock_id")"
SGS_MODULE_EDGE_IP="$edge_ip" SGS_MODULE_S3MOCK_IP="$s3mock_ip" \
  node "$GITHUB_WORKSPACE/infra/load-test/scripts/forward-modules-edge.mjs" \
  > "$RUNNER_TEMP/sgs-modules-edge-forwarder.log" 2>&1 &
printf '%s\n' "$!" > "$RUNNER_TEMP/sgs-modules-edge-forwarder.pid"

for attempt in $(seq 1 120); do
  if api_edge_http_status="$(curl --noproxy '*' --insecure --silent --output /dev/null --max-time 5 \
    --write-out '%{http_code}' \
    --resolve 'localhost:8089:127.0.0.1' \
    https://localhost:8089/health/ready)"; then
    api_edge_curl_exit=0
  else
    api_edge_curl_exit=$?
  fi
  if [[ "$api_edge_http_status" == 200 ]]; then
    break
  fi
  if [[ "$attempt" -eq 120 ]]; then
    printf 'Disposable API edge did not become ready (http_status=%s curl_exit=%s).\n' \
      "$api_edge_http_status" "$api_edge_curl_exit"
    exit 1
  fi
  sleep 2
done

for attempt in $(seq 1 60); do
  if s3mock_http_status="$(curl --noproxy '*' --fail --silent --output /dev/null \
    --max-time 5 --write-out '%{http_code}' \
    http://127.0.0.1:9000/favicon.ico)"; then
    s3mock_curl_exit=0
  else
    s3mock_curl_exit=$?
  fi
  if [[ "$s3mock_http_status" == 200 ]]; then
    break
  fi
  if [[ "$attempt" -eq 60 ]]; then
    printf 'Disposable S3Mock did not become ready (http_status=%s curl_exit=%s).\n' \
      "$s3mock_http_status" "$s3mock_curl_exit"
    exit 1
  fi
  sleep 2
done

docker cp "$edge_id:/data/caddy/pki/authorities/local/root.crt" \
  "$RUNNER_TEMP/sgs-modules-caddy-root.crt"
test -s "$RUNNER_TEMP/sgs-modules-caddy-root.crt"
printf 'NODE_EXTRA_CA_CERTS=%s/sgs-modules-caddy-root.crt\n' "$RUNNER_TEMP" >> "$GITHUB_ENV"

api_container_id="$("${compose[@]}" ps -q api-loadtest)"
if [[ ! "$api_container_id" =~ ^[0-9a-f]{12,64}$ ]]; then
  echo 'Disposable API container ID was unavailable.'
  exit 1
fi
printf 'SGS_MODULE_API_CONTAINER_ID=%s\n' "$api_container_id" >> "$GITHUB_ENV"
printf 'Disposable %s stack is ready.\n' "$mode"
startup_ready=true
trap - EXIT
