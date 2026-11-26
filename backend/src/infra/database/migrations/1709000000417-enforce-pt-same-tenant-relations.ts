import { MigrationInterface, QueryRunner } from 'typeorm';

const REFERENCES = [
  {
    name: 'FK_pts_tenant_site',
    column: 'site_id',
    targetTable: 'sites',
    targetColumns: ['id', 'company_id'],
    onDelete: 'NO ACTION',
    deleteActionCode: 'a',
    setNullColumns: [],
  },
  {
    name: 'FK_pts_tenant_apr_scope',
    column: 'apr_id',
    targetTable: 'aprs',
    targetColumns: ['id', 'company_id', 'site_id'],
    childColumns: ['apr_id', 'company_id', 'site_id'],
    onDelete: 'NO ACTION',
    deleteActionCode: 'a',
    setNullColumns: [],
  },
  {
    name: 'FK_pts_tenant_responsavel',
    column: 'responsavel_id',
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'NO ACTION',
    deleteActionCode: 'a',
    setNullColumns: [],
  },
  {
    name: 'FK_pts_tenant_auditor',
    column: 'auditado_por_id',
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'SET NULL ("auditado_por_id")',
    deleteActionCode: 'n',
    setNullColumns: ['auditado_por_id'],
  },
  {
    name: 'FK_pts_tenant_approver',
    column: 'aprovado_por_id',
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'SET NULL ("aprovado_por_id")',
    deleteActionCode: 'n',
    setNullColumns: ['aprovado_por_id'],
  },
  {
    name: 'FK_pts_tenant_rejector',
    column: 'reprovado_por_id',
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'SET NULL ("reprovado_por_id")',
    deleteActionCode: 'n',
    setNullColumns: ['reprovado_por_id'],
  },
  {
    name: 'FK_pts_tenant_vigia',
    column: 'vigia_user_id',
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'SET NULL ("vigia_user_id")',
    deleteActionCode: 'n',
    setNullColumns: ['vigia_user_id'],
  },
  {
    name: 'FK_pts_tenant_encerrado_por',
    column: 'encerrado_por_id',
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'SET NULL ("encerrado_por_id")',
    deleteActionCode: 'n',
    setNullColumns: ['encerrado_por_id'],
  },
] as const;

type IndexState = { columns: string[] };
type ConstraintState = {
  definition_matches: boolean | string;
  is_validated: boolean | string;
};

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

export class EnforcePtSameTenantRelations1709000000417 implements MigrationInterface {
  name = 'EnforcePtSameTenantRelations1709000000417';
  transaction = false;

  private async assertUniqueIndex(
    queryRunner: QueryRunner,
    table: string,
    name: string,
    expectedColumns: string[],
  ): Promise<void> {
    const [index] = (await queryRunner.query(
      `
        SELECT array_agg(attribute.attname ORDER BY key_column.ordinality) AS columns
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
      [`public."${name}"`, `public.${table}`],
    )) as IndexState[];

    if (index?.columns.join(',') !== expectedColumns.join(',')) {
      throw new Error(
        `0417 requires a valid unique index on ${table}(${expectedColumns.join(', ')}) (${name})`,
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
        '0417 requires a migration role with BYPASSRLS or superuser access so its preflight can inspect every PT and related row',
      );
    }

    const violations = (await queryRunner.query(`
      SELECT relation_name, COUNT(*)::text AS invalid_count
      FROM (
        SELECT 'site_id' AS relation_name
        FROM public.pts pt
        WHERE NOT EXISTS (
          SELECT 1 FROM public.sites related
          WHERE related.id = pt.site_id
            AND related.company_id = pt.company_id
        )
        UNION ALL
        SELECT 'apr_id/site_id'
        FROM public.pts pt
        WHERE pt.apr_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.aprs related
            WHERE related.id = pt.apr_id
              AND related.company_id = pt.company_id
              AND related.site_id = pt.site_id
          )
        UNION ALL
        SELECT 'responsavel_id'
        FROM public.pts pt
        WHERE NOT EXISTS (
          SELECT 1 FROM public.users related
          WHERE related.id = pt.responsavel_id
            AND related.company_id = pt.company_id
        )
        UNION ALL
        SELECT 'auditado_por_id'
        FROM public.pts pt
        WHERE pt.auditado_por_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.users related
            WHERE related.id = pt.auditado_por_id
              AND related.company_id = pt.company_id
          )
        UNION ALL
        SELECT 'aprovado_por_id'
        FROM public.pts pt
        WHERE pt.aprovado_por_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.users related
            WHERE related.id = pt.aprovado_por_id
              AND related.company_id = pt.company_id
          )
        UNION ALL
        SELECT 'reprovado_por_id'
        FROM public.pts pt
        WHERE pt.reprovado_por_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.users related
            WHERE related.id = pt.reprovado_por_id
              AND related.company_id = pt.company_id
          )
        UNION ALL
        SELECT 'vigia_user_id'
        FROM public.pts pt
        WHERE pt.vigia_user_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.users related
            WHERE related.id = pt.vigia_user_id
              AND related.company_id = pt.company_id
          )
        UNION ALL
        SELECT 'encerrado_por_id'
        FROM public.pts pt
        WHERE pt.encerrado_por_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.users related
            WHERE related.id = pt.encerrado_por_id
              AND related.company_id = pt.company_id
          )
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
        `0417 found orphaned or cross-tenant PT references (${summary}); repair them through an approved data remediation before retrying`,
      );
    }

    await queryRunner.query(`
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS public."UQ_aprs_id_company_site_id"
      ON public.aprs (id, company_id, site_id)
    `);
    await this.assertUniqueIndex(
      queryRunner,
      'users',
      'UQ_users_id_company_id',
      ['id', 'company_id'],
    );
    await this.assertUniqueIndex(
      queryRunner,
      'sites',
      'UQ_sites_id_company_id',
      ['id', 'company_id'],
    );
    await this.assertUniqueIndex(
      queryRunner,
      'aprs',
      'UQ_aprs_id_company_site_id',
      ['id', 'company_id', 'site_id'],
    );

    await this.addConstraints(queryRunner);
  }

  private async addConstraints(queryRunner: QueryRunner): Promise<void> {
    for (const reference of REFERENCES) {
      const childColumns =
        'childColumns' in reference
          ? [...reference.childColumns]
          : [reference.column, 'company_id'];
      const targetColumns = [...reference.targetColumns];
      const [existing] = (await queryRunner.query(
        `
          SELECT
            c.contype = 'f'
            AND c.confrelid = to_regclass($2)
            AND c.conkey = ARRAY(
              SELECT attribute.attnum::smallint
              FROM unnest($3::text[]) WITH ORDINALITY expected(column_name, ordinal)
              JOIN pg_attribute attribute
                ON attribute.attrelid = c.conrelid
               AND attribute.attname = expected.column_name
               AND attribute.attnum > 0
               AND NOT attribute.attisdropped
              ORDER BY expected.ordinal
            )
            AND c.confkey = ARRAY(
              SELECT attribute.attnum::smallint
              FROM unnest($4::text[]) WITH ORDINALITY expected(column_name, ordinal)
              JOIN pg_attribute attribute
                ON attribute.attrelid = c.confrelid
               AND attribute.attname = expected.column_name
               AND attribute.attnum > 0
               AND NOT attribute.attisdropped
              ORDER BY expected.ordinal
            )
            AND c.confmatchtype = 's'
            AND c.confupdtype = 'a'
            AND c.confdeltype = $5
            AND (
              ($5 = 'a' AND c.confdelsetcols IS NULL)
              OR (
                $5 = 'n'
                AND c.confdelsetcols = ARRAY(
                  SELECT attribute.attnum::smallint
                  FROM unnest($6::text[]) WITH ORDINALITY expected(column_name, ordinal)
                  JOIN pg_attribute attribute
                    ON attribute.attrelid = c.conrelid
                   AND attribute.attname = expected.column_name
                   AND attribute.attnum > 0
                   AND NOT attribute.attisdropped
                  ORDER BY expected.ordinal
                )
              )
            ) AS definition_matches,
            c.convalidated AS is_validated
          FROM pg_constraint c
          WHERE c.conrelid = 'public.pts'::regclass
            AND c.conname = $1
        `,
        [
          reference.name,
          `public.${reference.targetTable}`,
          childColumns,
          targetColumns,
          reference.deleteActionCode,
          [...reference.setNullColumns],
        ],
      )) as ConstraintState[];

      if (existing) {
        if (!isTruthy(existing.definition_matches)) {
          throw new Error(
            `0417 found an existing ${reference.name} with a conflicting definition`,
          );
        }
        if (!isTruthy(existing.is_validated)) {
          await queryRunner.query(
            `ALTER TABLE public.pts VALIDATE CONSTRAINT "${reference.name}"`,
          );
        }
        continue;
      }

      await queryRunner.query(`
        ALTER TABLE public.pts
          ADD CONSTRAINT "${reference.name}"
          FOREIGN KEY (${childColumns.map((column) => `"${column}"`).join(', ')})
          REFERENCES public."${reference.targetTable}" (${reference.targetColumns.map((column) => `"${column}"`).join(', ')})
          ON DELETE ${reference.onDelete}
          NOT VALID
      `);
      await queryRunner.query(
        `ALTER TABLE public.pts VALIDATE CONSTRAINT "${reference.name}"`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { name } of [...REFERENCES].reverse()) {
      await queryRunner.query(
        `ALTER TABLE public.pts DROP CONSTRAINT IF EXISTS "${name}"`,
      );
    }
    await queryRunner.query(
      'DROP INDEX CONCURRENTLY IF EXISTS public."UQ_aprs_id_company_site_id"',
    );
  }
}
