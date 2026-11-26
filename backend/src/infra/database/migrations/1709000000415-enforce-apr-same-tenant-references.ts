import { MigrationInterface, QueryRunner } from 'typeorm';

const REFERENCES = [
  {
    name: 'FK_aprs_tenant_elaborador',
    column: 'elaborador_id',
    targetTable: 'users',
    targetColumn: 'id',
    onDelete: 'NO ACTION',
    deleteActionCode: 'a',
    setNullColumns: [],
  },
  {
    name: 'FK_aprs_tenant_auditor',
    column: 'auditado_por_id',
    targetTable: 'users',
    targetColumn: 'id',
    onDelete: 'SET NULL ("auditado_por_id")',
    deleteActionCode: 'n',
    setNullColumns: ['auditado_por_id'],
  },
  {
    name: 'FK_aprs_tenant_approver',
    column: 'aprovado_por_id',
    targetTable: 'users',
    targetColumn: 'id',
    onDelete: 'SET NULL ("aprovado_por_id")',
    deleteActionCode: 'n',
    setNullColumns: ['aprovado_por_id'],
  },
  {
    name: 'FK_aprs_tenant_rejector',
    column: 'reprovado_por_id',
    targetTable: 'users',
    targetColumn: 'id',
    onDelete: 'SET NULL ("reprovado_por_id")',
    deleteActionCode: 'n',
    setNullColumns: ['reprovado_por_id'],
  },
  {
    name: 'FK_aprs_tenant_parent',
    column: 'parent_apr_id',
    targetTable: 'aprs',
    targetColumn: 'id',
    onDelete: 'SET NULL ("parent_apr_id")',
    deleteActionCode: 'n',
    setNullColumns: ['parent_apr_id'],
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

export class EnforceAprSameTenantReferences1709000000415 implements MigrationInterface {
  name = 'EnforceAprSameTenantReferences1709000000415';
  transaction = false;

  private async ensureUniqueIndex(
    queryRunner: QueryRunner,
    table: string,
    name: string,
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

    if (index?.columns.join(',') !== 'id,company_id') {
      throw new Error(
        `0415 requires a valid unique index on ${table}(id, company_id) (${name})`,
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
        '0415 requires a migration role with BYPASSRLS or superuser access so its preflight can inspect every APR and user row',
      );
    }

    const violations = (await queryRunner.query(`
      SELECT relation_name, COUNT(*)::text AS invalid_count
      FROM (
        SELECT 'elaborador_id' AS relation_name
        FROM public.aprs apr
        WHERE apr.elaborador_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.users related
            WHERE related.id = apr.elaborador_id
              AND related.company_id = apr.company_id
          )
        UNION ALL
        SELECT 'auditado_por_id'
        FROM public.aprs apr
        WHERE apr.auditado_por_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.users related
            WHERE related.id = apr.auditado_por_id
              AND related.company_id = apr.company_id
          )
        UNION ALL
        SELECT 'aprovado_por_id'
        FROM public.aprs apr
        WHERE apr.aprovado_por_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.users related
            WHERE related.id = apr.aprovado_por_id
              AND related.company_id = apr.company_id
          )
        UNION ALL
        SELECT 'reprovado_por_id'
        FROM public.aprs apr
        WHERE apr.reprovado_por_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.users related
            WHERE related.id = apr.reprovado_por_id
              AND related.company_id = apr.company_id
          )
        UNION ALL
        SELECT 'parent_apr_id'
        FROM public.aprs apr
        WHERE apr.parent_apr_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.aprs parent
            WHERE parent.id = apr.parent_apr_id
              AND parent.company_id = apr.company_id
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
        `0415 found orphaned or cross-tenant APR references (${summary}); repair them through an approved data remediation before retrying`,
      );
    }

    await queryRunner.query(`
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS public."UQ_aprs_id_company_id"
      ON public.aprs (id, company_id)
    `);
    await this.ensureUniqueIndex(
      queryRunner,
      'users',
      'UQ_users_id_company_id',
    );
    await this.ensureUniqueIndex(queryRunner, 'aprs', 'UQ_aprs_id_company_id');

    for (const reference of REFERENCES) {
      const [existing] = (await queryRunner.query(
        `
          SELECT
            c.contype = 'f'
            AND c.confrelid = to_regclass($2)
            AND c.conkey = ARRAY(
              SELECT a.attnum::smallint
              FROM unnest($3::text[]) WITH ORDINALITY expected(column_name, ordinal)
              JOIN pg_attribute a
                ON a.attrelid = c.conrelid
               AND a.attname = expected.column_name
               AND a.attnum > 0
               AND NOT a.attisdropped
              ORDER BY expected.ordinal
            )
            AND c.confkey = ARRAY(
              SELECT a.attnum::smallint
              FROM unnest($4::text[]) WITH ORDINALITY expected(column_name, ordinal)
              JOIN pg_attribute a
                ON a.attrelid = c.confrelid
               AND a.attname = expected.column_name
               AND a.attnum > 0
               AND NOT a.attisdropped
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
                  SELECT a.attnum::smallint
                  FROM unnest($6::text[]) WITH ORDINALITY expected(column_name, ordinal)
                  JOIN pg_attribute a
                    ON a.attrelid = c.conrelid
                   AND a.attname = expected.column_name
                   AND a.attnum > 0
                   AND NOT a.attisdropped
                  ORDER BY expected.ordinal
                )
              )
            ) AS definition_matches,
            c.convalidated AS is_validated
          FROM pg_constraint c
          WHERE c.conrelid = 'public.aprs'::regclass
            AND c.conname = $1
        `,
        [
          reference.name,
          `public.${reference.targetTable}`,
          [reference.column, 'company_id'],
          [reference.targetColumn, 'company_id'],
          reference.deleteActionCode,
          [...reference.setNullColumns],
        ],
      )) as ConstraintState[];

      if (existing) {
        if (!isTruthy(existing.definition_matches)) {
          throw new Error(
            `0415 found an existing ${reference.name} with a conflicting definition`,
          );
        }
        if (!isTruthy(existing.is_validated)) {
          await queryRunner.query(
            `ALTER TABLE public.aprs VALIDATE CONSTRAINT "${reference.name}"`,
          );
        }
        continue;
      }

      await queryRunner.query(`
        ALTER TABLE public.aprs
          ADD CONSTRAINT "${reference.name}"
          FOREIGN KEY ("${reference.column}", company_id)
          REFERENCES public."${reference.targetTable}" ("${reference.targetColumn}", company_id)
          ON DELETE ${reference.onDelete}
          NOT VALID
      `);
      await queryRunner.query(
        `ALTER TABLE public.aprs VALIDATE CONSTRAINT "${reference.name}"`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { name } of [...REFERENCES].reverse()) {
      await queryRunner.query(
        `ALTER TABLE public.aprs DROP CONSTRAINT IF EXISTS "${name}"`,
      );
    }
    await queryRunner.query(
      'DROP INDEX CONCURRENTLY IF EXISTS public."UQ_aprs_id_company_id"',
    );
  }
}
