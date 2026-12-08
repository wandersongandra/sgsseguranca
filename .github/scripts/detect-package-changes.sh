#!/usr/bin/env bash
set -euo pipefail

write_outputs() {
  printf 'backend=%s\nfrontend=%s\n' "$1" "$2" >> "$GITHUB_OUTPUT"
}

run_all() {
  echo '::warning::Changed-path detection unavailable; scheduling backend and frontend jobs.'
  write_outputs true true
}

if [[ "${GITHUB_EVENT_NAME:-}" != 'pull_request' ]]; then
  write_outputs true true
  exit 0
fi

base_sha="${BASE_SHA:-}"
head_sha="${HEAD_SHA:-}"
if [[ ! "$base_sha" =~ ^[0-9a-f]{40}$ || ! "$head_sha" =~ ^[0-9a-f]{40}$ ]] || \
  ! git cat-file -e "${base_sha}^{commit}" 2>/dev/null || \
  ! git cat-file -e "${head_sha}^{commit}" 2>/dev/null; then
  run_all
  exit 0
fi

diff_file="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/sgs-changed-paths-${GITHUB_RUN_ID:-local}-${GITHUB_JOB:-detect}.nul"
if ! git diff --no-renames --name-only -z "$base_sha" "$head_sha" > "$diff_file"; then
  run_all
  exit 0
fi

backend=false
frontend=false
while IFS= read -r -d '' path; do
  case "$path" in
    .nvmrc)
      backend=true
      frontend=true
      ;;
    .github/*)
      backend=true
      frontend=true
      ;;
    backend/*|infra/*)
      backend=true
      ;;
    frontend/*)
      frontend=true
      ;;
    docs/*|README.md|CHANGELOG.md|CONTRIBUTING.md|CODE_OF_CONDUCT.md|LICENSE)
      ;;
    *)
      backend=true
      frontend=true
      ;;
  esac
done < "$diff_file"

write_outputs "$backend" "$frontend"
