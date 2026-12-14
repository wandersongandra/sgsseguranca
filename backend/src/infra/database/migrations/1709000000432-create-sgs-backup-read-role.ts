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
      BEGIN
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
