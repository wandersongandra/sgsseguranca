import { MigrationInterface, QueryRunner } from 'typeorm';

type Preflight = Record<string, unknown>;

function truthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

/** Sem cast: `company_id` e `current_company()` são `uuid`. */
const TENANT_EXPRESSION = `(
  company_id = public.current_company()
  OR public.is_super_admin() = true
)`;

/**
 * A 0387 deixou `inspections` só com a policy RESTRICTIVE de obra. Sem nenhuma
 * policy PERMISSIVE, o PostgreSQL nega toda linha: ninguém lia nem gravava
 * inspeções. Esta migration cria a policy permissiva de empresa, no mesmo
 * padrão das demais tabelas; a restritiva de obra continua valendo por cima
 * (ela já admite `is_super_admin()`).
 */
export class AddInspectionsTenantPermissivePolicy1709000000429 implements MigrationInterface {
  name = 'AddInspectionsTenantPermissivePolicy1709000000429';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type !== 'postgres') {
      return;
    }

    const [preflight] = (await queryRunner.query(`
      /* 0429:preflight */
      SELECT
        to_regclass('public.inspections') IS NOT NULL AS table_exists,
        (
          SELECT data_type FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'inspections'
            AND column_name = 'company_id'
        ) AS company_id_type,
        (
          SELECT format_type(prorettype, NULL) FROM pg_proc
          WHERE oid = to_regprocedure('public.current_company()')
        ) AS current_company_type,
        COALESCE((
          SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
          WHERE oid = to_regclass('public.inspections')
        ), false) AS rls_forced,
        EXISTS (
          SELECT 1 FROM pg_policies
          WHERE schemaname = 'public'
            AND tablename = 'inspections'
            AND policyname = 'site_scope_isolation_policy'
            AND permissive = 'RESTRICTIVE'
            AND qual LIKE '%is_super_admin()%'
            AND with_check LIKE '%is_super_admin()%'
        ) AS site_policy_admits_super_admin,
        CASE
          WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app')
           AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_rls_bypass')
            THEN pg_has_role('sgs_app', 'sgs_rls_bypass', 'MEMBER')
          ELSE true
        END AS runtime_has_bypass
    `)) as Preflight[];

    const failures: string[] = [];
    if (!truthy(preflight?.table_exists)) failures.push('inspections missing');
    if (preflight?.company_id_type !== 'uuid') {
      failures.push('company_id is not uuid');
    }
    if (preflight?.current_company_type !== 'uuid') {
      failures.push('current_company() does not return uuid');
    }
    if (!truthy(preflight?.rls_forced)) {
      failures.push('RLS is not enabled and forced');
    }
    if (!truthy(preflight?.site_policy_admits_super_admin)) {
      failures.push(
        'site_scope_isolation_policy does not admit is_super_admin()',
      );
    }
    if (truthy(preflight?.runtime_has_bypass)) {
      failures.push('sgs_app must exist without sgs_rls_bypass membership');
    }
    if (failures.length > 0) {
      throw new Error(`0429 preflight failed: ${failures.join('; ')}`);
    }

    await queryRunner.query(
      `DROP POLICY IF EXISTS "tenant_isolation_policy" ON public.inspections`,
    );
    await queryRunner.query(`
      CREATE POLICY "tenant_isolation_policy"
      ON public.inspections
      AS PERMISSIVE
      FOR ALL
      USING ${TENANT_EXPRESSION}
      WITH CHECK ${TENANT_EXPRESSION}
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type !== 'postgres') {
      return;
    }
    // Volta ao estado da 0387: nega tudo, mas não abre acesso entre empresas.
    await queryRunner.query(
      `DROP POLICY IF EXISTS "tenant_isolation_policy" ON public.inspections`,
    );
  }
}
