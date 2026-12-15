import { MigrationInterface, QueryRunner } from 'typeorm';

const isSqlite = (queryRunner: QueryRunner): boolean =>
  queryRunner.connection.options.type === 'sqlite' ||
  queryRunner.connection.options.type === 'better-sqlite3';

export class CreateSgsBackupReadRole1709000000432 implements MigrationInterface {
  name = 'CreateSgsBackupReadRole1709000000432';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) return;

    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
    await queryRunner.query(`
      DO $migration$
      DECLARE
        backup_role_oid oid;
        schema_record record;
        table_record record;
        policy_record record;
        policy_metadata jsonb;
        migrated_expression text;
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'sgs_backup'
        ) THEN
          CREATE ROLE sgs_backup
            NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
            NOREPLICATION NOBYPASSRLS PASSWORD NULL;
        END IF;

        ALTER ROLE sgs_backup
          NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
          NOREPLICATION NOBYPASSRLS PASSWORD NULL;

        SELECT oid INTO backup_role_oid
          FROM pg_catalog.pg_roles
         WHERE rolname = 'sgs_backup';

        IF EXISTS (
          SELECT 1
            FROM pg_catalog.pg_auth_members
           WHERE roleid = backup_role_oid OR member = backup_role_oid
        ) THEN
          RAISE EXCEPTION
            '0432 requires sgs_backup to have no role memberships';
        END IF;

        EXECUTE format(
          'GRANT CONNECT ON DATABASE %I TO sgs_backup', current_database()
        );
        EXECUTE format(
          'REVOKE CREATE ON DATABASE %I FROM sgs_backup', current_database()
        );

        FOR schema_record IN
          SELECT nspname
            FROM pg_catalog.pg_namespace
           WHERE nspname <> 'information_schema'
             AND nspname !~ '^pg_'
        LOOP
          -- Trava antes de qualquer GRANT as tabelas com RLS que vão receber a
          -- policy. GRANT ... ON ALL TABLES atualiza a linha de cada tabela em
          -- pg_class; um autovacuum ANALYZE que precisasse atualizar a mesma
          -- linha esperava esta transação, enquanto o CREATE POLICY esperava o
          -- lock do autovacuum: deadlock intermitente nas migrations do CI.
          -- Com o lock tomado primeiro, o autovacuum é cancelado ou pula a
          -- tabela. O conjunto final de locks é o mesmo de antes; só a ordem
          -- muda.
          FOR table_record IN
            SELECT c.relname
              FROM pg_catalog.pg_class c
              JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = schema_record.nspname
               AND c.relkind IN ('r', 'p')
               AND c.relrowsecurity
             ORDER BY c.relname
          LOOP
            EXECUTE format(
              'LOCK TABLE %I.%I IN ACCESS EXCLUSIVE MODE',
              schema_record.nspname,
              table_record.relname
            );
          END LOOP;

          EXECUTE format(
            'GRANT USAGE ON SCHEMA %I TO sgs_backup', schema_record.nspname
          );
          EXECUTE format(
            'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA %I FROM sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'GRANT SELECT ON ALL TABLES IN SCHEMA %I TO sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA %I FROM sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'GRANT SELECT ON ALL SEQUENCES IN SCHEMA %I TO sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'REVOKE CREATE ON SCHEMA %I FROM sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON TABLES FROM sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT ON TABLES TO sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON SEQUENCES FROM sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT ON SEQUENCES TO sgs_backup',
            schema_record.nspname
          );

          FOR table_record IN
            SELECT c.relname
              FROM pg_catalog.pg_class c
              JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = schema_record.nspname
               AND c.relkind IN ('r', 'p')
               AND c.relrowsecurity
          LOOP
            EXECUTE format(
              'GRANT SELECT ON TABLE %I.%I TO sgs_backup',
              schema_record.nspname,
              table_record.relname
            );

            FOR policy_record IN
              SELECT p.polname,
                     pg_catalog.pg_get_expr(p.polqual, p.polrelid) AS using_expression,
                     pg_catalog.obj_description(p.oid, 'pg_policy') AS previous_comment
                FROM pg_catalog.pg_policy p
               WHERE p.polrelid = format('%I.%I', schema_record.nspname, table_record.relname)::regclass
                 AND NOT p.polpermissive
                 AND p.polcmd IN ('r', '*')
                 AND (0 = ANY(p.polroles) OR backup_role_oid = ANY(p.polroles))
                 AND COALESCE(pg_catalog.pg_get_expr(p.polqual, p.polrelid), 'true') NOT IN ('true', '(true)')
            LOOP
              IF LEFT(
                COALESCE(policy_record.previous_comment, ''),
                LENGTH('SGS_BACKUP_0432:')
              ) = 'SGS_BACKUP_0432:' THEN
                RAISE EXCEPTION '0432 policy metadata marker already exists';
              END IF;

              IF policy_record.using_expression !~* 'current_user[[:space:]]*=[[:space:]]*''sgs_backup''' THEN
                EXECUTE format(
                  'ALTER POLICY %I ON %I.%I USING ((%s) OR current_user = %L)',
                  policy_record.polname,
                  schema_record.nspname,
                  table_record.relname,
                  policy_record.using_expression,
                  'sgs_backup'
                );
              END IF;

              SELECT pg_catalog.pg_get_expr(p.polqual, p.polrelid)
                INTO migrated_expression
                FROM pg_catalog.pg_policy p
               WHERE p.polrelid = format('%I.%I', schema_record.nspname, table_record.relname)::regclass
                 AND p.polname = policy_record.polname;

              policy_metadata := jsonb_build_object(
                'using_expression', policy_record.using_expression,
                'migrated_expression', migrated_expression,
                'previous_comment', policy_record.previous_comment
              );
              EXECUTE format(
                'COMMENT ON POLICY %I ON %I.%I IS %L',
                policy_record.polname,
                schema_record.nspname,
                table_record.relname,
                'SGS_BACKUP_0432:' || policy_metadata::text
              );
            END LOOP;

            EXECUTE format(
              'CREATE POLICY sgs_backup_read_0432 ON %I.%I AS PERMISSIVE FOR SELECT TO sgs_backup USING (true)',
              schema_record.nspname,
              table_record.relname
            );
          END LOOP;
        END LOOP;
      END
      $migration$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) return;

    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
    await queryRunner.query(`
      DO $migration$
      DECLARE
        schema_record record;
        policy_record record;
        policy_metadata jsonb;
        previous_comment text;
      BEGIN
        IF EXISTS (
          SELECT 1
            FROM pg_catalog.pg_policy p
            JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           WHERE NOT p.polpermissive
             AND p.polcmd IN ('r', '*')
             AND (0 = ANY(p.polroles) OR EXISTS (
               SELECT 1 FROM pg_catalog.pg_roles r
                WHERE r.rolname = 'sgs_backup' AND r.oid = ANY(p.polroles)
             ))
             AND COALESCE(pg_catalog.pg_get_expr(p.polqual, p.polrelid), 'true') ~* 'current_user[[:space:]]*=[[:space:]]*''sgs_backup'''
             AND LEFT(
               COALESCE(pg_catalog.obj_description(p.oid, 'pg_policy'), ''),
               LENGTH('SGS_BACKUP_0432:')
             ) <> 'SGS_BACKUP_0432:'
        ) THEN
          RAISE EXCEPTION '0432 rollback metadata missing for a backup policy';
        END IF;

        FOR policy_record IN
          SELECT n.nspname,
                 c.relname,
                 p.polname,
                 pg_catalog.pg_get_expr(p.polqual, p.polrelid) AS using_expression,
                 pg_catalog.obj_description(p.oid, 'pg_policy') AS migration_comment
            FROM pg_catalog.pg_policy p
            JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           WHERE LEFT(
             pg_catalog.obj_description(p.oid, 'pg_policy'),
             LENGTH('SGS_BACKUP_0432:')
           ) = 'SGS_BACKUP_0432:'
        LOOP
          policy_metadata := substring(
            policy_record.migration_comment FROM length('SGS_BACKUP_0432:') + 1
          )::jsonb;
          previous_comment := policy_metadata->>'previous_comment';

          IF policy_metadata->>'migrated_expression' IS DISTINCT FROM policy_record.using_expression THEN
            RAISE EXCEPTION '0432 rollback policy expression changed after migration';
          END IF;

          EXECUTE format(
            'ALTER POLICY %I ON %I.%I USING (%s)',
            policy_record.polname,
            policy_record.nspname,
            policy_record.relname,
            policy_metadata->>'using_expression'
          );

          IF previous_comment IS NULL THEN
            EXECUTE format(
              'COMMENT ON POLICY %I ON %I.%I IS NULL',
              policy_record.polname,
              policy_record.nspname,
              policy_record.relname
            );
          ELSE
            EXECUTE format(
              'COMMENT ON POLICY %I ON %I.%I IS %L',
              policy_record.polname,
              policy_record.nspname,
              policy_record.relname,
              previous_comment
            );
          END IF;
        END LOOP;

        IF NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'sgs_backup'
        ) THEN
          RETURN;
        END IF;

        FOR policy_record IN
          SELECT n.nspname, c.relname
            FROM pg_catalog.pg_policy p
            JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           WHERE p.polname = 'sgs_backup_read_0432'
        LOOP
          EXECUTE format(
            'DROP POLICY sgs_backup_read_0432 ON %I.%I',
            policy_record.nspname,
            policy_record.relname
          );
        END LOOP;

        FOR schema_record IN
          SELECT nspname
            FROM pg_catalog.pg_namespace
           WHERE nspname <> 'information_schema'
             AND nspname !~ '^pg_'
        LOOP
          EXECUTE format(
            'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA %I FROM sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA %I FROM sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'REVOKE USAGE ON SCHEMA %I FROM sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON TABLES FROM sgs_backup',
            schema_record.nspname
          );
          EXECUTE format(
            'ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON SEQUENCES FROM sgs_backup',
            schema_record.nspname
          );
        END LOOP;

        EXECUTE format(
          'REVOKE CONNECT ON DATABASE %I FROM sgs_backup', current_database()
        );
        EXECUTE format(
          'REVOKE CREATE ON DATABASE %I FROM sgs_backup', current_database()
        );
        ALTER ROLE sgs_backup NOLOGIN PASSWORD NULL;
      END
      $migration$;
    `);
  }
}
