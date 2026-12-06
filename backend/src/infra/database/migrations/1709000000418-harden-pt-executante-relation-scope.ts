import { MigrationInterface, QueryRunner } from 'typeorm';

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

type RlsState = {
  rls_enabled: boolean | string;
  rls_forced: boolean | string;
  has_permissive_policy: boolean | string;
};

export class HardenPtExecutanteRelationScope1709000000418 implements MigrationInterface {
  name = 'HardenPtExecutanteRelationScope1709000000418';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [roleState] = (await queryRunner.query(`
      SELECT rolsuper OR rolbypassrls AS can_bypass_rls
      FROM pg_roles
      WHERE rolname = current_user
    `)) as Array<{ can_bypass_rls: boolean | string }>;
    if (!isTruthy(roleState?.can_bypass_rls)) {
      throw new Error(
        '0418 requires a migration role with BYPASSRLS or superuser access so its preflight can inspect every PT and executante row',
      );
    }

    const violations = (await queryRunner.query(`
      SELECT COUNT(*)::text AS invalid_count
      FROM public.pt_executantes link
      LEFT JOIN public.pts parent ON parent.id = link.pt_id
      LEFT JOIN public.users related ON related.id = link.user_id
      WHERE parent.id IS NULL
         OR related.id IS NULL
         OR parent.company_id IS DISTINCT FROM related.company_id
    `)) as Array<{ invalid_count: string }>;
    if (Number(violations[0]?.invalid_count ?? 0) > 0) {
      throw new Error(
        `0418 found ${violations[0].invalid_count} orphaned or cross-tenant PT executante links; repair them through an approved data remediation before retrying`,
      );
    }

    const [rlsState] = (await queryRunner.query(`
      SELECT
        relation.relrowsecurity AS rls_enabled,
        relation.relforcerowsecurity AS rls_forced,
        COALESCE(bool_or(policy.polpermissive AND policy.polcmd = '*'), false)
          AS has_permissive_policy
      FROM pg_class relation
      JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
      LEFT JOIN pg_policy policy ON policy.polrelid = relation.oid
      WHERE namespace.nspname = 'public'
        AND relation.relname = 'pt_executantes'
      GROUP BY relation.oid
    `)) as RlsState[];
    if (
      !rlsState ||
      !isTruthy(rlsState.rls_enabled) ||
      !isTruthy(rlsState.rls_forced) ||
      !isTruthy(rlsState.has_permissive_policy)
    ) {
      throw new Error(
        '0418 requires enabled and forced RLS plus an existing permissive policy on pt_executantes',
      );
    }

    await queryRunner.query(`
      DROP POLICY IF EXISTS "pt_executante_relation_scope_0418"
      ON public.pt_executantes
    `);
    await queryRunner.query(`
      CREATE POLICY "pt_executante_relation_scope_0418"
      ON public.pt_executantes
      AS RESTRICTIVE FOR ALL
      USING (
        EXISTS (
          SELECT 1 FROM public.pts parent
          WHERE parent.id = pt_executantes.pt_id
            AND (parent.company_id = current_company() OR is_super_admin() = true)
        )
        AND EXISTS (
          SELECT 1 FROM public.users related
          WHERE related.id = pt_executantes.user_id
            AND (related.company_id = current_company() OR is_super_admin() = true)
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.pts parent
          WHERE parent.id = pt_executantes.pt_id
            AND (parent.company_id = current_company() OR is_super_admin() = true)
        )
        AND EXISTS (
          SELECT 1 FROM public.users related
          WHERE related.id = pt_executantes.user_id
            AND (related.company_id = current_company() OR is_super_admin() = true)
        )
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP POLICY IF EXISTS "pt_executante_relation_scope_0418"
      ON public.pt_executantes
    `);
  }
}
