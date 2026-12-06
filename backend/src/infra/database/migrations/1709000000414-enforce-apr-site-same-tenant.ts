import { MigrationInterface, QueryRunner } from 'typeorm';

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

export class EnforceAprSiteSameTenant1709000000414 implements MigrationInterface {
  name = 'EnforceAprSiteSameTenant1709000000414';
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [roleState] = (await queryRunner.query(`
      SELECT rolsuper OR rolbypassrls AS can_bypass_rls
      FROM pg_roles
      WHERE rolname = current_user
    `)) as Array<{ can_bypass_rls: boolean | string }>;
    if (!isTruthy(roleState?.can_bypass_rls)) {
      throw new Error(
        '0414 requires a migration role with BYPASSRLS or superuser access so its preflight can inspect every APR and site row',
      );
    }

    const invalidRows = (await queryRunner.query(`
      SELECT COUNT(*)::text AS invalid_count
      FROM public.aprs apr
      WHERE apr.site_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM public.sites site
          WHERE site.id = apr.site_id
            AND site.company_id = apr.company_id
        )
    `)) as Array<{ invalid_count: string }>;

    if (Number(invalidRows[0]?.invalid_count ?? 0) > 0) {
      throw new Error(
        `0414 found ${invalidRows[0].invalid_count} APR rows with orphaned or cross-tenant site_id; repair them through an approved data remediation before retrying`,
      );
    }

    const siteKey = (await queryRunner.query(`
      SELECT array_agg(attribute.attname::text ORDER BY key_column.ordinality) AS columns
      FROM pg_index index_info
      CROSS JOIN LATERAL unnest(index_info.indkey) WITH ORDINALITY AS key_column(attnum, ordinality)
      JOIN pg_attribute attribute
        ON attribute.attrelid = index_info.indrelid
       AND attribute.attnum = key_column.attnum
      WHERE index_info.indexrelid = to_regclass('public."UQ_sites_id_company_id"')
        AND index_info.indrelid = 'public.sites'::regclass
        AND index_info.indisunique
        AND index_info.indisvalid
      GROUP BY index_info.indexrelid
    `)) as Array<{ columns: string[] }>;

    if (siteKey[0]?.columns?.join(',') !== 'id,company_id') {
      throw new Error(
        '0414 requires a valid unique index on sites(id, company_id) from migration 0409',
      );
    }

    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_aprs_site_company_tenant"
      ON public.aprs (site_id, company_id)
    `);

    const aprIndex = (await queryRunner.query(`
      SELECT array_agg(attribute.attname::text ORDER BY key_column.ordinality) AS columns
      FROM pg_index index_info
      CROSS JOIN LATERAL unnest(index_info.indkey) WITH ORDINALITY AS key_column(attnum, ordinality)
      JOIN pg_attribute attribute
        ON attribute.attrelid = index_info.indrelid
       AND attribute.attnum = key_column.attnum
      WHERE index_info.indexrelid = to_regclass('public."IDX_aprs_site_company_tenant"')
        AND index_info.indrelid = 'public.aprs'::regclass
        AND index_info.indisvalid
        AND index_info.indpred IS NULL
      GROUP BY index_info.indexrelid
    `)) as Array<{ columns: string[] }>;

    if (aprIndex[0]?.columns?.join(',') !== 'site_id,company_id') {
      throw new Error(
        '0414 requires a valid non-partial index on aprs(site_id, company_id)',
      );
    }

    const existingConstraint = (await queryRunner.query(`
      SELECT pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE conname = 'FK_aprs_tenant_site'
        AND conrelid = 'public.aprs'::regclass
    `)) as Array<{ definition: string }>;
    const expectedDefinition =
      'FOREIGN KEY (site_id, company_id) REFERENCES sites(id, company_id)';

    if (existingConstraint.length > 0) {
      if (existingConstraint[0].definition !== expectedDefinition) {
        throw new Error(
          '0414 found FK_aprs_tenant_site with an unexpected definition; manual review is required',
        );
      }
    } else {
      await queryRunner.query(`
        ALTER TABLE public.aprs
          ADD CONSTRAINT "FK_aprs_tenant_site"
          FOREIGN KEY (site_id, company_id)
          REFERENCES public.sites (id, company_id)
          NOT VALID
      `);
    }

    await queryRunner.query(
      'ALTER TABLE public.aprs VALIDATE CONSTRAINT "FK_aprs_tenant_site"',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE public.aprs DROP CONSTRAINT IF EXISTS "FK_aprs_tenant_site"',
    );
    await queryRunner.query(
      'DROP INDEX CONCURRENTLY IF EXISTS public."IDX_aprs_site_company_tenant"',
    );
  }
}
