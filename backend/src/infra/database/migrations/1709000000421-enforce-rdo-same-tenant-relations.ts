import { MigrationInterface, QueryRunner } from 'typeorm';

const REFERENCES = [
  {
    name: 'FK_rdos_tenant_site',
    column: 'site_id',
    target: 'sites',
    index: 'UQ_sites_id_company_id',
  },
  {
    name: 'FK_rdos_tenant_responsavel',
    column: 'responsavel_id',
    target: 'users',
    index: 'UQ_users_id_company_id',
  },
] as const;

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

type ConstraintState = {
  definition_matches: boolean | string;
  is_validated: boolean | string;
};

export class EnforceRdoSameTenantRelations1709000000421 implements MigrationInterface {
  name = 'EnforceRdoSameTenantRelations1709000000421';

  private async assertTargetIndex(
    queryRunner: QueryRunner,
    table: string,
    index: string,
  ): Promise<void> {
    const [state] = (await queryRunner.query(
      `
        SELECT array_agg(attribute.attname::text ORDER BY key_column.ordinality) AS columns
        FROM pg_index index_info
        CROSS JOIN LATERAL unnest(index_info.indkey) WITH ORDINALITY AS key_column(attnum, ordinality)
        JOIN pg_attribute attribute
          ON attribute.attrelid = index_info.indrelid
         AND attribute.attnum = key_column.attnum
        WHERE index_info.indexrelid = to_regclass($1)
          AND index_info.indrelid = to_regclass($2)
          AND index_info.indisunique
          AND index_info.indisvalid
          AND index_info.indpred IS NULL
        GROUP BY index_info.indexrelid
      `,
      [`public."${index}"`, `public.${table}`],
    )) as Array<{ columns: string[] }>;
    if (state?.columns.join(',') !== 'id,company_id') {
      throw new Error(
        `0421 requires a valid unique index on ${table}(id, company_id) (${index})`,
      );
    }
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [roleState] = (await queryRunner.query(`
      SELECT rolsuper OR rolbypassrls AS can_bypass_rls
      FROM pg_roles
      WHERE rolname = current_user
    `)) as Array<{ can_bypass_rls: boolean | string }>;
    if (!isTruthy(roleState?.can_bypass_rls)) {
      throw new Error(
        '0421 requires a migration role with BYPASSRLS or superuser access so its preflight can inspect every RDO',
      );
    }

    const violations = (await queryRunner.query(`
      SELECT relation_name, COUNT(*)::text AS invalid_count
      FROM (
        SELECT 'site_id' AS relation_name
        FROM public.rdos rdo
        LEFT JOIN public.sites related
          ON related.id = rdo.site_id AND related.company_id = rdo.company_id
        WHERE rdo.site_id IS NOT NULL AND related.id IS NULL
        UNION ALL
        SELECT 'responsavel_id'
        FROM public.rdos rdo
        LEFT JOIN public.users related
          ON related.id = rdo.responsavel_id AND related.company_id = rdo.company_id
        WHERE rdo.responsavel_id IS NOT NULL AND related.id IS NULL
      ) relation_violations
      GROUP BY relation_name
    `)) as Array<{ relation_name: string; invalid_count: string }>;
    if (violations.length > 0) {
      const summary = violations
        .map(
          ({ relation_name, invalid_count }) =>
            `${relation_name}=${invalid_count}`,
        )
        .join(', ');
      throw new Error(
        `0421 found orphaned or cross-tenant RDO references (${summary}); repair them through an approved data remediation before retrying`,
      );
    }

    for (const reference of REFERENCES) {
      await this.assertTargetIndex(
        queryRunner,
        reference.target,
        reference.index,
      );

      const [existing] = (await queryRunner.query(
        `
          SELECT
            c.contype = 'f'
            AND c.confrelid = to_regclass($2)
            AND c.conkey = ARRAY(
              SELECT attribute.attnum::smallint
              FROM unnest(ARRAY[$3]::text[]) WITH ORDINALITY expected(column_name, ordinal)
              JOIN pg_attribute attribute
                ON attribute.attrelid = c.conrelid
               AND attribute.attname = expected.column_name
               AND attribute.attnum > 0
               AND NOT attribute.attisdropped
              ORDER BY expected.ordinal
            )
            AND c.confkey = ARRAY(
              SELECT attribute.attnum::smallint
              FROM unnest(ARRAY['id', 'company_id']::text[]) WITH ORDINALITY expected(column_name, ordinal)
              JOIN pg_attribute attribute
                ON attribute.attrelid = c.confrelid
               AND attribute.attname = expected.column_name
               AND attribute.attnum > 0
               AND NOT attribute.attisdropped
              ORDER BY expected.ordinal
            )
            AND c.confmatchtype = 's'
            AND c.confupdtype = 'a'
            AND c.confdeltype = 'a'
            AND c.confdelsetcols IS NULL AS definition_matches,
            c.convalidated AS is_validated
          FROM pg_constraint c
          WHERE c.conrelid = to_regclass('public.rdos')
            AND c.conname = $1
        `,
        [reference.name, `public.${reference.target}`, reference.column],
      )) as ConstraintState[];

      if (existing) {
        if (!isTruthy(existing.definition_matches)) {
          throw new Error(
            `0421 found an existing ${reference.name} with a conflicting definition`,
          );
        }
        if (!isTruthy(existing.is_validated)) {
          await queryRunner.query(
            `ALTER TABLE public.rdos VALIDATE CONSTRAINT "${reference.name}"`,
          );
        }
        continue;
      }

      await queryRunner.query(`
        ALTER TABLE public.rdos
          ADD CONSTRAINT "${reference.name}"
          FOREIGN KEY ("${reference.column}", "company_id")
          REFERENCES public."${reference.target}" ("id", "company_id")
          ON DELETE NO ACTION
          NOT VALID
      `);
      await queryRunner.query(
        `ALTER TABLE public.rdos VALIDATE CONSTRAINT "${reference.name}"`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const reference of [...REFERENCES].reverse()) {
      await queryRunner.query(
        `ALTER TABLE public.rdos DROP CONSTRAINT IF EXISTS "${reference.name}"`,
      );
    }
  }
}
