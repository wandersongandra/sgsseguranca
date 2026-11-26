import { MigrationInterface, QueryRunner } from 'typeorm';

type EpisRlsPreflight = {
  runtime_role_exists: boolean | string;
  bypass_role_exists: boolean | string;
  runtime_has_bypass: boolean | string;
  is_super_admin_role_gated: boolean | string;
  epis_table_exists: boolean | string;
  epis_policy_exists: boolean | string;
};

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

/**
 * A migration 0315 recriou `tenant_isolation_policy` em `epis` aceitando
 * `current_setting('app.is_super_admin', true) = 'true'` como autoridade
 * cross-tenant. Essa GUC é customizada e mutável pela própria sessão do
 * runtime, então ela sozinha não é autorização. As demais tabelas já foram
 * movidas para `is_super_admin()` (0364/0397 companies, 0395 fotográficos,
 * 0410 user_sites, 0422 rdo_audit_events); `epis` ficou de fora.
 *
 * Esta migration usa `current_company()` (que devolve NULL quando o contexto
 * de tenant está vazio, em vez de lançar erro no cast `''::uuid`) e a função
 * `is_super_admin()` com role gate.
 *
 * ATENÇÃO: depois dela, a conexão de runtime (`sgs_app`) deixa de ler `epis`
 * de outros tenants. Operações cross-tenant sobre `epis` devem usar
 * `PrivilegedDbService`. Nenhum caminho do runtime que dependa disso foi
 * encontrado na auditoria (ver `backend/docs/database-audit-2026-11.md`, F4).
 *
 * Pré-requisito (mesmo da 0410): `sgs_app` já sem membership em
 * `sgs_rls_bypass` (migration 0361) e `is_super_admin()` com o role gate
 * antes da leitura da GUC.
 */
export class HardenEpisRlsRoleGate1709000000423 implements MigrationInterface {
  name = 'HardenEpisRlsRoleGate1709000000423';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const driver = queryRunner.connection?.options?.type;
    if (driver === 'sqlite' || driver === 'better-sqlite3') {
      return;
    }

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
        END AS is_super_admin_role_gated,
        to_regclass('public.epis') IS NOT NULL AS epis_table_exists,
        EXISTS (
          SELECT 1
          FROM pg_policies
          WHERE schemaname = 'public'
            AND tablename = 'epis'
            AND policyname = 'tenant_isolation_policy'
        ) AS epis_policy_exists
    `)) as EpisRlsPreflight[];

    if (
      !isTruthy(preflight?.runtime_role_exists) ||
      !isTruthy(preflight?.bypass_role_exists) ||
      isTruthy(preflight?.runtime_has_bypass) ||
      !isTruthy(preflight?.is_super_admin_role_gated)
    ) {
      throw new Error(
        '0423 requires sgs_app without sgs_rls_bypass membership and a role-gated public.is_super_admin() function',
      );
    }

    // Falha fechado em vez de pular: uma `epis` sem a policy esperada é um
    // estado de RLS que ninguém revisou, não algo a ignorar em silêncio.
    if (
      !isTruthy(preflight?.epis_table_exists) ||
      !isTruthy(preflight?.epis_policy_exists)
    ) {
      throw new Error(
        '0423 requires public.epis with the tenant_isolation_policy policy',
      );
    }

    // ALTER POLICY preserva os roles-alvo e o comando (FOR ALL) da policy
    // criada na 0315.
    await queryRunner.query(`
      ALTER POLICY "tenant_isolation_policy" ON public."epis"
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
    // Mantém a policy com role gate no rollback; restaurar a GUC como
    // autoridade global reabriria o finding que esta migration fecha.
  }
}
