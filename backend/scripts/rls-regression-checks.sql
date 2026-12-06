-- Regressão de RLS das migrations 0428 (forensic_trail_events) e 0429 (inspections).
--
-- Roda contra o banco reconstruído pelas migrations, conectado como superusuário
-- (só para semear linhas sem depender do resto do schema). Toda verificação de
-- acesso é feita como `sgs_app`, o papel do runtime. Tudo acontece numa única
-- transação desfeita no fim: o banco não muda.
--
-- Qualquer verificação que falhe levanta exceção; com ON_ERROR_STOP o psql sai
-- com código diferente de zero e o step do CI reprova.

\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Sementes sintéticas como superusuário. Os relacionamentos existem para que
-- uma violação de tenant não seja confundida com falha de chave estrangeira.
-- ---------------------------------------------------------------------------

INSERT INTO public.companies (id, razao_social, cnpj, endereco, responsavel)
VALUES
  ('00000000-0000-4000-8000-00000000000a', 'RLS Synthetic A', '00000000000001', 'QA fixture', 'QA fixture'),
  ('00000000-0000-4000-8000-00000000000b', 'RLS Synthetic B', '00000000000002', 'QA fixture', 'QA fixture');

INSERT INTO public.profiles (id, nome, permissoes)
VALUES ('00000000-0000-4000-8000-00000000000c', 'RLS synthetic profile', '{}'::jsonb);

INSERT INTO public.sites (id, nome, company_id)
VALUES
  ('00000000-0000-4000-8000-0000000000a1', 'RLS Synthetic Site A', '00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000000b1', 'RLS Synthetic Site B', '00000000-0000-4000-8000-00000000000b');

INSERT INTO public.users (id, nome, company_id, site_id, profile_id)
VALUES
  ('00000000-0000-4000-8000-0000000000a2', 'RLS Synthetic User A', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-00000000000c'),
  ('00000000-0000-4000-8000-0000000000b2', 'RLS Synthetic User B', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-00000000000c');

INSERT INTO public.forensic_trail_events (
  stream_key, stream_sequence, event_type, module, entity_id,
  company_id, event_hash, occurred_at
) VALUES
  -- Linha global antiga (bloqueio de login): nenhuma empresa pode vê-la.
  ('global:auth:rls-regression', 1, 'LOGIN_FAILED', 'auth', 'rls-regression',
   NULL, repeat('0', 64), now()::timestamp),
  ('00000000-0000-4000-8000-00000000000a:auth:rls-regression', 1, 'RLS_TEST',
   'auth', 'rls-regression', '00000000-0000-4000-8000-00000000000a',
   repeat('a', 64), now()::timestamp),
  ('00000000-0000-4000-8000-00000000000b:auth:rls-regression', 1, 'RLS_TEST',
   'auth', 'rls-regression', '00000000-0000-4000-8000-00000000000b',
   repeat('b', 64), now()::timestamp);

INSERT INTO public.inspections (
  id, company_id, site_id, setor_area, tipo_inspecao, data_inspecao,
  horario, responsavel_id
) VALUES
  ('00000000-0000-4000-8000-0000000001aa', '00000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000a1', 'rls', 'rls', current_date, '08:00',
   '00000000-0000-4000-8000-0000000000a2'),
  ('00000000-0000-4000-8000-0000000001bb', '00000000-0000-4000-8000-00000000000b',
   '00000000-0000-4000-8000-0000000000b1', 'rls', 'rls', current_date, '08:00',
   '00000000-0000-4000-8000-0000000000b2');

-- ---------------------------------------------------------------------------
-- Daqui em diante: papel do runtime, sem contexto de empresa.
-- ---------------------------------------------------------------------------
SET LOCAL ROLE sgs_app;

DO $$
BEGIN
  IF current_user <> 'sgs_app' OR public.is_super_admin() THEN
    RAISE EXCEPTION 'regressão RLS: esperado sgs_app sem super admin, obtido %', current_user;
  END IF;
  IF (SELECT count(*) FROM public.forensic_trail_events) <> 0 THEN
    RAISE EXCEPTION 'regressão RLS: sem empresa no contexto, forensic_trail_events devolveu linhas';
  END IF;
  IF (SELECT count(*) FROM public.inspections) <> 0 THEN
    RAISE EXCEPTION 'regressão RLS: sem empresa no contexto, inspections devolveu linhas';
  END IF;
END
$$;

-- Empresa A, escopo de todas as obras.
SELECT set_config('app.current_company_id', '00000000-0000-4000-8000-00000000000a', true);
SELECT set_config('app.current_site_scope', 'all', true);

-- ---------------------------------------------------------------------------
-- forensic_trail_events (0428)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF (SELECT count(*) FROM public.forensic_trail_events WHERE company_id IS NULL) <> 0 THEN
    RAISE EXCEPTION 'regressão RLS: empresa A lê eventos forenses globais';
  END IF;
  IF (SELECT count(*) FROM public.forensic_trail_events
       WHERE company_id = '00000000-0000-4000-8000-00000000000b') <> 0 THEN
    RAISE EXCEPTION 'regressão RLS: empresa A lê eventos forenses da empresa B';
  END IF;
  IF (SELECT count(*) FROM public.forensic_trail_events
       WHERE company_id = '00000000-0000-4000-8000-00000000000a') <> 1 THEN
    RAISE EXCEPTION 'regressão RLS: empresa A não lê o próprio evento forense';
  END IF;
END
$$;

DO $$
BEGIN
  BEGIN
    UPDATE public.forensic_trail_events SET event_type = 'ADULTERADO';
    RAISE EXCEPTION 'regressão RLS: sgs_app conseguiu UPDATE em forensic_trail_events';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    DELETE FROM public.forensic_trail_events;
    RAISE EXCEPTION 'regressão RLS: sgs_app conseguiu DELETE em forensic_trail_events';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    TRUNCATE public.forensic_trail_events;
    RAISE EXCEPTION 'regressão RLS: sgs_app conseguiu TRUNCATE em forensic_trail_events';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Linha sem empresa gravada direto pelo runtime: a policy recusa.
  BEGIN
    INSERT INTO public.forensic_trail_events (
      stream_key, stream_sequence, event_type, module, entity_id,
      company_id, event_hash, occurred_at
    ) VALUES (
      'global:auth:rls-direct', 1, 'LOGIN_FAILED', 'auth', 'rls-direct',
      NULL, repeat('c', 64), now()::timestamp
    );
    RAISE EXCEPTION 'regressão RLS: sgs_app gravou evento forense sem empresa direto na tabela';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Linha de outra empresa: a policy recusa.
  BEGIN
    INSERT INTO public.forensic_trail_events (
      stream_key, stream_sequence, event_type, module, entity_id,
      company_id, event_hash, occurred_at
    ) VALUES (
      '00000000-0000-4000-8000-00000000000b:auth:rls-cross', 1, 'RLS_TEST',
      'auth', 'rls-cross', '00000000-0000-4000-8000-00000000000b',
      repeat('d', 64), now()::timestamp
    );
    RAISE EXCEPTION 'regressão RLS: empresa A gravou evento forense na empresa B';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;

-- Evento global de segurança só pelas funções restritas.
DO $$
DECLARE
  v_entity text := encode(sha256(convert_to('rls-regression-entity', 'UTF8')), 'hex');
  v_hash text := encode(sha256(convert_to('rls-regression-hash', 'UTF8')), 'hex');
  v_head record;
BEGIN
  IF EXISTS (SELECT 1 FROM public.forensic_global_security_stream_head(v_entity)) THEN
    RAISE EXCEPTION 'regressão RLS: cadeia global nova já tem cabeça';
  END IF;

  PERFORM public.append_global_security_event(
    'AUTH_BRUTE_FORCE_ACCOUNT_BLOCKED', v_entity, 1, NULL, v_hash,
    NULL, NULL, NULL, '{"subject":"cpf"}'::jsonb, now()::timestamp
  );

  SELECT * INTO v_head FROM public.forensic_global_security_stream_head(v_entity);
  IF v_head.stream_sequence IS DISTINCT FROM 1 OR v_head.event_hash IS DISTINCT FROM v_hash THEN
    RAISE EXCEPTION 'regressão RLS: evento global não foi gravado pela função';
  END IF;

  -- Gravado, mas continua invisível para a empresa.
  IF EXISTS (SELECT 1 FROM public.forensic_trail_events
              WHERE stream_key = 'global:security:' || v_entity) THEN
    RAISE EXCEPTION 'regressão RLS: evento global gravado ficou visível para a empresa';
  END IF;

  -- Tipo fora da lista aprovada.
  BEGIN
    PERFORM public.append_global_security_event(
      'LOGIN_FAILED', v_entity, 2, v_hash, v_hash,
      NULL, NULL, NULL, NULL, now()::timestamp
    );
    RAISE EXCEPTION 'regressão RLS: função aceitou tipo de evento não aprovado';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- Sequência que não continua a cadeia.
  BEGIN
    PERFORM public.append_global_security_event(
      'AUTH_BRUTE_FORCE_ACCOUNT_BLOCKED', v_entity, 1, NULL, v_hash,
      NULL, NULL, NULL, NULL, now()::timestamp
    );
    RAISE EXCEPTION 'regressão RLS: função aceitou sequência repetida';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;

  -- Entidade fora do formato (não é hash de 64 hex).
  IF EXISTS (SELECT 1 FROM public.forensic_global_security_stream_head('qualquer-coisa')) THEN
    RAISE EXCEPTION 'regressão RLS: leitura da cadeia aceitou entidade fora do formato';
  END IF;
  BEGIN
    PERFORM public.append_global_security_event(
      'AUTH_BRUTE_FORCE_ACCOUNT_BLOCKED', 'qualquer-coisa', 1, NULL, v_hash,
      NULL, NULL, NULL, NULL, now()::timestamp
    );
    RAISE EXCEPTION 'regressão RLS: função aceitou entidade fora do formato';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END
$$;

-- ---------------------------------------------------------------------------
-- inspections (0429)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_rows integer;
BEGIN
  IF (SELECT count(*) FROM public.inspections
       WHERE id = '00000000-0000-4000-8000-0000000001aa') <> 1 THEN
    RAISE EXCEPTION 'regressão RLS: empresa A não lê a própria inspeção (policy permissiva ausente)';
  END IF;
  IF (SELECT count(*) FROM public.inspections
       WHERE company_id = '00000000-0000-4000-8000-00000000000b') <> 0 THEN
    RAISE EXCEPTION 'regressão RLS: empresa A lê inspeções da empresa B';
  END IF;

  UPDATE public.inspections SET setor_area = 'rls-ok'
   WHERE id = '00000000-0000-4000-8000-0000000001aa';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'regressão RLS: empresa A não altera a própria inspeção';
  END IF;

  UPDATE public.inspections SET setor_area = 'invasao'
   WHERE id = '00000000-0000-4000-8000-0000000001bb';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'regressão RLS: empresa A alterou inspeção da empresa B';
  END IF;

  BEGIN
    UPDATE public.inspections
       SET company_id = '00000000-0000-4000-8000-00000000000b'
     WHERE id = '00000000-0000-4000-8000-0000000001aa';
    RAISE EXCEPTION 'regressão RLS: empresa A moveu inspeção para a empresa B';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    INSERT INTO public.inspections (
      company_id, site_id, setor_area, tipo_inspecao, data_inspecao,
      horario, responsavel_id
    ) VALUES (
      '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000b1',
      'rls', 'rls', current_date, '08:00', '00000000-0000-4000-8000-0000000000b2'
    );
    RAISE EXCEPTION 'regressão RLS: empresa A criou inspeção na empresa B';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;

-- Empresa A restrita a uma obra que não é a da inspeção: a policy de obra corta.
SELECT set_config('app.current_site_scope', 'single', true);
SELECT set_config('app.current_site_ids', '00000000-0000-4000-8000-0000000000f1', true);

DO $$
BEGIN
  IF (SELECT count(*) FROM public.inspections) <> 0 THEN
    RAISE EXCEPTION 'regressão RLS: escopo de obra não restringe inspections';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Super admin: decide o papel, não a variável de sessão.
-- ---------------------------------------------------------------------------
SELECT set_config('app.is_super_admin', 'true', true);
SELECT set_config('app.current_site_scope', 'all', true);

-- sgs_app que se declara super admin continua preso à própria empresa.
DO $$
BEGIN
  IF public.is_super_admin() THEN
    RAISE EXCEPTION 'regressão RLS: sgs_app virou super admin pela variável de sessão';
  END IF;
  IF (SELECT count(*) FROM public.inspections
       WHERE company_id = '00000000-0000-4000-8000-00000000000b') <> 0 THEN
    RAISE EXCEPTION 'regressão RLS: sgs_app com flag de super admin lê inspeções da empresa B';
  END IF;
  IF (SELECT count(*) FROM public.forensic_trail_events WHERE company_id IS NULL) <> 0 THEN
    RAISE EXCEPTION 'regressão RLS: sgs_app com flag de super admin lê eventos forenses globais';
  END IF;
END
$$;

-- Super admin de verdade (sgs_admin, membro de sgs_rls_bypass), sem empresa.
RESET ROLE;
SET LOCAL ROLE sgs_admin;
SELECT set_config('app.current_company_id', '', true);

DO $$
DECLARE
  v_entity text := encode(sha256(convert_to('rls-regression-entity', 'UTF8')), 'hex');
  v_rows integer;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'regressão RLS: sgs_admin com a flag não é super admin';
  END IF;
  IF (SELECT count(*) FROM public.inspections
       WHERE id IN ('00000000-0000-4000-8000-0000000001aa',
                    '00000000-0000-4000-8000-0000000001bb')) <> 2 THEN
    RAISE EXCEPTION 'regressão RLS: super admin não lê as inspeções das duas empresas';
  END IF;

  UPDATE public.inspections SET setor_area = 'super-admin'
   WHERE id = '00000000-0000-4000-8000-0000000001bb';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'regressão RLS: super admin não altera inspeção de outra empresa';
  END IF;

  -- O evento global gravado pela função existe (company_id NULL) e é legível
  -- só por quem tem o papel de bypass.
  IF (SELECT count(*) FROM public.forensic_trail_events
       WHERE stream_key = 'global:security:' || v_entity
         AND company_id IS NULL) <> 1 THEN
    RAISE EXCEPTION 'regressão RLS: evento global não está gravado sem empresa';
  END IF;
END
$$;

RESET ROLE;
ROLLBACK;

\echo 'RLS regression checks: OK'
