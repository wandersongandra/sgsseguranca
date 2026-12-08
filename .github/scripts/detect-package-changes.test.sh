#!/usr/bin/env bash
set -euo pipefail

repo_root="$PWD"
tmp_dir="$(mktemp -d "$repo_root/.detect-package-changes-test.XXXXXX")"
trap 'rm -rf "$tmp_dir"' EXIT

run_case() {
  local case_name="$1"
  local changed_path="$2"
  local expected_backend="$3"
  local expected_frontend="$4"
  local fixture="$tmp_dir/$case_name"
  local base_sha
  local head_sha
  local output_file="$tmp_dir/$case_name-output"

  mkdir -p "$fixture"
  git -C "$fixture" init -q
  git -C "$fixture" config user.name "Path detector test"
  git -C "$fixture" config user.email "path-detector@example.invalid"
  printf 'baseline\n' > "$fixture/baseline.txt"
  git -C "$fixture" add baseline.txt
  git -C "$fixture" commit -qm baseline
  base_sha="$(git -C "$fixture" rev-parse HEAD)"

  mkdir -p "$(dirname "$fixture/$changed_path")"
  printf 'changed\n' > "$fixture/$changed_path"
  git -C "$fixture" add -- "$changed_path"
  git -C "$fixture" commit -qm "$case_name"
  head_sha="$(git -C "$fixture" rev-parse HEAD)"

  (
    cd "$fixture"
    GITHUB_EVENT_NAME=pull_request \
    BASE_SHA="$base_sha" \
    HEAD_SHA="$head_sha" \
    GITHUB_OUTPUT="$output_file" \
    RUNNER_TEMP="$tmp_dir" \
    GITHUB_RUN_ID="$case_name" \
    GITHUB_JOB=path-test \
      bash "$repo_root/.github/scripts/detect-package-changes.sh"
  )

  grep -qx "backend=$expected_backend" "$output_file"
  grep -qx "frontend=$expected_frontend" "$output_file"
  printf 'PASS %s path classification\n' "$case_name"
}

run_missing_sha_case() {
  local fixture="$tmp_dir/missing-sha"
  local output_file="$tmp_dir/missing-sha-output"

  mkdir -p "$fixture"
  git -C "$fixture" init -q
  (
    cd "$fixture"
    GITHUB_EVENT_NAME=pull_request \
    BASE_SHA=invalid \
    HEAD_SHA=invalid \
    GITHUB_OUTPUT="$output_file" \
    RUNNER_TEMP="$tmp_dir" \
    GITHUB_RUN_ID=missing-sha \
    GITHUB_JOB=path-test \
      bash "$repo_root/.github/scripts/detect-package-changes.sh"
  )

  grep -qx 'backend=true' "$output_file"
  grep -qx 'frontend=true' "$output_file"
  printf 'PASS missing SHA falls back to both packages\n'
}

run_case node-runtime .nvmrc true true
run_case backend backend/src/example.ts true false
run_case frontend frontend/app/page.tsx false true
run_case unknown ops/frontend/scripts/runner.cjs true true
run_case documentation docs/guide.md false false
run_missing_sha_case
