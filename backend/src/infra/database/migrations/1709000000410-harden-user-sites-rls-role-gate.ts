import { MigrationInterface, QueryRunner } from 'typeorm';

type RoleGatePreflight = {
  runtime_role_exists: boolean | string;
  bypass_role_exists: boolean | string;
  runtime_has_bypass: boolean | string;
  is_super_admin_role_gated: boolean | string;
};

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

/**
 * Remove custom session GUCs as an independent cross-tenant authority from
 * the user-to-site junction policy.
 */
export class HardenUserSitesRlsRoleGate1709000000410 implements MigrationInterface {
  name = 'HardenUserSitesRlsRoleGate1709000000410';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [preflight] = (await queryRunner.query(`
      SELECT
        EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app') AS runtime_role_exists,
        EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_rls_bypass') AS bypass_role_exists,
        CASE
          WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app')
           AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_rls_bypass')
            THEN pg_has_role('sgs_app', 'sgs_rls_bypass', 'MEMBER')
          ELSE false
        END AS runtime_has_bypass,
        CASE
          WHEN to_regprocedure('public.is_super_admin()') IS NOT NULL THEN (
            WITH function_source AS (
              SELECT lower(regexp_replace(
                pg_get_functiondef(to_regprocedure('public.is_super_admin()')),
                '[[:space:]]+', ' ', 'g'
              )) AS definition
            ), gate_positions AS (
              SELECT
                strpos(definition,
                  'if not pg_has_role(current_user, ''sgs_rls_bypass'', ''member'') then'
                ) AS role_gate,
                strpos(definition, 'return false;') AS deny_return,
                strpos(definition, 'end if;') AS role_gate_end,
                strpos(definition, 'current_setting(') AS session_flag
              FROM function_source
            )
            SELECT role_gate > 0
              AND deny_return > role_gate
              AND role_gate_end > deny_return
              AND session_flag > role_gate_end
            FROM gate_positions
          )
          ELSE false
        END AS is_super_admin_role_gated
    `)) as RoleGatePreflight[];

    if (
      !isTruthy(preflight?.runtime_role_exists) ||
      !isTruthy(preflight?.bypass_role_exists) ||
      isTruthy(preflight?.runtime_has_bypass) ||
      !isTruthy(preflight?.is_super_admin_role_gated)
    ) {
      throw new Error(
        '0410 requires sgs_app without sgs_rls_bypass membership and a role-gated public.is_super_admin() function',
      );
    }

    await queryRunner.query(`
      ALTER POLICY "tenant_isolation_policy" ON public."user_sites"
        USING (
          company_id = public.current_company()
          OR public.is_super_admin() = true
        )
        WITH CHECK (
          company_id = public.current_company()
          OR public.is_super_admin() = true
        )
    `);
  }

  public async down(): Promise<void> {
    // Keep the role-gated policy during rollback; restoring GUC authority is unsafe.
  }
}
