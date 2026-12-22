import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Exclusão da LGPD: guarda o nome nos documentos que a norma manda arquivar.
 *
 * O documento sem PDF emitido busca o nome no cadastro, que a exclusão
 * anonimiza. Por decisão do responsável, treinamento (20 anos), APR, PT e ARR
 * (5 anos) ficam com o nome pelo prazo de guarda; nos demais documentos a pessoa
 * aparece como "Titular excluído (LGPD)".
 *
 * `document_retained_names` guarda uma linha por pessoa e documento, com a data
 * que conta o prazo. O runtime só lê; quem grava é `gdpr_delete_user_data()` e
 * quem apaga é a limpeza diária, as duas pela conexão privilegiada.
 *
 * O restante da função é igual ao da migration 435.
 */
export class KeepNamesInDocumentsOnGdprErasure1709000000436 implements MigrationInterface {
  name = 'KeepNamesInDocumentsOnGdprErasure1709000000436';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (
      queryRunner.connection.options.type === 'sqlite' ||
      queryRunner.connection.options.type === 'better-sqlite3'
    ) {
      return;
    }

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS public.document_retained_names (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        company_id uuid NOT NULL
          REFERENCES public.companies(id) ON DELETE CASCADE,
        module text NOT NULL
          CONSTRAINT "CHK_document_retained_names_module"
          CHECK (module IN ('training', 'apr', 'pt', 'arr')),
        document_id uuid NOT NULL,
        user_id uuid NOT NULL,
        nome text NOT NULL,
        document_date date NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_document_retained_names_document_person"
          UNIQUE (module, document_id, user_id)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_document_retained_names_expiry"
        ON public.document_retained_names (module, document_date)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_document_retained_names_company"
        ON public.document_retained_names (company_id)
    `);
    await queryRunner.query(`
      ALTER TABLE public.document_retained_names ENABLE ROW LEVEL SECURITY
    `);
    await queryRunner.query(`
      ALTER TABLE public.document_retained_names FORCE ROW LEVEL SECURITY
    `);
    await queryRunner.query(`
      DROP POLICY IF EXISTS "tenant_isolation_policy"
        ON public.document_retained_names
    `);
    await queryRunner.query(`
      CREATE POLICY "tenant_isolation_policy" ON public.document_retained_names
        USING (company_id = current_company() OR is_super_admin() = true)
        WITH CHECK (company_id = current_company() OR is_super_admin() = true)
    `);
    await queryRunner.query(`
      DO $grants$
      BEGIN
        REVOKE ALL ON public.document_retained_names FROM PUBLIC;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app') THEN
          REVOKE ALL ON public.document_retained_names FROM sgs_app;
          GRANT SELECT ON public.document_retained_names TO sgs_app;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_admin') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE
            ON public.document_retained_names TO sgs_admin;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_backup') THEN
          GRANT SELECT ON public.document_retained_names TO sgs_backup;
          DROP POLICY IF EXISTS "sgs_backup_read_0436"
            ON public.document_retained_names;
          CREATE POLICY "sgs_backup_read_0436"
            ON public.document_retained_names
            FOR SELECT TO sgs_backup USING (true);
        END IF;
      END
      $grants$
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.gdpr_delete_user_data(p_user_id uuid)
      RETURNS TABLE(table_name text, deleted_count integer)
      LANGUAGE plpgsql
      SET search_path TO 'public'
      AS $function$
      DECLARE
        v_count INTEGER;
      BEGIN
        -- Audit logs: desvincular do titular e apagar rastros de rede.
        UPDATE audit_logs
        SET user_id     = NULL,
            "userId"    = '00000000-0000-0000-0000-000000000000',
            ip          = '[LGPD: anonimizado]',
            "userAgent" = NULL
        WHERE user_id = p_user_id OR "userId" = p_user_id::text;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'audit_logs'::text, v_count;

        -- Sessões do titular: eliminação completa.
        DELETE FROM user_sessions WHERE user_id = p_user_id;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'user_sessions'::text, v_count;

        -- Registro governado de documentos: desvincular o autor.
        UPDATE document_registry
        SET created_by = NULL
        WHERE created_by = p_user_id;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'document_registry'::text, v_count;

        -- Interações de IA: anonimizar conteúdo e desvincular.
        UPDATE ai_interactions
        SET deleted_at = NOW(),
            user_id    = '[LGPD: anonimizado]',
            question   = '[LGPD: dado apagado a pedido do titular]',
            response   = NULL
        WHERE user_id = p_user_id::text AND deleted_at IS NULL;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'ai_interactions'::text, v_count;

        -- Consentimentos: revogar preservando a prova histórica.
        UPDATE user_consents
        SET revoked_at = NOW(),
            revoked_ip = 'gdpr-erasure',
            notes = COALESCE(notes || ' | ', '') || 'Revogado por gdpr_delete_user_data()'
        WHERE user_id = p_user_id AND revoked_at IS NULL;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'user_consents'::text, v_count;

        -- Evidências fotográficas de APR: apagar PII de captura.
        UPDATE apr_risk_evidences
        SET uploaded_by_id = NULL,
            ip_address     = NULL,
            device_id      = NULL,
            latitude       = NULL,
            longitude      = NULL
        WHERE uploaded_by_id = p_user_id;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'apr_risk_evidences'::text, v_count;

        -- Campos de texto livre de PTs: anonimizar motivos de aprovação/reprovação.
        -- Restaurado: foi perdido pela migration 345.
        UPDATE pts
        SET
          aprovado_motivo = CASE
            WHEN aprovado_por_id = p_user_id THEN '[anonimizado-LGPD]'
            ELSE aprovado_motivo
          END,
          reprovado_motivo = CASE
            WHEN reprovado_por_id = p_user_id THEN '[anonimizado-LGPD]'
            ELSE reprovado_motivo
          END
        WHERE (aprovado_por_id = p_user_id OR reprovado_por_id = p_user_id)
          AND deleted_at IS NULL;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'pts_text_fields'::text, v_count;

        -- Entregas de EPI: a ficha é prova exigida por 20 anos (LGPD, art. 16, I),
        -- então a entrega continua com a assinatura e recebe o nome do
        -- trabalhador, que sai do cadastro logo abaixo. A limpeza diária apaga
        -- os dois no fim do prazo (GDPRDeletionService.deleteExpiredData).
        UPDATE epi_assignments
        SET nome_trabalhador = (SELECT nome FROM users WHERE id = p_user_id)
        WHERE user_id = p_user_id AND nome_trabalhador IS NULL;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'epi_assignments_retained'::text, v_count;

        -- Treinamento, APR, PT e ARR: a norma manda arquivar quem participou
        -- (LGPD, art. 16, I). O nome fica preso a cada documento e a limpeza
        -- diária o apaga no fim do prazo dele. Quem saiu da APR ou da PT sem
        -- assinar não participou, então não entra.
        INSERT INTO document_retained_names
          (company_id, module, document_id, user_id, nome, document_date)
        SELECT d.company_id, d.module, d.document_id, u.id, u.nome, d.document_date
        FROM users u
        CROSS JOIN LATERAL (
          SELECT t.company_id, 'training' AS module, t.id AS document_id,
                 COALESCE(t.data_conclusao, t.created_at)::date AS document_date
          FROM trainings t
          WHERE t.company_id = u.company_id
            AND t.deleted_at IS NULL
            AND (
              p_user_id IN (t.user_id, t.auditado_por_id)
              OR EXISTS (
                SELECT 1 FROM signatures s
                WHERE s.document_type IN ('TRAINING', 'TREINAMENTO')
                  AND s.document_id = t.id::text
                  AND s.user_id = p_user_id AND s.deleted_at IS NULL
              )
            )
          UNION ALL
          SELECT a.company_id, 'apr', a.id,
                 COALESCE(a.data_inicio, a.created_at::date)
          FROM aprs a
          WHERE a.company_id = u.company_id
            AND a.deleted_at IS NULL
            AND (
              p_user_id IN (
                a.elaborador_id, a.auditado_por_id,
                a.aprovado_por_id, a.reprovado_por_id
              )
              OR EXISTS (
                SELECT 1 FROM apr_approval_steps step
                WHERE step.apr_id = a.id AND step.approver_user_id = p_user_id
              )
              OR EXISTS (
                SELECT 1 FROM signatures s
                WHERE s.document_type = 'APR' AND s.document_id = a.id::text
                  AND s.user_id = p_user_id AND s.deleted_at IS NULL
              )
            )
          UNION ALL
          SELECT p.company_id, 'pt', p.id,
                 COALESCE(p.data_hora_inicio, p.created_at)::date
          FROM pts p
          WHERE p.company_id = u.company_id
            AND p.deleted_at IS NULL
            AND (
              p_user_id IN (
                p.responsavel_id, p.vigia_user_id, p.encerrado_por_id,
                p.auditado_por_id, p.aprovado_por_id, p.reprovado_por_id
              )
              OR EXISTS (
                SELECT 1 FROM signatures s
                WHERE s.document_type = 'PT' AND s.document_id = p.id::text
                  AND s.user_id = p_user_id AND s.deleted_at IS NULL
              )
            )
          UNION ALL
          SELECT r.company_id, 'arr', r.id, COALESCE(r.data, r.created_at::date)
          FROM arrs r
          WHERE r.company_id = u.company_id
            AND r.deleted_at IS NULL
            AND (
              p_user_id IN (r.responsavel_id, r.emitted_by_user_id)
              OR EXISTS (
                SELECT 1 FROM arr_participants participant
                WHERE participant.arr_id = r.id
                  AND participant.user_id = p_user_id
              )
            )
        ) d
        WHERE u.id = p_user_id
          -- Repetir o pedido não pode guardar o rótulo no lugar do nome.
          AND u.nome <> 'Titular excluído (LGPD)'
        ON CONFLICT (module, document_id, user_id) DO NOTHING;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'document_retained_names'::text, v_count;

        -- users: anonimização dos identificadores diretos do titular.
        UPDATE users
        SET nome                  = 'Titular excluído (LGPD)',
            cpf                   = NULL,
            cpf_hash              = NULL,
            cpf_ciphertext        = NULL,
            email                 = NULL,
            funcao                = NULL,
            password              = NULL,
            signature_pin_hash    = NULL,
            signature_pin_salt    = NULL,
            ai_processing_consent = false,
            status                = false,
            access_status         = 'no_login',
            module_access_keys    = '{}'::jsonb,
            deleted_at            = COALESCE(deleted_at, NOW()),
            updated_at            = NOW()
        WHERE id = p_user_id;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        RETURN QUERY SELECT 'users'::text, v_count;
      END;
      $function$;
    `);
  }

  public async down(): Promise<void> {
    // Voltar à versão anterior apagaria os nomes já guardados, e o cadastro de
    // onde vieram está anonimizado.
  }
}
