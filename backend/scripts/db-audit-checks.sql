-- =============================================================================
-- SGS — Verificações de auditoria de banco (SOMENTE LEITURA)
-- =============================================================================
-- Todas as consultas abaixo são SELECT. Nenhuma altera dados ou estrutura.
-- A transação READ ONLY impede escrita SQL, mas a validação SGS deve ocorrer
-- somente em ambiente isolado de QA autorizado; nunca use produção como alvo.
--
-- Uso:
--   psql "$DATABASE_URL" -f backend/scripts/db-audit-checks.sql
--
-- Interpretação: qualquer bloco que retorne linhas indica algo a investigar.
-- Blocos vazios são o resultado esperado.
--
-- Sem um banco QA ativo, a execução de verificações dependentes de dados fica
-- BLOQUEADA; um schema local vazio não comprova integridade dos dados remotos.
-- =============================================================================

\pset border 2
\timing on
\set ON_ERROR_STOP on

BEGIN READ ONLY;

-- =============================================================================
-- 1. INTEGRIDADE REFERENCIAL — registros órfãos
-- =============================================================================
-- FKs existem na maior parte do schema, mas colunas de vínculo sem constraint
-- (ou com ON DELETE SET NULL) podem deixar referências apontando para o nada.

\echo '=== 1.1 activities sem empresa correspondente ==='
SELECT count(*) AS orfaos
FROM activities a
LEFT JOIN companies c ON c.id = a.company_id
WHERE a.company_id IS NOT NULL AND c.id IS NULL;

\echo '=== 1.2 users sem empresa correspondente ==='
SELECT count(*) AS orfaos
FROM users u
LEFT JOIN companies c ON c.id = u.company_id
WHERE u.company_id IS NOT NULL AND c.id IS NULL;

\echo '=== 1.3 ai_interactions apontando para empresa inexistente (company_id é varchar, sem FK) ==='
SELECT count(*) AS orfaos
FROM ai_interactions ai
LEFT JOIN companies c ON c.id::text = ai.company_id
WHERE ai.company_id IS NOT NULL
  AND btrim(ai.company_id) <> ''
  AND c.id IS NULL;

\echo '=== 1.4 audit_logs apontando para usuário inexistente ==='
SELECT count(*) AS orfaos
FROM audit_logs al
LEFT JOIN users u ON u.id = al.user_id
WHERE al.user_id IS NOT NULL AND u.id IS NULL;

\echo '=== 1.5 sites sem empresa existente ==='
SELECT count(*) AS orfaos
FROM sites s
LEFT JOIN companies c ON c.id = s.company_id
WHERE s.company_id IS NULL OR c.id IS NULL;

-- =============================================================================
-- 2. ISOLAMENTO MULTIEMPRESA — vínculos cruzando tenants
-- =============================================================================
-- O RLS impede leitura cruzada, mas não impede que um registro filho tenha
-- company_id diferente do pai caso a escrita tenha ocorrido antes das policies
-- atuais (ou por rota administrativa).

\echo '=== 2.1 APRs cujo site pertence a outra empresa ==='
SELECT count(*) AS cross_tenant
FROM aprs a
JOIN sites s ON s.id = a.site_id
WHERE a.company_id IS NOT NULL
  AND s.company_id IS NOT NULL
  AND a.company_id <> s.company_id;

\echo '=== 2.2 PTs cujo site pertence a outra empresa ==='
SELECT count(*) AS cross_tenant
FROM pts p
JOIN sites s ON s.id = p.site_id
WHERE p.company_id IS NOT NULL
  AND s.company_id IS NOT NULL
  AND p.company_id <> s.company_id;

\echo '=== 2.3 usuários cujo site pertence a outra empresa ==='
SELECT count(*) AS cross_tenant
FROM users u
JOIN sites s ON s.id = u.site_id
WHERE u.company_id IS NOT NULL
  AND s.company_id IS NOT NULL
  AND u.company_id <> s.company_id;

-- =============================================================================
-- 3. SOFT DELETE — unicidade e consistência
-- =============================================================================
-- Índices parciais permitem reutilizar os valores após exclusão lógica. Estes
-- blocos registram casos de reutilização sem expor os valores em si.

\echo '=== 3.1 números de RDO reutilizados após exclusão lógica ==='
SELECT count(*) AS numeros_reutilizados
FROM rdos deleted
WHERE deleted.deleted_at IS NOT NULL
  AND deleted.numero IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM rdos current_row
    WHERE current_row.company_id = deleted.company_id
      AND current_row.numero = deleted.numero
      AND current_row.deleted_at IS NULL
  );

\echo '=== 3.2 CNPJs reutilizados após exclusão lógica ==='
SELECT count(*) AS cnpjs_reutilizados
FROM companies deleted
WHERE deleted.deleted_at IS NOT NULL
  AND deleted.cnpj IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM companies current_row
    WHERE current_row.cnpj = deleted.cnpj
      AND current_row.deleted_at IS NULL
  );

\echo '=== 3.3 registros ativos vinculados a empresa excluída ==='
SELECT 'aprs' AS tabela, count(*) AS ativos_com_pai_excluido
FROM aprs a JOIN companies c ON c.id = a.company_id
WHERE a.deleted_at IS NULL AND c.deleted_at IS NOT NULL
UNION ALL
SELECT 'pts', count(*)
FROM pts p JOIN companies c ON c.id = p.company_id
WHERE p.deleted_at IS NULL AND c.deleted_at IS NOT NULL
UNION ALL
SELECT 'users', count(*)
FROM users u JOIN companies c ON c.id = u.company_id
WHERE u.deleted_at IS NULL AND c.deleted_at IS NOT NULL;

-- =============================================================================
-- 4. DUPLICIDADE
-- =============================================================================

\echo '=== 4.1 CNPJ duplicado entre empresas ativas ==='
SELECT cnpj, count(*) AS ocorrencias
FROM companies
WHERE deleted_at IS NULL AND cnpj IS NOT NULL AND btrim(cnpj) <> ''
GROUP BY cnpj HAVING count(*) > 1
ORDER BY 2 DESC LIMIT 20;

\echo '=== 4.2 e-mail duplicado dentro da mesma empresa ==='
SELECT company_id, lower(btrim(email)) AS email, count(*) AS ocorrencias
FROM users
WHERE deleted_at IS NULL AND email IS NOT NULL AND btrim(email) <> ''
GROUP BY company_id, lower(btrim(email))
HAVING count(*) > 1
ORDER BY 3 DESC LIMIT 20;

\echo '=== 4.3 número de RDO duplicado na mesma empresa (ativos) ==='
SELECT company_id, numero, count(*) AS ocorrencias
FROM rdos
WHERE deleted_at IS NULL AND numero IS NOT NULL
GROUP BY company_id, numero HAVING count(*) > 1
ORDER BY 3 DESC LIMIT 20;

-- =============================================================================
-- 5. QUALIDADE DE DADOS
-- =============================================================================

\echo '=== 5.1 strings vazias onde deveria haver NULL ==='
SELECT 'users.email' AS campo, count(*) AS vazios FROM users WHERE email = ''
UNION ALL SELECT 'companies.cnpj', count(*) FROM companies WHERE cnpj = ''
UNION ALL SELECT 'ai_interactions.company_id', count(*) FROM ai_interactions WHERE company_id = '';

\echo '=== 5.2 e-mails com espaços nas bordas ou caixa mista ==='
SELECT count(*) AS inconsistentes
FROM users
WHERE email IS NOT NULL AND (email <> btrim(email) OR email <> lower(email));

\echo '=== 5.3 CPF plaintext remanescente (deve ser 0 — backfill de criptografia) ==='
SELECT count(*) AS cpf_em_texto_puro
FROM users
WHERE cpf IS NOT NULL AND btrim(cpf) <> '';

-- =============================================================================
-- 6. DATAS — períodos invertidos e valores implausíveis
-- =============================================================================

\echo '=== 6.1 PTs com término anterior ao início ==='
SELECT count(*) AS invertidos
FROM pts
WHERE data_hora_inicio IS NOT NULL
  AND data_hora_fim IS NOT NULL
  AND data_hora_fim < data_hora_inicio;

\echo '=== 6.1b PTs com encerramento real anterior ao início ==='
SELECT count(*) AS invertidos
FROM pts
WHERE data_hora_inicio IS NOT NULL
  AND data_hora_real_fim IS NOT NULL
  AND data_hora_real_fim < data_hora_inicio;

\echo '=== 6.2 treinamentos vencendo antes da conclusão ==='
SELECT count(*) AS invertidos
FROM trainings
WHERE data_conclusao IS NOT NULL AND data_vencimento IS NOT NULL
  AND data_vencimento < data_conclusao;

\echo '=== 6.3 registros criados no futuro (indício de fuso incorreto) ==='
SELECT 'aprs' AS tabela, count(*) AS futuros FROM aprs WHERE created_at > now() + interval '1 day'
UNION ALL SELECT 'pts', count(*) FROM pts WHERE created_at > now() + interval '1 day'
UNION ALL SELECT 'rdos', count(*) FROM rdos WHERE created_at > now() + interval '1 day';

-- =============================================================================
-- 7. ESTRUTURA — RLS e privilégios
-- =============================================================================

\echo '=== 7.1 tabelas multi-tenant com RLS incompleto (esperado: vazio) ==='
SELECT t.table_name AS tabela,
       c.relrowsecurity AS rls,
       c.relforcerowsecurity AS forced,
       (SELECT count(*) FROM pg_policies p
         WHERE p.schemaname='public' AND p.tablename=t.table_name) AS policies
FROM information_schema.tables t
JOIN pg_class c ON c.relname = t.table_name
JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname='public'
WHERE t.table_schema='public' AND t.table_type='BASE TABLE'
  AND c.relispartition = false
  AND EXISTS (SELECT 1 FROM information_schema.columns col
              WHERE col.table_schema='public' AND col.table_name=t.table_name
                AND col.column_name IN (
                  'company_id', 'companyId', 'created_company_id', 'empresa_id',
                  'tenant_id', 'tenantId', 'tenant_uuid'
                ))
  AND (c.relrowsecurity = false
       OR c.relforcerowsecurity = false
       OR (SELECT count(*) FROM pg_policies p
            WHERE p.schemaname='public' AND p.tablename=t.table_name) = 0)
ORDER BY 1;

\echo '=== 7.2 papel de runtime possui BYPASSRLS? (esperado: f) ==='
SELECT rolname, rolbypassrls, rolsuper
FROM pg_roles
WHERE rolname IN ('sgs_app','sgs_rls_bypass','neondb_owner');

\echo '=== 7.3 chaves estrangeiras sem índice de cobertura válido ==='
WITH foreign_keys AS (
  SELECT con.oid, con.conrelid, con.conname, con.conkey, con.confrelid
  FROM pg_constraint con
  JOIN pg_namespace n ON n.oid = con.connamespace
  WHERE con.contype = 'f' AND n.nspname = 'public'
)
SELECT fk.conrelid::regclass::text AS tabela,
       fk.conname AS constraint_name,
       fk.conkey AS colunas_fk,
       fk.confrelid::regclass::text AS referencia
FROM foreign_keys fk
WHERE NOT EXISTS (
  SELECT 1 FROM pg_index i
  WHERE i.indrelid = fk.conrelid
    AND i.indisvalid
    AND i.indisready
    AND i.indislive
    AND i.indpred IS NULL
    AND ARRAY(
      SELECT i.indkey[position]::smallint
      FROM generate_series(0, array_length(fk.conkey, 1) - 1) AS key_position(position)
      ORDER BY position
    ) = fk.conkey
)
ORDER BY 1, 2;

\echo '=== 7.4 políticas com bypass administrativo controlável por GUC (esperado: vazio) ==='
SELECT schemaname AS esquema,
       tablename AS tabela,
       policyname AS policy,
       cmd AS comando,
       roles AS roles_aplicaveis
FROM pg_policies
WHERE schemaname = 'public'
  AND position(
    'current_setting(''app.is_super_admin''' IN
    lower(coalesce(qual, '') || ' ' || coalesce(with_check, ''))
  ) > 0
ORDER BY 1, 2, 3;

\echo '=== 7.5 sgs_app membro de role com bypass RLS? (esperado: f) ==='
SELECT EXISTS (
         SELECT 1 FROM pg_roles WHERE rolname = 'sgs_rls_bypass'
       ) AS bypass_role_exists,
       CASE
         WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app')
          AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_rls_bypass')
         THEN pg_has_role('sgs_app', 'sgs_rls_bypass', 'MEMBER')
         ELSE false
       END AS sgs_app_has_bypass_membership;

\echo '=== 7.6 pares de índices estruturalmente idênticos ==='
WITH idx AS (
  SELECT i.indrelid::regclass::text AS tabela,
         ic.relname AS nome,
         array_to_string(i.indkey::int2[], ',') AS cols,
         array_to_string(i.indclass::oid[], ',') AS opclasses,
         array_to_string(i.indcollation::oid[], ',') AS collations,
         array_to_string(i.indoption::int2[], ',') AS options,
         i.indnatts,
         i.indnkeyatts,
         i.indisunique,
         i.indisprimary,
         i.indisexclusion,
         i.indnullsnotdistinct,
         pg_get_expr(i.indexprs, i.indrelid) AS expressions,
         pg_get_expr(i.indpred, i.indrelid) AS pred,
         am.amname AS access_method
  FROM pg_index i
  JOIN pg_class ic ON ic.oid = i.indexrelid
  JOIN pg_am am ON am.oid = ic.relam
  JOIN pg_namespace n ON n.oid = ic.relnamespace AND n.nspname = 'public'
)
SELECT a.tabela, a.nome AS indice_a, b.nome AS indice_b
FROM idx a
JOIN idx b ON a.tabela = b.tabela AND a.nome < b.nome
          AND a.cols = b.cols
          AND a.opclasses = b.opclasses
          AND a.collations = b.collations
          AND a.options = b.options
          AND a.indnatts = b.indnatts
          AND a.indnkeyatts = b.indnkeyatts
          AND a.indisunique = b.indisunique
          AND a.indisprimary = b.indisprimary
          AND a.indisexclusion = b.indisexclusion
          AND a.indnullsnotdistinct = b.indnullsnotdistinct
          AND coalesce(a.expressions,'') = coalesce(b.expressions,'')
          AND coalesce(a.pred,'') = coalesce(b.pred,'')
          AND a.access_method = b.access_method
ORDER BY 1, 2;

\echo '=== 7.7 índices inválidos, não prontos ou não live ==='
SELECT i.indrelid::regclass::text AS tabela,
       i.indexrelid::regclass::text AS indice,
       i.indisvalid,
       i.indisready,
       i.indislive
FROM pg_index i
JOIN pg_class index_relation ON index_relation.oid = i.indexrelid
JOIN pg_namespace n ON n.oid = index_relation.relnamespace
WHERE n.nspname = 'public'
  AND (NOT i.indisvalid OR NOT i.indisready OR NOT i.indislive)
ORDER BY 1, 2;

\echo '=== 7.8 FKs entre tabelas tenant sem parear company_id (revisar por módulo) ==='
WITH tenant_foreign_keys AS (
  SELECT fk.oid,
         fk.conname,
         fk.conrelid,
         fk.confrelid,
         fk.conkey,
         fk.confkey,
         fk.convalidated,
         child.relname AS child_table,
         parent.relname AS parent_table,
         pg_get_constraintdef(fk.oid, true) AS definition
  FROM pg_constraint fk
  JOIN pg_class child ON child.oid = fk.conrelid
  JOIN pg_namespace child_schema ON child_schema.oid = child.relnamespace
  JOIN pg_class parent ON parent.oid = fk.confrelid
  JOIN pg_namespace parent_schema ON parent_schema.oid = parent.relnamespace
  WHERE fk.contype = 'f'
    AND child_schema.nspname = 'public'
    AND parent_schema.nspname = 'public'
    AND EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = child.oid
        AND a.attname = 'company_id'
        AND a.attnum > 0
        AND NOT a.attisdropped
    )
    AND EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = parent.oid
        AND a.attname = 'company_id'
        AND a.attnum > 0
        AND NOT a.attisdropped
    )
)
SELECT fk.child_table AS tabela_filha,
       fk.conname AS constraint_name,
       fk.parent_table AS tabela_pai,
       fk.convalidated AS validada,
       fk.definition AS definicao
FROM tenant_foreign_keys fk
WHERE NOT EXISTS (
  SELECT 1
  FROM unnest(fk.conkey) WITH ORDINALITY AS child_key(attnum, position)
  JOIN unnest(fk.confkey) WITH ORDINALITY AS parent_key(attnum, position)
    USING (position)
  JOIN pg_attribute child_column
    ON child_column.attrelid = fk.conrelid
   AND child_column.attnum = child_key.attnum
  JOIN pg_attribute parent_column
    ON parent_column.attrelid = fk.confrelid
   AND parent_column.attnum = parent_key.attnum
  WHERE child_column.attname = 'company_id'
    AND parent_column.attname = 'company_id'
)
ORDER BY 1, 2;

\echo '=== 7.9 relações sem FK composta com referências cross-tenant (esperado: f) ==='
WITH candidate_foreign_keys AS (
  SELECT fk.conname,
         child.relname AS child_table,
         parent.relname AS parent_table,
         string_agg(
           format('child.%I = parent.%I', child_column.attname, parent_column.attname),
           ' AND ' ORDER BY child_key.position
         ) AS join_predicate
  FROM pg_constraint fk
  JOIN pg_class child ON child.oid = fk.conrelid
  JOIN pg_namespace child_schema ON child_schema.oid = child.relnamespace
  JOIN pg_class parent ON parent.oid = fk.confrelid
  JOIN pg_namespace parent_schema ON parent_schema.oid = parent.relnamespace
  JOIN pg_attribute child_company
    ON child_company.attrelid = child.oid
   AND child_company.attname = 'company_id'
   AND child_company.attnum > 0
   AND NOT child_company.attisdropped
  JOIN pg_attribute parent_company
    ON parent_company.attrelid = parent.oid
   AND parent_company.attname = 'company_id'
   AND parent_company.attnum > 0
   AND NOT parent_company.attisdropped
  CROSS JOIN LATERAL unnest(fk.conkey) WITH ORDINALITY AS child_key(attnum, position)
  JOIN LATERAL unnest(fk.confkey) WITH ORDINALITY AS parent_key(attnum, position)
    USING (position)
  JOIN pg_attribute child_column
    ON child_column.attrelid = child.oid
   AND child_column.attnum = child_key.attnum
  JOIN pg_attribute parent_column
    ON parent_column.attrelid = parent.oid
   AND parent_column.attnum = parent_key.attnum
  WHERE fk.contype = 'f'
    AND child_schema.nspname = 'public'
    AND parent_schema.nspname = 'public'
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(fk.conkey) WITH ORDINALITY AS child_key_tenant(attnum, position)
      JOIN unnest(fk.confkey) WITH ORDINALITY AS parent_key_tenant(attnum, position)
        USING (position)
      JOIN pg_attribute child_tenant_column
        ON child_tenant_column.attrelid = child.oid
       AND child_tenant_column.attnum = child_key_tenant.attnum
      JOIN pg_attribute parent_tenant_column
        ON parent_tenant_column.attrelid = parent.oid
       AND parent_tenant_column.attnum = parent_key_tenant.attnum
      WHERE child_tenant_column.attname = 'company_id'
        AND parent_tenant_column.attname = 'company_id'
    )
  GROUP BY fk.oid, fk.conname, child.relname, parent.relname
)
SELECT format(
  -- `::text`: há tabelas com company_id varchar e outras com uuid.
  'SELECT %L AS relacao, EXISTS (SELECT 1 FROM %I.%I child JOIN %I.%I parent ON %s WHERE child.company_id IS NOT NULL AND parent.company_id IS NOT NULL AND child.company_id::text <> parent.company_id::text LIMIT 1) AS has_cross_tenant_reference;',
  child_table || '.' || conname,
  'public', child_table,
  'public', parent_table,
  join_predicate
)
FROM candidate_foreign_keys
ORDER BY child_table, conname
\gexec

-- =============================================================================
-- 8. OPERAÇÃO — saúde do banco
-- =============================================================================

\echo '=== 8.1 maiores tabelas (crescimento) ==='
SELECT s.relname AS tabela,
       pg_size_pretty(pg_total_relation_size(c.oid)) AS tamanho,
       s.n_live_tup AS linhas_vivas,
       s.n_dead_tup AS linhas_mortas
FROM pg_stat_user_tables s
JOIN pg_class c ON c.oid = s.relid
ORDER BY pg_total_relation_size(c.oid) DESC
LIMIT 15;

\echo '=== 8.2 tabelas com muitas linhas mortas (bloat / autovacuum insuficiente) ==='
SELECT relname AS tabela, n_live_tup, n_dead_tup,
       CASE WHEN n_live_tup > 0
            THEN round(100.0 * n_dead_tup / n_live_tup, 1)
            ELSE NULL END AS pct_mortas,
       last_autovacuum
FROM pg_stat_user_tables
WHERE n_dead_tup > 1000
ORDER BY n_dead_tup DESC
LIMIT 15;

\echo '=== 8.3 índices nunca utilizados (candidatos a remoção) ==='
SELECT s.relname AS tabela, s.indexrelname AS indice,
       pg_size_pretty(pg_relation_size(s.indexrelid)) AS tamanho,
       s.idx_scan AS leituras
FROM pg_stat_user_indexes s
JOIN pg_index i ON i.indexrelid = s.indexrelid
WHERE s.idx_scan = 0 AND NOT i.indisunique AND NOT i.indisprimary
ORDER BY pg_relation_size(s.indexrelid) DESC
LIMIT 20;

\echo '=== 8.4 transações longas em aberto (risco de lock e bloat) ==='
SELECT pid, usename, application_name, state, wait_event_type, wait_event,
       now() - xact_start AS duracao_transacao
FROM pg_stat_activity
WHERE xact_start IS NOT NULL
  AND now() - xact_start > interval '1 minute'
  AND pid <> pg_backend_pid()
ORDER BY xact_start;

\echo '=== 8.5 cache hit ratio (saudável acima de 0.99) ==='
SELECT round(sum(blks_hit)::numeric / nullif(sum(blks_hit) + sum(blks_read), 0), 4) AS cache_hit_ratio
FROM pg_stat_database;

\echo '=== FIM DAS VERIFICACOES ==='
ROLLBACK;
