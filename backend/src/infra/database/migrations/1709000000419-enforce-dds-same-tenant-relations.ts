import { MigrationInterface, QueryRunner } from 'typeorm';

const REFERENCES = [
  {
    name: 'FK_dds_tenant_site',
    table: 'dds',
    childColumns: ['site_id', 'company_id'],
    targetTable: 'sites',
    targetColumns: ['id', 'company_id'],
    onDelete: 'NO ACTION',
    deleteActionCode: 'a',
    setNullColumns: [],
    nullable: false,
  },
  {
    name: 'FK_dds_tenant_facilitator',
    table: 'dds',
    childColumns: ['facilitador_id', 'company_id'],
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'NO ACTION',
    deleteActionCode: 'a',
    setNullColumns: [],
    nullable: false,
  },
  {
    name: 'FK_dds_tenant_auditor',
    table: 'dds',
    childColumns: ['auditado_por_id', 'company_id'],
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'SET NULL ("auditado_por_id")',
    deleteActionCode: 'n',
    setNullColumns: ['auditado_por_id'],
    nullable: true,
  },
  {
    name: 'FK_dds_tenant_emitter',
    table: 'dds',
    childColumns: ['emitted_by_user_id', 'company_id'],
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'SET NULL ("emitted_by_user_id")',
    deleteActionCode: 'n',
    setNullColumns: ['emitted_by_user_id'],
    nullable: true,
  },
  {
    name: 'FK_dds_approval_records_tenant_dds',
    table: 'dds_approval_records',
    childColumns: ['dds_id', 'company_id'],
    targetTable: 'dds',
    targetColumns: ['id', 'company_id'],
    onDelete: 'CASCADE',
    deleteActionCode: 'c',
    setNullColumns: [],
    nullable: false,
  },
  {
    name: 'FK_dds_approval_records_tenant_actor',
    table: 'dds_approval_records',
    childColumns: ['actor_user_id', 'company_id'],
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'SET NULL ("actor_user_id")',
    deleteActionCode: 'n',
    setNullColumns: ['actor_user_id'],
    nullable: true,
  },
  {
    name: 'FK_dds_approval_records_tenant_signature',
    table: 'dds_approval_records',
    childColumns: ['actor_signature_id', 'company_id'],
    targetTable: 'signatures',
    targetColumns: ['id', 'company_id'],
    onDelete: 'SET NULL ("actor_signature_id")',
    deleteActionCode: 'n',
    setNullColumns: ['actor_signature_id'],
    nullable: true,
  },
  {
    name: 'FK_dds_signature_invites_tenant_dds',
    table: 'dds_signature_invites',
    childColumns: ['dds_id', 'company_id'],
    targetTable: 'dds',
    targetColumns: ['id', 'company_id'],
    onDelete: 'CASCADE',
    deleteActionCode: 'c',
    setNullColumns: [],
    nullable: false,
  },
  {
    name: 'FK_dds_signature_invites_tenant_participant',
    table: 'dds_signature_invites',
    childColumns: ['participant_user_id', 'company_id'],
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'RESTRICT',
    deleteActionCode: 'r',
    setNullColumns: [],
    nullable: false,
  },
  {
    name: 'FK_dds_signature_invites_tenant_creator',
    table: 'dds_signature_invites',
    childColumns: ['created_by_user_id', 'company_id'],
    targetTable: 'users',
    targetColumns: ['id', 'company_id'],
    onDelete: 'SET NULL ("created_by_user_id")',
    deleteActionCode: 'n',
    setNullColumns: ['created_by_user_id'],
    nullable: true,
  },
  {
    name: 'FK_dds_signature_invites_tenant_signature',
    table: 'dds_signature_invites',
    childColumns: ['signed_signature_id', 'company_id'],
    targetTable: 'signatures',
    targetColumns: ['id', 'company_id'],
    onDelete: 'SET NULL ("signed_signature_id")',
    deleteActionCode: 'n',
    setNullColumns: ['signed_signature_id'],
    nullable: true,
  },
] as const;

const TARGET_INDEXES = [
  {
    table: 'sites',
    name: 'UQ_sites_id_company_id',
    columns: ['id', 'company_id'],
  },
  {
    table: 'users',
    name: 'UQ_users_id_company_id',
    columns: ['id', 'company_id'],
  },
  { table: 'dds', name: 'UQ_dds_id_company_id', columns: ['id', 'company_id'] },
  {
    table: 'signatures',
    name: 'UQ_signatures_id_company_id',
    columns: ['id', 'company_id'],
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

export class EnforceDdsSameTenantRelations1709000000419 implements MigrationInterface {
  name = 'EnforceDdsSameTenantRelations1709000000419';
  transaction = false;

  private async assertUniqueIndex(
    queryRunner: QueryRunner,
    table: string,
    name: string,
    columns: readonly string[],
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
    if (index?.columns.join(',') !== columns.join(',')) {
      throw new Error(
        `0419 requires a valid unique index on ${table}(${columns.join(', ')}) (${name})`,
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
        '0419 requires a migration role with BYPASSRLS or superuser access so its preflight can inspect every DDS relation',
      );
    }

    const unionChecks = REFERENCES.map((reference) => {
      const join = reference.childColumns
        .map(
          (column, index) =>
            `related."${reference.targetColumns[index]}" = child."${column}"`,
        )
        .join(' AND ');
      const nullableGuard = reference.nullable
        ? `child."${reference.childColumns[0]}" IS NOT NULL AND `
        : '';
      return `
        SELECT '${reference.name}' AS relation_name
        FROM public."${reference.table}" child
        LEFT JOIN public."${reference.targetTable}" related ON ${join}
        WHERE ${nullableGuard}related."${reference.targetColumns[0]}" IS NULL
      `;
    }).join('\nUNION ALL\n');

    const violations = (await queryRunner.query(`
      SELECT relation_name, COUNT(*)::text AS invalid_count
      FROM (${unionChecks}) relation_violations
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
        `0419 found orphaned or cross-tenant DDS references (${summary}); repair them through an approved data remediation before retrying`,
      );
    }

    await queryRunner.query(`
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS public."UQ_dds_id_company_id"
      ON public.dds (id, company_id)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS public."UQ_signatures_id_company_id"
      ON public.signatures (id, company_id)
    `);
    for (const target of TARGET_INDEXES) {
      await this.assertUniqueIndex(
        queryRunner,
        target.table,
        target.name,
        target.columns,
      );
    }

    for (const reference of REFERENCES) {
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
              ($5 IN ('a', 'c', 'r') AND c.confdelsetcols IS NULL)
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
          WHERE c.conrelid = to_regclass($7)
            AND c.conname = $1
        `,
        [
          reference.name,
          `public.${reference.targetTable}`,
          [...reference.childColumns],
          [...reference.targetColumns],
          reference.deleteActionCode,
          [...reference.setNullColumns],
          `public.${reference.table}`,
        ],
      )) as ConstraintState[];

      if (existing) {
        if (!isTruthy(existing.definition_matches)) {
          throw new Error(
            `0419 found an existing ${reference.name} with a conflicting definition`,
          );
        }
        if (!isTruthy(existing.is_validated)) {
          await queryRunner.query(
            `ALTER TABLE public."${reference.table}" VALIDATE CONSTRAINT "${reference.name}"`,
          );
        }
        continue;
      }

      await queryRunner.query(`
        ALTER TABLE public."${reference.table}"
          ADD CONSTRAINT "${reference.name}"
          FOREIGN KEY (${reference.childColumns.map((column) => `"${column}"`).join(', ')})
          REFERENCES public."${reference.targetTable}" (${reference.targetColumns.map((column) => `"${column}"`).join(', ')})
          ON DELETE ${reference.onDelete}
          NOT VALID
      `);
      await queryRunner.query(
        `ALTER TABLE public."${reference.table}" VALIDATE CONSTRAINT "${reference.name}"`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const reference of [...REFERENCES].reverse()) {
      await queryRunner.query(
        `ALTER TABLE public."${reference.table}" DROP CONSTRAINT IF EXISTS "${reference.name}"`,
      );
    }
    // Keep valid target indexes because they may predate this migration and
    // remain useful after the composite constraints are removed.
  }
}
