import { MigrationInterface, QueryRunner } from 'typeorm';

const CONSTRAINTS = [
  {
    name: 'FK_user_sites_tenant_user',
    targetTable: 'users',
    childColumns: ['user_id', 'company_id'],
    targetColumns: ['id', 'company_id'],
  },
  {
    name: 'FK_user_sites_tenant_site',
    targetTable: 'sites',
    childColumns: ['site_id', 'company_id'],
    targetColumns: ['id', 'company_id'],
  },
] as const;

type ExistingConstraintState = {
  definition_matches: boolean | string;
  is_validated: boolean | string;
};

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

export class EnforceUserSitesSameTenantRelations1709000000413 implements MigrationInterface {
  name = 'EnforceUserSitesSameTenantRelations1709000000413';
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const constraint of CONSTRAINTS) {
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
            AND c.confdeltype = 'c'
            AND NOT c.condeferrable
            AND NOT c.condeferred AS definition_matches,
            c.convalidated AS is_validated
          FROM pg_constraint c
          WHERE c.conrelid = to_regclass('public.user_sites')
            AND c.conname = $1
        `,
        [
          constraint.name,
          `public.${constraint.targetTable}`,
          [...constraint.childColumns],
          [...constraint.targetColumns],
        ],
      )) as ExistingConstraintState[];

      if (existing) {
        if (!isTruthy(existing.definition_matches)) {
          throw new Error(
            `0413 found an existing ${constraint.name} with a conflicting definition`,
          );
        }

        if (!isTruthy(existing.is_validated)) {
          await queryRunner.query(
            `ALTER TABLE public.user_sites VALIDATE CONSTRAINT "${constraint.name}"`,
          );
        }
        continue;
      }

      await queryRunner.query(`
        ALTER TABLE public.user_sites
          ADD CONSTRAINT "${constraint.name}"
          FOREIGN KEY (${constraint.childColumns.map((column) => `"${column}"`).join(', ')})
          REFERENCES public."${constraint.targetTable}" (${constraint.targetColumns.map((column) => `"${column}"`).join(', ')})
          ON DELETE CASCADE
          NOT VALID
      `);
      await queryRunner.query(
        `ALTER TABLE public.user_sites VALIDATE CONSTRAINT "${constraint.name}"`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { name } of [...CONSTRAINTS].reverse()) {
      await queryRunner.query(
        `ALTER TABLE public.user_sites DROP CONSTRAINT IF EXISTS "${name}"`,
      );
    }
  }
}
