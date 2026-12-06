#!/usr/bin/env bash
set -euo pipefail

required=(
  POSTGRES_DB
  POSTGRES_MIGRATOR_USER
  POSTGRES_MIGRATOR_PASSWORD
  DATABASE_USER
  DATABASE_PASSWORD
  DATABASE_ADMIN_USER
  DATABASE_ADMIN_PASSWORD
  PGBACKREST_STANZA
)

for name in "${required[@]}"; do
  if [[ -z "${!name:-}" ]]; then
    printf '[sgs-postgres] required setting missing: %s\n' "$name" >&2
    exit 1
  fi
done

if [[ "$POSTGRES_MIGRATOR_USER" != "sgs_migrator" || \
      "$DATABASE_USER" != "sgs_app" || \
      "$DATABASE_ADMIN_USER" != "sgs_admin" || \
      "$PGBACKREST_STANZA" != "sgs" ]]; then
  echo '[sgs-postgres] fixed role/stanza contract rejected' >&2
  exit 1
fi

passwords=(
  "$POSTGRES_PASSWORD"
  "$POSTGRES_MIGRATOR_PASSWORD"
  "$DATABASE_PASSWORD"
  "$DATABASE_ADMIN_PASSWORD"
)
for password in "${passwords[@]}"; do
  if [[ ! "$password" =~ ^[a-fA-F0-9]{64,}$ ]]; then
    echo '[sgs-postgres] database credentials must be at least 64 hexadecimal characters' >&2
    exit 1
  fi
done

for ((left = 0; left < ${#passwords[@]}; left += 1)); do
  for ((right = left + 1; right < ${#passwords[@]}; right += 1)); do
    if [[ "${passwords[left]}" == "${passwords[right]}" ]]; then
      echo '[sgs-postgres] database role credentials must be distinct' >&2
      exit 1
    fi
  done
done

psql --set=ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname postgres <<'SQL'
\getenv db_name POSTGRES_DB
\getenv migrator_user POSTGRES_MIGRATOR_USER
\getenv migrator_password POSTGRES_MIGRATOR_PASSWORD
\getenv app_user DATABASE_USER
\getenv app_password DATABASE_PASSWORD
\getenv admin_user DATABASE_ADMIN_USER
\getenv admin_password DATABASE_ADMIN_PASSWORD
SELECT format(
  'CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
  :'migrator_user', :'migrator_password'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'migrator_user');
\gexec

SELECT format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', 'sgs_rls_bypass')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_rls_bypass');
\gexec

SELECT format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', 'sgs_function_owner')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_function_owner');
\gexec

SELECT format(
  'CREATE ROLE %I LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
  :'app_user', :'app_password'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_user');
\gexec

SELECT format(
  'CREATE ROLE %I LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
  :'admin_user', :'admin_password'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'admin_user');
\gexec

SELECT format('CREATE DATABASE %I OWNER %I', :'db_name', :'migrator_user')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db_name');
\gexec

SELECT format('GRANT CONNECT ON DATABASE %I TO %I, %I', :'db_name', :'app_user', :'admin_user');
\gexec

GRANT sgs_rls_bypass TO sgs_admin;
GRANT sgs_rls_bypass TO sgs_migrator WITH ADMIN OPTION;
GRANT sgs_function_owner TO sgs_migrator WITH ADMIN OPTION;
SQL

psql --set=ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" <<'SQL'
GRANT USAGE ON SCHEMA public TO sgs_app, sgs_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE sgs_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sgs_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sgs_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO sgs_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sgs_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sgs_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE sgs_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO sgs_admin;
ALTER ROLE sgs_bootstrap NOLOGIN PASSWORD NULL;
SQL

unset POSTGRES_PASSWORD POSTGRES_MIGRATOR_PASSWORD DATABASE_PASSWORD DATABASE_ADMIN_PASSWORD
unset passwords
