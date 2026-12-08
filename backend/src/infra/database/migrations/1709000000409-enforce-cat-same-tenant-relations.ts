import { MigrationInterface, QueryRunner } from 'typeorm';

const UNIQUE_INDEXES = [
  { table: 'users', name: 'UQ_users_id_company_id' },
  { table: 'sites', name: 'UQ_sites_id_company_id' },
] as const;

const SUPPORTING_INDEXES = [
  { name: 'IDX_cats_company_site', columns: 'company_id, site_id' },
] as const;

const RELATION_CHECKS = [
  { column: 'site_id', table: 'sites' },
  { column: 'worker_id', table: 'users' },
] as const;

const CONSTRAINTS = [
  { name: 'FK_cats_tenant_site', column: 'site_id', table: 'sites' },
  { name: 'FK_cats_tenant_worker', column: 'worker_id', table: 'users' },
] as const;

export class EnforceCatSameTenantRelations1709000000409 implements MigrationInterface {
  name = 'EnforceCatSameTenantRelations1709000000409';
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { column, table } of RELATION_CHECKS) {
      const [{ invalid_count: invalidCount }] = (await queryRunner.query(`
        SELECT COUNT(*)::text AS invalid_count
        FROM public.cats cat
        WHERE cat."${column}" IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public."${table}" related
            WHERE related.id = cat."${column}"
              AND related.company_id = cat.company_id
          )
      `)) as Array<{ invalid_count: string }>;
      if (Number(invalidCount) > 0) {
        throw new Error(
          `0409 found ${invalidCount} cats rows with orphaned or cross-tenant ${column}; repair them through an approved data remediation before retrying`,
        );
      }
    }

    for (const { table, name } of UNIQUE_INDEXES) {
      await queryRunner.query(
        `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "${name}" ON public."${table}" (id, company_id)`,
      );
    }
    for (const { name, columns } of SUPPORTING_INDEXES) {
      await queryRunner.query(
        `CREATE INDEX CONCURRENTLY IF NOT EXISTS "${name}" ON public.cats (${columns})`,
      );
    }

    for (const { name, column, table } of CONSTRAINTS) {
      await queryRunner.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = '${name}'
              AND conrelid = 'public.cats'::regclass
          ) THEN
            ALTER TABLE public.cats
              ADD CONSTRAINT "${name}"
              FOREIGN KEY ("${column}", company_id)
              REFERENCES public."${table}" (id, company_id)
              ON DELETE SET NULL ("${column}")
              NOT VALID;
          END IF;
        END $$
      `);
      await queryRunner.query(
        `ALTER TABLE public.cats VALIDATE CONSTRAINT "${name}"`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { name } of [...CONSTRAINTS].reverse()) {
      await queryRunner.query(
        `ALTER TABLE public.cats DROP CONSTRAINT IF EXISTS "${name}"`,
      );
    }
    for (const { name } of [...SUPPORTING_INDEXES].reverse()) {
      await queryRunner.query(
        `DROP INDEX CONCURRENTLY IF EXISTS public."${name}"`,
      );
    }
    for (const { name } of [...UNIQUE_INDEXES].reverse()) {
      await queryRunner.query(
        `DROP INDEX CONCURRENTLY IF EXISTS public."${name}"`,
      );
    }
  }
}
