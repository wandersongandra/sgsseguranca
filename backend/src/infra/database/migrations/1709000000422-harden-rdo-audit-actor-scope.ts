import { MigrationInterface, QueryRunner } from 'typeorm';

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

type RlsState = {
  rls_enabled: boolean | string;
  rls_forced: boolean | string;
  has_select_policy: boolean | string;
  has_insert_policy: boolean | string;
};

export class HardenRdoAuditActorScope1709000000422 implements MigrationInterface {
  name = 'HardenRdoAuditActorScope1709000000422';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [roleState] = (await queryRunner.query(`
      SELECT rolsuper OR rolbypassrls AS can_bypass_rls
      FROM pg_roles
      WHERE rolname = current_user
    `)) as Array<{ can_bypass_rls: boolean | string }>;
    if (!isTruthy(roleState?.can_bypass_rls)) {
      throw new Error(
        '0422 requires a migration role with BYPASSRLS or superuser access so its preflight can inspect every RDO audit event',
      );
    }

    const violations = (await queryRunner.query(`
      SELECT COUNT(*)::text AS invalid_count
      FROM public.rdo_audit_events event
      LEFT JOIN public.rdos parent ON parent.id = event.rdo_id
      LEFT JOIN public.users actor ON actor.id = event.user_id
      WHERE parent.id IS NULL
         OR (event.user_id IS NOT NULL AND actor.id IS NULL)
    `)) as Array<{ invalid_count: string }>;
    if (Number(violations[0]?.invalid_count ?? 0) > 0) {
      throw new Error(
        `0422 found ${violations[0].invalid_count} orphaned RDO audit references; repair them through an approved data remediation before retrying`,
      );
    }

    const [rlsState] = (await queryRunner.query(`
      SELECT
        relation.relrowsecurity AS rls_enabled,
        relation.relforcerowsecurity AS rls_forced,
        COALESCE(bool_or(policy.polpermissive AND policy.polcmd = 'r'), false)
          AS has_select_policy,
        COALESCE(bool_or(policy.polpermissive AND policy.polcmd = 'a'), false)
          AS has_insert_policy
      FROM pg_class relation
      JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
      LEFT JOIN pg_policy policy ON policy.polrelid = relation.oid
      WHERE namespace.nspname = 'public'
        AND relation.relname = 'rdo_audit_events'
      GROUP BY relation.oid
    `)) as RlsState[];
    if (
      !rlsState ||
      !isTruthy(rlsState.rls_enabled) ||
      !isTruthy(rlsState.rls_forced) ||
      !isTruthy(rlsState.has_select_policy) ||
      !isTruthy(rlsState.has_insert_policy)
    ) {
      throw new Error(
        '0422 requires enabled and forced RLS plus permissive SELECT and INSERT policies on rdo_audit_events',
      );
    }

    await queryRunner.query(`
      DROP POLICY IF EXISTS "rdo_audit_actor_scope_0422"
      ON public.rdo_audit_events
    `);
    await queryRunner.query(`
      CREATE POLICY "rdo_audit_actor_scope_0422"
      ON public.rdo_audit_events
      AS RESTRICTIVE FOR ALL
      USING (
        EXISTS (
          SELECT 1 FROM public.rdos parent
          WHERE parent.id = rdo_audit_events.rdo_id
            AND (parent.company_id = current_company() OR is_super_admin() = true)
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.rdos parent
          WHERE parent.id = rdo_audit_events.rdo_id
            AND (parent.company_id = current_company() OR is_super_admin() = true)
        )
        AND (
          rdo_audit_events.user_id IS NULL
          OR EXISTS (
            SELECT 1 FROM public.users actor
            JOIN public.rdos parent ON parent.id = rdo_audit_events.rdo_id
            WHERE actor.id = rdo_audit_events.user_id
              AND actor.company_id = parent.company_id
          )
          OR is_super_admin() = true
        )
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP POLICY IF EXISTS "rdo_audit_actor_scope_0422"
      ON public.rdo_audit_events
    `);
  }
}
