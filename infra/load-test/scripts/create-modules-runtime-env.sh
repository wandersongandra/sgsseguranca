#!/usr/bin/env bash
set -euo pipefail

env_file="${RUNNER_TEMP:?RUNNER_TEMP is required}/sgs-modules.env"
umask 077

bootstrap_password="$(openssl rand -hex 32)"
{
  printf 'APP_ENV=loadtest\n'
  printf 'LOADTEST_PROXY_KEY=%s\n' "$(openssl rand -hex 32)"
  printf 'LOADTEST_BIND_PORT=8090\n'
  printf 'POSTGRES_MIGRATOR_USER=sgs_migrator\n'
  printf 'LOADTEST_POSTGRES_BOOTSTRAP_PASSWORD=%s\n' "$bootstrap_password"
  printf 'POSTGRES_MIGRATOR_PASSWORD=%s\n' "$bootstrap_password"
  printf 'POSTGRES_APP_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  printf 'REDIS_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 32)"
  printf 'JWT_REFRESH_SECRET=%s\n' "$(openssl rand -hex 32)"
  printf 'SIGNATURE_TIMESTAMP_SECRET=%s\n' "$(openssl rand -hex 32)"
  printf 'VALIDATION_TOKEN_SECRET=%s\n' "$(openssl rand -hex 32)"
  printf 'DOCUMENT_DOWNLOAD_TOKEN_SECRET=%s\n' "$(openssl rand -hex 32)"
  printf 'FIELD_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)"
  printf 'FIELD_ENCRYPTION_HASH_KEY=%s\n' "$(openssl rand -hex 32)"
  printf 'MFA_TOTP_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)"
  printf 'CSRF_TOKEN_SECRET=%s\n' "$(openssl rand -hex 32)"
  printf 'AWS_ACCESS_KEY_ID=sgsci%s\n' "$(openssl rand -hex 6)"
  printf 'AWS_SECRET_ACCESS_KEY=%s\n' "$(openssl rand -hex 32)"
  printf 'LOADTEST_ADMIN_CPF=52998224725\n'
  printf 'LOADTEST_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  printf 'LOADTEST_COMPANY_TWO_ADMIN_CPF=11144477735\n'
  printf 'LOADTEST_COMPANY_TWO_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  printf 'LOADTEST_COLLABORATOR_CPF=12345678909\n'
  printf 'LOADTEST_COLLABORATOR_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  printf 'LOADTEST_TST_A_CPF=98765432100\n'
  printf 'LOADTEST_TST_A_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  printf 'LOADTEST_WORKER_A_CPF=11122233396\n'
  printf 'LOADTEST_WORKER_A_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  printf 'LOADTEST_TST_B_CPF=44455566619\n'
  printf 'LOADTEST_TST_B_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  printf 'LOADTEST_WORKER_B_CPF=22233344405\n'
  printf 'LOADTEST_WORKER_B_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  printf 'LOADTEST_COMPANY_ID=00000000-0000-4000-8000-000000000001\n'
  printf 'LOADTEST_SITE_ID=00000000-0000-4000-8000-000000000002\n'
  printf 'LOADTEST_USER_ID=00000000-0000-4000-8000-000000000003\n'
  printf 'LOADTEST_COMPANY_TWO_ID=00000000-0000-4000-8000-000000000004\n'
  printf 'LOADTEST_SITE_TWO_ID=00000000-0000-4000-8000-000000000005\n'
  printf 'LOADTEST_SITE_OUT_OF_SCOPE_ID=00000000-0000-4000-8000-000000000012\n'
  printf 'LOADTEST_COMPANY_TWO_ADMIN_ID=00000000-0000-4000-8000-000000000006\n'
  printf 'LOADTEST_COLLABORATOR_ID=00000000-0000-4000-8000-000000000007\n'
  printf 'LOADTEST_TST_A_ID=00000000-0000-4000-8000-000000000008\n'
  printf 'LOADTEST_WORKER_A_ID=00000000-0000-4000-8000-000000000009\n'
  printf 'LOADTEST_TST_B_ID=00000000-0000-4000-8000-000000000010\n'
  printf 'LOADTEST_WORKER_B_ID=00000000-0000-4000-8000-000000000011\n'
  printf 'LOADTEST_MAIL_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  printf 'LOADTEST_FRONTEND_URL=https://localhost:8088\n'
} > "$env_file"

while IFS='=' read -r name value; do
  case "$name" in
    *_PASSWORD|*_SECRET|*_KEY|*_TOKEN|*_PASS|AWS_ACCESS_KEY_ID)
      printf '::add-mask::%s\n' "$value"
      ;;
  esac
done < "$env_file"

{
  printf 'SGS_CI_ENV_FILE=%s\n' "$env_file"
  printf 'SGS_MODULE_ADMIN_STATE_FILE=%s/sgs-module-admin.json\n' "$RUNNER_TEMP"
  printf 'SGS_MODULE_TST_STATE_FILE=%s/sgs-module-tst.json\n' "$RUNNER_TEMP"
  printf 'SGS_MODULE_WORKER_STATE_FILE=%s/sgs-module-worker.json\n' "$RUNNER_TEMP"
  printf 'SGS_FUNCTIONAL_MFA_SECRET_FILE=%s/sgs-module-mfa-seed\n' "$RUNNER_TEMP"
  printf 'MODULE_REPORT_DIR=%s/module-report\n' "$RUNNER_TEMP"
  printf 'MODULE_ARTIFACTS_DIR=%s/module-artifacts\n' "$RUNNER_TEMP"
  printf 'LOADTEST_COMPANY_ID=00000000-0000-4000-8000-000000000001\n'
  printf 'LOADTEST_SITE_ID=00000000-0000-4000-8000-000000000002\n'
  printf 'LOADTEST_SITE_OUT_OF_SCOPE_ID=00000000-0000-4000-8000-000000000012\n'
  printf 'LOADTEST_WORKER_A_ID=00000000-0000-4000-8000-000000000009\n'
  printf 'LOADTEST_COMPANY_TWO_ADMIN_ID=00000000-0000-4000-8000-000000000006\n'
} >> "$GITHUB_ENV"

for pair in \
  "SGS_FUNCTIONAL_ADMIN_CPF:LOADTEST_ADMIN_CPF" \
  "SGS_FUNCTIONAL_ADMIN_PASSWORD:LOADTEST_ADMIN_PASSWORD" \
  "SGS_MODULE_TST_CPF:LOADTEST_TST_A_CPF" \
  "SGS_MODULE_TST_PASSWORD:LOADTEST_TST_A_PASSWORD" \
  "SGS_MODULE_WORKER_CPF:LOADTEST_WORKER_A_CPF" \
  "SGS_MODULE_WORKER_PASSWORD:LOADTEST_WORKER_A_PASSWORD"; do
  target="${pair%%:*}"
  source_name="${pair##*:}"
  value="$(sed -n "s/^$source_name=//p" "$env_file")"
  printf '::add-mask::%s\n' "$value"
  printf '%s=%s\n' "$target" "$value" >> "$GITHUB_ENV"
done

mkdir -p "$RUNNER_TEMP/module-report" "$RUNNER_TEMP/module-artifacts"
printf 'Synthetic runner profile ready; values remain masked.\n'
