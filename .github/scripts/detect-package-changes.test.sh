#!/usr/bin/env bash
set -euo pipefail

repo_root="$PWD"
tmp_dir="$(mktemp -d "$repo_root/.detect-package-changes-test.XXXXXX")"
trap 'rm -rf "$tmp_dir"' EXIT

git -C "$tmp_dir" init -q
git -C "$tmp_dir" config user.name "Path detector test"
git -C "$tmp_dir" config user.email "path-detector@example.invalid"

printf '22\n' > "$tmp_dir/.nvmrc"
git -C "$tmp_dir" add .nvmrc
git -C "$tmp_dir" commit -qm baseline
base_sha="$(git -C "$tmp_dir" rev-parse HEAD)"

printf '24\n' > "$tmp_dir/.nvmrc"
git -C "$tmp_dir" commit -qam update-node
head_sha="$(git -C "$tmp_dir" rev-parse HEAD)"
output_file="$tmp_dir/github-output"

(
  cd "$tmp_dir"
  GITHUB_EVENT_NAME=pull_request \
  BASE_SHA="$base_sha" \
  HEAD_SHA="$head_sha" \
  GITHUB_OUTPUT="$output_file" \
  RUNNER_TEMP="$tmp_dir" \
  GITHUB_RUN_ID=detector-test \
  GITHUB_JOB=path-test \
    bash "$repo_root/.github/scripts/detect-package-changes.sh"
)

grep -qx 'backend=true' "$output_file"
grep -qx 'frontend=true' "$output_file"
printf 'PASS .nvmrc schedules backend and frontend checks\n'
