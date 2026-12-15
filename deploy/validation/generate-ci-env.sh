#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

runner_temp=${RUNNER_TEMP:?RUNNER_TEMP must be provided by GitHub Actions}
out_dir=${1:?temporary output directory is required}
case "$out_dir" in
  "$runner_temp"/*) ;;
  *) echo '[deploy-ci] refusing a path outside RUNNER_TEMP' >&2; exit 2 ;;
esac
if [[ "$out_dir" == "$runner_temp" ]]; then
  echo '[deploy-ci] refusing to use RUNNER_TEMP itself' >&2
  exit 2
fi

mkdir -p -- "$out_dir"
chmod 0700 "$out_dir"
compose_env="$out_dir/compose.env"
cp deploy/.env.staging.example "$compose_env"
chmod 0600 "$compose_env"

put() {
  local key="$1" value="$2" file="$3" line found=0
  local tmp="${file}.tmp"
  : > "$tmp"
  while IFS= read -r line || [[ -n "$line" ]]; do
    case "$line" in
      "$key="*)
        if (( found == 0 )); then
          printf '%s=%s\n' "$key" "$value" >> "$tmp"
          found=1
        fi
        ;;
      *) printf '%s\n' "$line" >> "$tmp" ;;
    esac
  done < "$file"
  if (( found == 0 )); then
    printf '%s=%s\n' "$key" "$value" >> "$tmp"
  fi
  chmod 0600 "$tmp"
  mv -- "$tmp" "$file"
}

declare -A used_secrets=()
new_secret() {
  local name="$1" bytes="$2" value
  while :; do
    value="$(openssl rand -hex "$bytes")"
    if [[ -z "${used_secrets[$value]:-}" ]]; then
      used_secrets[$value]=1
      printf -v "$name" '%s' "$value"
      if [[ "${GITHUB_ACTIONS:-}" == "true" ]]; then
        printf '::add-mask::%s\n' "$value"
      fi
      return
    fi
  done
}

new_secret postgres_bootstrap_password 32
new_secret migrator_password 32
new_secret app_database_password 32
new_secret admin_database_password 32
new_secret redis_password 32
new_secret backup_secret 32
new_secret backup_cipher 32
new_secret proxy_auth_secret 32
new_secret jwt_secret 32
new_secret refresh_secret 32
new_secret mfa_jwt_secret 32
new_secret csrf_secret 32
new_secret signature_secret 32
new_secret validation_secret 32
new_secret download_secret 32
new_secret field_key 32
new_secret field_hash_key 32
new_secret mfa_totp_key 32
new_secret file_secret 32
new_secret admin_password 24
new_secret company_two_admin_password 24
new_secret collaborator_password 24
new_secret security_audit_hmac_key 32
new_secret bull_board_password 32
new_secret tenant_backup_key 32

files_access_key='sgs-ci-files'
backup_access_key='sgs-ci-backups'
new_secret bootstrap_files_access_key 32
new_secret bootstrap_files_secret 32
new_secret bootstrap_backup_access_key 32
new_secret bootstrap_backup_secret 32
company_id='00000000-0000-4000-8000-000000000001'
site_id='00000000-0000-4000-8000-000000000002'
user_id='00000000-0000-4000-8000-000000000003'
admin_cpf='52998224725'
# O seed sintetico tambem cria o administrador da empresa 2 e um colaborador
# (CPFs validos e distintos, os mesmos do stack de load-test).
company_two_admin_cpf='11144477735'
collaborator_cpf='12345678909'
database_url="postgresql://sgs_migrator:${migrator_password}@postgres:5432/sgs_loadtest"
seaweedfs_s3_config="$out_dir/seaweedfs-s3.json"
SEAWEEDFS_S3_CONFIG_FILE="$seaweedfs_s3_config" \
SEAWEEDFS_BOOTSTRAP_FILES_ACCESS_KEY="$bootstrap_files_access_key" \
SEAWEEDFS_BOOTSTRAP_FILES_SECRET_KEY="$bootstrap_files_secret" \
SEAWEEDFS_BOOTSTRAP_BACKUP_ACCESS_KEY="$bootstrap_backup_access_key" \
SEAWEEDFS_BOOTSTRAP_BACKUP_SECRET_KEY="$bootstrap_backup_secret" \
SEAWEEDFS_FILES_ACCESS_KEY="$files_access_key" \
SEAWEEDFS_FILES_SECRET_KEY="$file_secret" \
SEAWEEDFS_BACKUP_ACCESS_KEY="$backup_access_key" \
SEAWEEDFS_BACKUP_SECRET_KEY="$backup_secret" \
node -e '
const { writeFileSync } = require("node:fs");
const env = process.env;
const config = {
  identities: [
    {
      name: "sgs-ci-bootstrap-files",
      credentials: [{ accessKey: env.SEAWEEDFS_BOOTSTRAP_FILES_ACCESS_KEY, secretKey: env.SEAWEEDFS_BOOTSTRAP_FILES_SECRET_KEY }],
      actions: ["Admin:sgs-files-ci"],
    },
    {
      name: "sgs-ci-bootstrap-backup",
      credentials: [{ accessKey: env.SEAWEEDFS_BOOTSTRAP_BACKUP_ACCESS_KEY, secretKey: env.SEAWEEDFS_BOOTSTRAP_BACKUP_SECRET_KEY }],
      actions: ["Admin:sgs-backups-ci"],
    },
    {
      name: "sgs-ci-files",
      credentials: [{ accessKey: env.SEAWEEDFS_FILES_ACCESS_KEY, secretKey: env.SEAWEEDFS_FILES_SECRET_KEY }],
      actions: ["Read:sgs-files-ci/*", "Write:sgs-files-ci/*", "List:sgs-files-ci", "Tagging:sgs-files-ci/*"],
    },
    {
      name: "sgs-ci-backups",
      credentials: [{ accessKey: env.SEAWEEDFS_BACKUP_ACCESS_KEY, secretKey: env.SEAWEEDFS_BACKUP_SECRET_KEY }],
      actions: ["Read:sgs-backups-ci/*", "Write:sgs-backups-ci/*", "List:sgs-backups-ci", "Tagging:sgs-backups-ci/*"],
    },
  ],
};
writeFileSync(env.SEAWEEDFS_S3_CONFIG_FILE, JSON.stringify(config), { mode: 0o600, flag: "wx" });
'
chmod 0600 "$seaweedfs_s3_config"
if [[ "${GITHUB_ACTIONS:-}" == "true" ]]; then
  printf '::add-mask::%s\n' "$database_url"
fi
token_file="$out_dir/cloudflared-token"
printf 'ci-not-used-in-this-workflow\n' > "$token_file"
chmod 0600 "$token_file"

put COMPOSE_PROJECT_NAME "sgs-deploy-ci-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}" "$compose_env"
put SGS_ENVIRONMENT staging "$compose_env"
put APP_DOMAIN app-ci.example.invalid "$compose_env"
put API_DOMAIN api-ci.example.invalid "$compose_env"
put APP_ORIGIN https://app-ci.example.invalid "$compose_env"
put API_ORIGIN https://api-ci.example.invalid "$compose_env"
put PUBLIC_SCHEME https "$compose_env"
put APP_NETWORK_SUBNET 172.29.100.0/24 "$compose_env"
put API_APP_IP 172.29.100.20 "$compose_env"
put WORKER_APP_IP 172.29.100.40 "$compose_env"
put FRONTEND_APP_IP 172.29.100.30 "$compose_env"
put CADDY_APP_IP 172.29.100.10 "$compose_env"
put TRUSTED_FORWARDED_HOP_CIDRS 172.29.100.10/32 "$compose_env"
put TRUSTED_PROXY_AUTH_SECRET "$proxy_auth_secret" "$compose_env"
put CLOUDFLARE_TUNNEL_TOKEN_FILE "$token_file" "$compose_env"
put API_IMAGE "sgs-api-ci:${GITHUB_SHA:-local}" "$compose_env"
put WORKER_IMAGE "sgs-worker-ci:${GITHUB_SHA:-local}" "$compose_env"
put FRONTEND_IMAGE "sgs-frontend-ci:${GITHUB_SHA:-local}" "$compose_env"
put POSTGRES_IMAGE "sgs-postgres-ci:${GITHUB_SHA:-local}" "$compose_env"
put RELEASE_BUILD_ID "${GITHUB_SHA:-local}" "$compose_env"
put API_ENV_FILE "$out_dir/api.env" "$compose_env"
put WORKER_ENV_FILE "$out_dir/worker.env" "$compose_env"
put POSTGRES_ENV_FILE "$out_dir/postgres.env" "$compose_env"
put MIGRATIONS_ENV_FILE "$out_dir/migrations.env" "$compose_env"
put FRONTEND_ENV_FILE "$out_dir/frontend.env" "$compose_env"
put REDIS_ENV_FILE "$out_dir/redis.env" "$compose_env"
bash deploy/scripts/generate-postgres-tls.sh "$out_dir/postgres-tls" >/dev/null
put POSTGRES_TLS_DIR "$out_dir/postgres-tls" "$compose_env"
put POSTGRES_DB sgs_loadtest "$compose_env"
put POSTGRES_USER sgs_bootstrap "$compose_env"
put POSTGRES_BOOTSTRAP_PASSWORD "$postgres_bootstrap_password" "$compose_env"
put POSTGRES_MIGRATOR_USER sgs_migrator "$compose_env"
put POSTGRES_MIGRATOR_PASSWORD "$migrator_password" "$compose_env"
put DATABASE_USER sgs_app "$compose_env"
put DATABASE_PASSWORD "$app_database_password" "$compose_env"
put DATABASE_ADMIN_USER sgs_admin "$compose_env"
put DATABASE_ADMIN_PASSWORD "$admin_database_password" "$compose_env"
put DATABASE_MIGRATION_URL "$database_url" "$compose_env"
put PGBACKREST_STANZA sgs "$compose_env"
put REDIS_USERNAME sgs_app "$compose_env"
put REDIS_PASSWORD "$redis_password" "$compose_env"
put REDIS_MAXMEMORY 192mb "$compose_env"
put BACKUP_BUCKET sgs-backups-ci "$compose_env"
put BACKUP_ACCESS_KEY_ID "$backup_access_key" "$compose_env"
put BACKUP_SECRET_ACCESS_KEY "$backup_secret" "$compose_env"
put BACKUP_CIPHER_PASSPHRASE "$backup_cipher" "$compose_env"
put BACKUP_S3_ENDPOINT s3mock "$compose_env"
# O pgBackRest só fala com S3 por HTTPS; o S3 de teste serve HTTPS na 9443
# com um certificado autoassinado (BACKUP_S3_VERIFY_TLS=n) e HTTP na 9090.
put BACKUP_S3_PORT 9443 "$compose_env"
put BACKUP_S3_VERIFY_TLS n "$compose_env"
put BACKUP_S3_REGION us-east-1 "$compose_env"
put S3MOCK_BUCKETS sgs-files-ci,sgs-backups-ci "$compose_env"
put SEAWEEDFS_S3_CONFIG_FILE "$seaweedfs_s3_config" "$compose_env"
s3mock_tls_dir="$out_dir/s3mock-tls"
mkdir -p -- "$s3mock_tls_dir"
openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 2 \
  -subj '/CN=s3mock' -addext 'subjectAltName=DNS:s3mock' \
  -keyout "$s3mock_tls_dir/s3.key" -out "$s3mock_tls_dir/s3.crt" 2>/dev/null
put SEAWEEDFS_S3_TLS_DIR "$s3mock_tls_dir" "$compose_env"
put S3_CI_BOOTSTRAP_FILES_ACCESS_KEY "$bootstrap_files_access_key" "$compose_env"
put S3_CI_BOOTSTRAP_FILES_SECRET_KEY "$bootstrap_files_secret" "$compose_env"
put S3_CI_BOOTSTRAP_BACKUP_ACCESS_KEY "$bootstrap_backup_access_key" "$compose_env"
put S3_CI_BOOTSTRAP_BACKUP_SECRET_KEY "$bootstrap_backup_secret" "$compose_env"
put FIELD_ENCRYPTION_KEY "$field_key" "$compose_env"
put FIELD_ENCRYPTION_HASH_KEY "$field_hash_key" "$compose_env"
put LOADTEST_ADMIN_CPF "$admin_cpf" "$compose_env"
put LOADTEST_ADMIN_PASSWORD "$admin_password" "$compose_env"
put LOADTEST_COMPANY_TWO_ADMIN_CPF "$company_two_admin_cpf" "$compose_env"
put LOADTEST_COMPANY_TWO_ADMIN_PASSWORD "$company_two_admin_password" "$compose_env"
put LOADTEST_COLLABORATOR_CPF "$collaborator_cpf" "$compose_env"
put LOADTEST_COLLABORATOR_PASSWORD "$collaborator_password" "$compose_env"
put LOADTEST_COMPANY_ID "$company_id" "$compose_env"
put LOADTEST_SITE_ID "$site_id" "$compose_env"
put LOADTEST_USER_ID "$user_id" "$compose_env"
put API_MEMORY_LIMIT 1536m "$compose_env"
put API_CPUS 1.50 "$compose_env"
put API_NODE_HEAP_MB 1024 "$compose_env"
put API_UV_THREADPOOL_SIZE 4 "$compose_env"
put WORKER_MEMORY_LIMIT 768m "$compose_env"
put WORKER_CPUS 0.75 "$compose_env"
put WORKER_NODE_HEAP_MB 512 "$compose_env"
put WORKER_UV_THREADPOOL_SIZE 4 "$compose_env"
put FRONTEND_MEMORY_LIMIT 768m "$compose_env"
put FRONTEND_CPUS 1.00 "$compose_env"
put CADDY_MEMORY_LIMIT 128m "$compose_env"
put CADDY_CPUS 0.25 "$compose_env"
put POSTGRES_MEMORY_LIMIT 1536m "$compose_env"
put POSTGRES_CPUS 1.25 "$compose_env"
put POSTGRES_MAX_CONNECTIONS 100 "$compose_env"
put POSTGRES_SHARED_BUFFERS 256MB "$compose_env"
put POSTGRES_WORK_MEM 8MB "$compose_env"
put POSTGRES_MAINTENANCE_WORK_MEM 128MB "$compose_env"
put POSTGRES_EFFECTIVE_CACHE_SIZE 1GB "$compose_env"
put POSTGRES_MAX_WAL_SIZE 1GB "$compose_env"
put MIGRATION_MEMORY_LIMIT 2g "$compose_env"
put MIGRATION_CPUS 1.50 "$compose_env"
put MIGRATION_NODE_HEAP_MB 1536 "$compose_env"
put REDIS_MEMORY_LIMIT 256m "$compose_env"
put REDIS_CPUS 0.25 "$compose_env"
put CLAMAV_MEMORY_LIMIT 3g "$compose_env"
put CLAMAV_CPUS 1.00 "$compose_env"
put S3MOCK_MEMORY_LIMIT 768m "$compose_env"
put S3MOCK_CPUS 0.50 "$compose_env"
put RESTORE_MEMORY_LIMIT 1g "$compose_env"
put RESTORE_CPUS 0.75 "$compose_env"
put RESTORE_VERIFY_MEMORY_LIMIT 512m "$compose_env"
put RESTORE_VERIFY_CPUS 0.50 "$compose_env"

cat > "$out_dir/api.env" <<EOF
NODE_ENV=production
APP_ENV=loadtest
APP_LOADTEST_MARKER=sgs-loadtest
JWT_AUDIENCE=sgs-loadtest
JWT_ISSUER=sgs-loadtest
JWT_SECRET=${jwt_secret}
JWT_REFRESH_SECRET=${refresh_secret}
MFA_JWT_SECRET=${mfa_jwt_secret}
CSRF_TOKEN_SECRET=${csrf_secret}
SIGNATURE_TIMESTAMP_SECRET=${signature_secret}
VALIDATION_TOKEN_SECRET=${validation_secret}
DOCUMENT_DOWNLOAD_TOKEN_SECRET=${download_secret}
FIELD_ENCRYPTION_ENABLED=true
FIELD_ENCRYPTION_KEY=${field_key}
FIELD_ENCRYPTION_HASH_KEY=${field_hash_key}
MFA_TOTP_ENCRYPTION_KEY=${mfa_totp_key}
MFA_ENABLED=true
REFRESH_CSRF_ENFORCED=true
REFRESH_CSRF_REPORT_ONLY=false
LOCAL_DOCUMENT_STORAGE_DIR=/tmp/sgs-documents
FEATURE_AI_ENABLED=false
AI_PROVIDER=stub
MAIL_ENABLED=false
ANTIVIRUS_PROVIDER=clamav
LOG_LEVEL=warn
SENTRY_DSN=
OTEL_ENABLED=false
NEW_RELIC_ENABLED=false
WORKER_HEARTBEAT_ENABLED=true
AWS_ACCESS_KEY_ID=${files_access_key}
AWS_SECRET_ACCESS_KEY=${file_secret}
AWS_BUCKET_NAME=sgs-files-ci
AWS_S3_BUCKET=sgs-files-ci
AWS_ENDPOINT=http://s3mock:9090
AWS_S3_ENDPOINT=http://s3mock:9090
AWS_REGION=us-east-1
S3_FORCE_PATH_STYLE=true
S3_MAX_ATTEMPTS=1
S3_CONNECTION_TIMEOUT_MS=5000
S3_SOCKET_TIMEOUT_MS=10000
LOADTEST_ADMIN_CPF=${admin_cpf}
LOADTEST_ADMIN_PASSWORD=${admin_password}
LOADTEST_COMPANY_ID=${company_id}
LOADTEST_SITE_ID=${site_id}
LOADTEST_USER_ID=${user_id}
SECURITY_AUDIT_HMAC_KEY=${security_audit_hmac_key}
BULL_BOARD_PASS=${bull_board_password}
TENANT_BACKUP_ENCRYPTION_KEY=${tenant_backup_key}
ADMIN_IP_ALLOWLIST=198.51.100.10/32
EOF

cat > "$out_dir/worker.env" <<EOF
NODE_ENV=production
APP_ENV=loadtest
APP_LOADTEST_MARKER=sgs-loadtest
JWT_AUDIENCE=sgs-loadtest
JWT_ISSUER=sgs-loadtest
JWT_SECRET=${jwt_secret}
JWT_REFRESH_SECRET=${refresh_secret}
MFA_JWT_SECRET=${mfa_jwt_secret}
CSRF_TOKEN_SECRET=${csrf_secret}
SIGNATURE_TIMESTAMP_SECRET=${signature_secret}
VALIDATION_TOKEN_SECRET=${validation_secret}
DOCUMENT_DOWNLOAD_TOKEN_SECRET=${download_secret}
FIELD_ENCRYPTION_ENABLED=true
FIELD_ENCRYPTION_KEY=${field_key}
FIELD_ENCRYPTION_HASH_KEY=${field_hash_key}
MFA_TOTP_ENCRYPTION_KEY=${mfa_totp_key}
MFA_ENABLED=true
REFRESH_CSRF_ENFORCED=true
REFRESH_CSRF_REPORT_ONLY=false
FEATURE_AI_ENABLED=false
AI_PROVIDER=stub
MAIL_ENABLED=false
ANTIVIRUS_PROVIDER=clamav
LOG_LEVEL=warn
SENTRY_DSN=
OTEL_ENABLED=false
NEW_RELIC_ENABLED=false
WORKER_HEARTBEAT_ENABLED=true
AWS_ACCESS_KEY_ID=${files_access_key}
AWS_SECRET_ACCESS_KEY=${file_secret}
AWS_BUCKET_NAME=sgs-files-ci
AWS_S3_BUCKET=sgs-files-ci
AWS_ENDPOINT=http://s3mock:9090
AWS_S3_ENDPOINT=http://s3mock:9090
AWS_REGION=us-east-1
S3_FORCE_PATH_STYLE=true
S3_MAX_ATTEMPTS=1
S3_CONNECTION_TIMEOUT_MS=5000
S3_SOCKET_TIMEOUT_MS=10000
SECURITY_AUDIT_HMAC_KEY=${security_audit_hmac_key}
TENANT_BACKUP_ENCRYPTION_KEY=${tenant_backup_key}
EOF

cat > "$out_dir/migrations.env" <<EOF
NODE_ENV=production
APP_ENV=loadtest
APP_LOADTEST_MARKER=sgs-loadtest
FIELD_ENCRYPTION_ENABLED=true
FIELD_ENCRYPTION_KEY=${field_key}
FIELD_ENCRYPTION_HASH_KEY=${field_hash_key}
FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED=true
EOF

: > "$out_dir/postgres.env"
: > "$out_dir/frontend.env"
: > "$out_dir/redis.env"
chmod 0600 "$out_dir"/*.env "$token_file"

if [[ -n "${GITHUB_ENV:-}" ]]; then
  printf 'SGS_CI_ENV_DIR=%s\n' "$out_dir" >> "$GITHUB_ENV"
fi
printf '%s\n' '[deploy-ci] synthetic env files created in RUNNER_TEMP'
