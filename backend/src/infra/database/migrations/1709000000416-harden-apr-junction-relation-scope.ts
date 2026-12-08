import { MigrationInterface, QueryRunner } from 'typeorm';

const APR_JUNCTIONS = [
  {
    table: 'apr_activities',
    relationColumn: 'activity_id',
    target: 'activities',
  },
  { table: 'apr_participants', relationColumn: 'user_id', target: 'users' },
  { table: 'apr_risks', relationColumn: 'risk_id', target: 'risks' },
  { table: 'apr_epis', relationColumn: 'epi_id', target: 'epis' },
  { table: 'apr_tools', relationColumn: 'tool_id', target: 'tools' },
  { table: 'apr_machines', relationColumn: 'machine_id', target: 'machines' },
] as const;

type RlsState = {
  table_name: string;
  rls_enabled: boolean | string;
  rls_forced: boolean | string;
  has_permissive_policy: boolean | string;
};

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

export class HardenAprJunctionRelationScope1709000000416 implements MigrationInterface {
  name = 'HardenAprJunctionRelationScope1709000000416';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [roleState] = (await queryRunner.query(`
      SELECT rolsuper OR rolbypassrls AS can_bypass_rls
      FROM pg_roles
      WHERE rolname = current_user
    `)) as Array<{ can_bypass_rls: boolean | string }>;
    if (!isTruthy(roleState?.can_bypass_rls)) {
      throw new Error(
        '0416 requires a migration role with BYPASSRLS or superuser access so its preflight can inspect every APR junction and target row',
      );
    }

    const unionChecks = APR_JUNCTIONS.map(
      ({ table, relationColumn, target }) => `
        SELECT '${table}' AS relation_name
        FROM public."${table}" link
        LEFT JOIN public.aprs parent ON parent.id = link.apr_id
        LEFT JOIN public."${target}" related
          ON related.id = link."${relationColumn}"
        WHERE parent.id IS NULL
           OR related.id IS NULL
           OR parent.company_id IS DISTINCT FROM related.company_id
      `,
    ).join('\nUNION ALL\n');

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
        `0416 found orphaned or cross-tenant APR junction references (${summary}); repair them through an approved data remediation before retrying`,
      );
    }

    const rlsStates = (await queryRunner.query(
      `
        SELECT
          relation.relname AS table_name,
          relation.relrowsecurity AS rls_enabled,
          relation.relforcerowsecurity AS rls_forced,
          COALESCE(bool_or(policy.polpermissive AND policy.polcmd = '*'), false)
            AS has_permissive_policy
        FROM pg_class relation
        JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
        LEFT JOIN pg_policy policy ON policy.polrelid = relation.oid
        WHERE namespace.nspname = 'public'
          AND relation.relname = ANY($1::text[])
        GROUP BY relation.oid
      `,
      [APR_JUNCTIONS.map(({ table }) => table)],
    )) as RlsState[];
    const stateByTable = new Map(
      rlsStates.map((state) => [state.table_name, state]),
    );

    for (const { table } of APR_JUNCTIONS) {
      const state = stateByTable.get(table);
      if (
        !state ||
        !isTruthy(state.rls_enabled) ||
        !isTruthy(state.rls_forced) ||
        !isTruthy(state.has_permissive_policy)
      ) {
        throw new Error(
          `0416 requires enabled and forced RLS plus an existing permissive policy on ${table}`,
        );
      }
    }

    for (const { table, relationColumn, target } of APR_JUNCTIONS) {
      await queryRunner.query(`
        DROP POLICY IF EXISTS "apr_related_entity_scope_0416"
        ON public."${table}"
      `);
      await queryRunner.query(`
        CREATE POLICY "apr_related_entity_scope_0416"
        ON public."${table}"
        AS RESTRICTIVE FOR ALL
        USING (
          EXISTS (
            SELECT 1 FROM public.aprs parent
            WHERE parent.id = "${table}".apr_id
              AND (parent.company_id = current_company() OR is_super_admin() = true)
          )
          AND EXISTS (
            SELECT 1 FROM public."${target}" related
            WHERE related.id = "${table}"."${relationColumn}"
              AND (related.company_id = current_company() OR is_super_admin() = true)
          )
        )
        WITH CHECK (
          EXISTS (
            SELECT 1 FROM public.aprs parent
            WHERE parent.id = "${table}".apr_id
              AND (parent.company_id = current_company() OR is_super_admin() = true)
          )
          AND EXISTS (
            SELECT 1 FROM public."${target}" related
            WHERE related.id = "${table}"."${relationColumn}"
              AND (related.company_id = current_company() OR is_super_admin() = true)
          )
        )
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { table } of [...APR_JUNCTIONS].reverse()) {
      await queryRunner.query(`
        DROP POLICY IF EXISTS "apr_related_entity_scope_0416"
        ON public."${table}"
      `);
    }
  }
}
