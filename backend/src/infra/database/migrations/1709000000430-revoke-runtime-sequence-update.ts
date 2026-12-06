import { MigrationInterface, QueryRunner } from 'typeorm';

type RolePreflight = { runtime_exists: boolean; owner_exists: boolean };

function truthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

/** Removes setval authority from the application role without affecting nextval/currval. */
export class RevokeRuntimeSequenceUpdate1709000000430 implements MigrationInterface {
  name = 'RevokeRuntimeSequenceUpdate1709000000430';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type !== 'postgres') return;

    const [roles] = (await queryRunner.query(`
      /* 0430:role-preflight */
      SELECT
        EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app')
          AS runtime_exists,
        EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'neondb_owner')
          AS owner_exists
    `)) as RolePreflight[];

    if (truthy(roles?.runtime_exists)) {
      await queryRunner.query(
        'REVOKE UPDATE ON ALL SEQUENCES IN SCHEMA public FROM sgs_app',
      );
    }
    if (truthy(roles?.runtime_exists) && truthy(roles?.owner_exists)) {
      await queryRunner.query(`
        ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
        REVOKE UPDATE ON SEQUENCES FROM sgs_app
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type !== 'postgres') return;

    const [roles] = (await queryRunner.query(`
      /* 0430:role-preflight */
      SELECT
        EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app')
          AS runtime_exists,
        EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'neondb_owner')
          AS owner_exists
    `)) as RolePreflight[];

    if (truthy(roles?.runtime_exists)) {
      await queryRunner.query(
        'GRANT UPDATE ON ALL SEQUENCES IN SCHEMA public TO sgs_app',
      );
    }
    if (truthy(roles?.runtime_exists) && truthy(roles?.owner_exists)) {
      await queryRunner.query(`
        ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
        GRANT UPDATE ON SEQUENCES TO sgs_app
      `);
    }
  }
}
