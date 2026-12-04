import { MigrationInterface, QueryRunner } from 'typeorm';

type Preflight = Record<string, unknown>;

function truthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

/**
 * Expressão de isolamento da trilha forense. Sem cast: `company_id` e
 * `current_company()` são `uuid`, e o índice por empresa continua utilizável.
 */
const TENANT_EXPRESSION = `(
  company_id = public.current_company()
  OR public.is_super_admin() = true
)`;

/** Únicos eventos globais (sem empresa) que o runtime pode registrar. */
const GLOBAL_SECURITY_EVENT_TYPES = ['AUTH_BRUTE_FORCE_ACCOUNT_BLOCKED'];

/**
 * Corrige o isolamento de `forensic_trail_events`.
 *
 * 1. As policies da 0176/0179 deixavam qualquer sessão de empresa ler e gravar
 *    eventos globais (`company_id IS NULL`, módulo `security`). Passam a valer só
 *    a empresa corrente ou o acesso administrativo role-gated.
 * 2. `sgs_app` perde UPDATE, DELETE e TRUNCATE: a trilha é append-only também
 *    por privilégio, além do gatilho `TRG_forensic_trail_events_append_only`.
 * 3. O bloqueio por força bruta acontece antes do login, sem empresa, e não
 *    tinha policy que o aceitasse. Ele passa a gravar por duas funções
 *    SECURITY DEFINER mínimas, de `sgs_function_owner` (padrão da 0392), que só
 *    aceitam os tipos de `GLOBAL_SECURITY_EVENT_TYPES`. Assim o fluxo público
 *    não usa a conexão administrativa.
 */
export class HardenForensicTrailTenantIsolation1709000000428 implements MigrationInterface {
  name = 'HardenForensicTrailTenantIsolation1709000000428';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (queryRunner.connection.options.type !== 'postgres') {
      return;
    }

    const [preflight] = (await queryRunner.query(`
      /* 0428:preflight */
      SELECT
        current_user AS executor,
        (current_user = 'sgs_app' OR session_user = 'sgs_app') AS executor_is_app,
        COALESCE((SELECT rolsuper FROM pg_roles WHERE rolname = current_user), false) AS executor_is_superuser,
        COALESCE((SELECT rolcreaterole FROM pg_roles WHERE rolname = current_user), false) AS executor_can_createrole,
        to_regclass('public.forensic_trail_events') IS NOT NULL AS table_exists,
        (
          SELECT data_type FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'forensic_trail_events'
            AND column_name = 'company_id'
        ) AS company_id_type,
        (
          SELECT format_type(prorettype, NULL) FROM pg_proc
          WHERE oid = to_regprocedure('public.current_company()')
        ) AS current_company_type,
        COALESCE((
          SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
          WHERE oid = to_regclass('public.forensic_trail_events')
        ), false) AS rls_forced,
        EXISTS (
          SELECT 1 FROM pg_trigger
          WHERE tgrelid = to_regclass('public.forensic_trail_events')
            AND tgname = 'TRG_forensic_trail_events_append_only'
            AND tgenabled <> 'D'
        ) AS append_only_trigger,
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
        EXISTS (
          SELECT 1 FROM pg_roles
          WHERE rolname = 'sgs_function_owner'
            AND rolbypassrls AND NOT rolcanlogin AND NOT rolsuper
            AND NOT rolcreaterole AND NOT rolcreatedb
        ) AS function_owner_ok,
        CASE
          WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_function_owner')
           AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app')
            THEN pg_has_role('sgs_app', 'sgs_function_owner', 'MEMBER')
          ELSE false
        END AS runtime_is_function_owner_member,
        CASE
          WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_function_owner')
            THEN has_schema_privilege('sgs_function_owner', 'public', 'CREATE')
          ELSE false
        END AS function_owner_has_schema_create,
        EXISTS (
          SELECT 1
          FROM pg_auth_members AS am
          JOIN pg_roles AS granted ON granted.oid = am.roleid
          JOIN pg_roles AS member ON member.oid = am.member
          WHERE granted.rolname = 'sgs_function_owner'
            AND member.rolname = current_user
        ) AS executor_has_owner_membership
    `)) as Preflight[];

    const failures: string[] = [];
    const require = (condition: boolean, reason: string) => {
      if (!condition) failures.push(reason);
    };
    require(!truthy(
      preflight?.executor_is_app,
    ), 'executor must not be sgs_app');
    require(truthy(preflight?.executor_is_superuser) ||
      truthy(
        preflight?.executor_can_createrole,
      ), 'executor needs SUPERUSER or CREATEROLE');
    require(truthy(preflight?.table_exists), 'forensic_trail_events missing');
    require(preflight?.company_id_type === 'uuid', 'company_id is not uuid');
    require(preflight?.current_company_type ===
      'uuid', 'current_company() does not return uuid');
    require(truthy(preflight?.rls_forced), 'RLS is not enabled and forced');
    require(truthy(
      preflight?.append_only_trigger,
    ), 'append-only trigger missing or disabled');
    require(truthy(preflight?.runtime_role_exists) &&
      truthy(preflight?.bypass_role_exists) &&
      !truthy(
        preflight?.runtime_has_bypass,
      ), 'sgs_app must exist without sgs_rls_bypass membership');
    require(truthy(
      preflight?.is_super_admin_role_gated,
    ), 'is_super_admin() is not role-gated');
    require(truthy(preflight?.function_owner_ok) &&
      !truthy(
        preflight?.runtime_is_function_owner_member,
      ), 'sgs_function_owner contract (0392) is not in place');
    require(!truthy(
      preflight?.function_owner_has_schema_create,
    ), 'sgs_function_owner already has CREATE on public');
    require(truthy(preflight?.executor_is_superuser) ||
      !truthy(
        preflight?.executor_has_owner_membership,
      ), 'executor already holds a sgs_function_owner membership');
    if (failures.length > 0) {
      throw new Error(`0428 preflight failed: ${failures.join('; ')}`);
    }

    // 1. Policies: só a empresa corrente ou o acesso administrativo role-gated.
    for (const policy of [
      'tenant_isolation_policy',
      'rls_forensic_company_isolation',
      'forensic_trail_events_insert',
      'forensic_trail_events_select',
    ]) {
      await queryRunner.query(
        `DROP POLICY IF EXISTS "${policy}" ON public.forensic_trail_events`,
      );
    }
    await queryRunner.query(`
      CREATE POLICY "tenant_isolation_policy"
      ON public.forensic_trail_events
      AS PERMISSIVE
      FOR ALL
      USING ${TENANT_EXPRESSION}
      WITH CHECK ${TENANT_EXPRESSION}
    `);
    // Defesa em profundidade: nenhuma policy permissiva futura amplia o acesso.
    await queryRunner.query(`
      CREATE POLICY "rls_forensic_company_isolation"
      ON public.forensic_trail_events
      AS RESTRICTIVE
      FOR ALL
      USING ${TENANT_EXPRESSION}
      WITH CHECK ${TENANT_EXPRESSION}
    `);

    // 2. Append-only também por privilégio.
    await queryRunner.query(`
      REVOKE UPDATE, DELETE, TRUNCATE
      ON public.forensic_trail_events FROM sgs_app
    `);

    // 3. Funções para os eventos globais de autenticação.
    const executorIsSuperuser = truthy(preflight?.executor_is_superuser);
    if (!executorIsSuperuser) {
      await queryRunner.query(`
        GRANT sgs_function_owner TO CURRENT_USER
          WITH SET TRUE, INHERIT FALSE
      `);
    }
    await queryRunner.query(
      `GRANT CREATE ON SCHEMA public TO sgs_function_owner`,
    );

    await queryRunner.query(`
      GRANT SELECT (id, stream_key, stream_sequence, event_hash, company_id, module)
      ON public.forensic_trail_events TO sgs_function_owner
    `);
    await queryRunner.query(`
      GRANT INSERT (
        stream_key, stream_sequence, event_type, module, entity_id,
        company_id, user_id, request_id, ip, user_agent, metadata,
        previous_event_hash, event_hash, occurred_at
      )
      ON public.forensic_trail_events TO sgs_function_owner
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.forensic_global_security_stream_head(
        p_entity_id text
      )
      RETURNS TABLE (stream_sequence integer, event_hash text)
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = pg_catalog, public, pg_temp
      AS $$
        SELECT f.stream_sequence, f.event_hash::text
        FROM public.forensic_trail_events AS f
        WHERE p_entity_id ~ '^[a-f0-9]{64}$'
          AND f.stream_key = 'global:security:' || p_entity_id
          AND f.company_id IS NULL
          AND f.module = 'security'
        ORDER BY f.stream_sequence DESC
        LIMIT 1;
      $$
    `);

    const allowedTypes = GLOBAL_SECURITY_EVENT_TYPES.map(
      (type) => `'${type}'`,
    ).join(', ');
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.append_global_security_event(
        p_event_type text,
        p_entity_id text,
        p_stream_sequence integer,
        p_previous_event_hash text,
        p_event_hash text,
        p_request_id uuid,
        p_ip inet,
        p_user_agent text,
        p_metadata jsonb,
        p_occurred_at timestamp
      )
      RETURNS uuid
      LANGUAGE plpgsql
      VOLATILE
      SECURITY DEFINER
      SET search_path = pg_catalog, public, pg_temp
      AS $$
      DECLARE
        v_stream_key text;
        v_head_sequence integer;
        v_head_hash text;
        v_id uuid;
      BEGIN
        IF p_event_type IS NULL OR p_event_type NOT IN (${allowedTypes}) THEN
          RAISE EXCEPTION 'global security event type not allowed'
            USING ERRCODE = '22023';
        END IF;
        IF p_entity_id IS NULL OR p_entity_id !~ '^[a-f0-9]{64}$' THEN
          RAISE EXCEPTION 'invalid global security entity id'
            USING ERRCODE = '22023';
        END IF;
        IF p_event_hash IS NULL OR p_event_hash !~ '^[a-f0-9]{64}$'
           OR (p_previous_event_hash IS NOT NULL
               AND p_previous_event_hash !~ '^[a-f0-9]{64}$') THEN
          RAISE EXCEPTION 'invalid forensic hash' USING ERRCODE = '22023';
        END IF;
        IF p_occurred_at IS NULL
           OR length(COALESCE(p_user_agent, '')) > 1024
           OR (p_metadata IS NOT NULL
               AND (jsonb_typeof(p_metadata) <> 'object'
                    OR pg_column_size(p_metadata) > 4096)) THEN
          RAISE EXCEPTION 'invalid global security event payload'
            USING ERRCODE = '22023';
        END IF;

        v_stream_key := 'global:security:' || p_entity_id;
        PERFORM pg_advisory_xact_lock(hashtext(v_stream_key));

        SELECT f.stream_sequence, f.event_hash
          INTO v_head_sequence, v_head_hash
        FROM public.forensic_trail_events AS f
        WHERE f.stream_key = v_stream_key
        ORDER BY f.stream_sequence DESC
        LIMIT 1;

        IF p_stream_sequence IS DISTINCT FROM COALESCE(v_head_sequence, 0) + 1
           OR p_previous_event_hash IS DISTINCT FROM v_head_hash THEN
          RAISE EXCEPTION 'forensic stream head changed'
            USING ERRCODE = '40001';
        END IF;

        INSERT INTO public.forensic_trail_events (
          stream_key, stream_sequence, event_type, module, entity_id,
          company_id, user_id, request_id, ip, user_agent, metadata,
          previous_event_hash, event_hash, occurred_at
        )
        VALUES (
          v_stream_key, p_stream_sequence, p_event_type, 'security', p_entity_id,
          NULL, NULL, p_request_id, p_ip, p_user_agent, p_metadata,
          p_previous_event_hash, p_event_hash, p_occurred_at
        )
        RETURNING id INTO v_id;

        RETURN v_id;
      END;
      $$
    `);

    const signatures = [
      'public.forensic_global_security_stream_head(text)',
      'public.append_global_security_event(text, text, integer, text, text, uuid, inet, text, jsonb, timestamp without time zone)',
    ];
    for (const signature of signatures) {
      // Revoga antes da troca de dono, enquanto o executor ainda é o owner.
      await queryRunner.query(
        `REVOKE EXECUTE ON FUNCTION ${signature} FROM PUBLIC`,
      );
      await queryRunner.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_admin') THEN
            EXECUTE 'REVOKE EXECUTE ON FUNCTION ${signature} FROM sgs_admin';
          END IF;
        END $$
      `);
      await queryRunner.query(
        `GRANT EXECUTE ON FUNCTION ${signature} TO sgs_app`,
      );
      await queryRunner.query(
        `ALTER FUNCTION ${signature} OWNER TO sgs_function_owner`,
      );
    }

    await queryRunner.query(
      `REVOKE CREATE ON SCHEMA public FROM sgs_function_owner`,
    );
    if (!executorIsSuperuser) {
      await queryRunner.query(`REVOKE sgs_function_owner FROM CURRENT_USER`);
    }

    const [postcheck] = (await queryRunner.query(`
      /* 0428:postcheck */
      SELECT
        (
          SELECT count(*) FROM pg_proc AS p
          JOIN pg_roles AS r ON r.oid = p.proowner
          WHERE p.oid IN (
            to_regprocedure('public.forensic_global_security_stream_head(text)'),
            to_regprocedure('${signatures[1]}')
          )
            AND r.rolname = 'sgs_function_owner'
            AND p.prosecdef
            AND array_to_string(p.proconfig, ',') LIKE '%search_path=pg_catalog, public, pg_temp%'
        )::int AS hardened_functions,
        has_schema_privilege('sgs_function_owner', 'public', 'CREATE') AS owner_has_schema_create,
        has_table_privilege('sgs_app', 'public.forensic_trail_events', 'UPDATE')
          OR has_table_privilege('sgs_app', 'public.forensic_trail_events', 'DELETE')
          OR has_table_privilege('sgs_app', 'public.forensic_trail_events', 'TRUNCATE')
          AS runtime_can_mutate,
        has_function_privilege('public', '${signatures[1]}', 'EXECUTE') AS public_can_append,
        (
          SELECT count(*) FROM pg_policies
          WHERE schemaname = 'public' AND tablename = 'forensic_trail_events'
        )::int AS policy_count
    `)) as Preflight[];

    if (
      Number(postcheck?.hardened_functions) !== 2 ||
      truthy(postcheck?.owner_has_schema_create) ||
      truthy(postcheck?.runtime_can_mutate) ||
      truthy(postcheck?.public_can_append) ||
      Number(postcheck?.policy_count) !== 2
    ) {
      throw new Error('0428 final contract failed');
    }
  }

  public async down(): Promise<void> {
    // Intencionalmente não reverte: restaurar as policies anteriores reabriria
    // a leitura de eventos globais por qualquer empresa.
  }
}
