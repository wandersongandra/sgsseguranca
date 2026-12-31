import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * PET (NR-33 item 33.3.4 / 33.5.11 / 33.5.12.1):
 * - Cria tabela append-only `pt_acessos` com RLS forçado, FKs compostas
 *   tenant-safe, constraints por tipo de evento e índices CONCURRENTLY.
 * - Atualiza `public.gdpr_delete_user_data(uuid)` para incluir `pt_acessos`
 *   na retenção de nomes da PT (quem registrou e quem entrou/saiu).
 */
export class AddPetVigiaAccessLog1709000000441 implements MigrationInterface {
  name = 'AddPetVigiaAccessLog1709000000441';
  public readonly transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (
      queryRunner.connection.options.type === 'sqlite' ||
      queryRunner.connection.options.type === 'better-sqlite3'
    ) {
      return;
    }

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "pt_acessos" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "company_id" uuid NOT NULL,
        "pt_id" uuid NOT NULL,
        "executante_id" uuid,
        "registrado_por_id" uuid NOT NULL,
        "tipo" varchar(20) NOT NULL,
        "referencia_acesso_id" uuid,
        "motivo" text,
        "observacao" text,
        "registrado_em" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_pt_acessos" PRIMARY KEY ("id"),
        CONSTRAINT "FK_pt_acessos_company_id" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_pt_acessos_pt_id" FOREIGN KEY ("pt_id", "company_id") REFERENCES "pts"("id", "company_id") ON DELETE CASCADE,
        CONSTRAINT "FK_pt_acessos_executante_id" FOREIGN KEY ("executante_id", "company_id") REFERENCES "users"("id", "company_id") ON DELETE RESTRICT,
        CONSTRAINT "FK_pt_acessos_registrado_por_id" FOREIGN KEY ("registrado_por_id", "company_id") REFERENCES "users"("id", "company_id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_pt_acessos_tipo" CHECK (
          "tipo" IN ('entrada', 'saida', 'parada', 'retomada', 'abandono', 'correcao')
        ),
        CONSTRAINT "CHK_pt_acessos_campos_por_tipo" CHECK (
          (
            "tipo" IN ('entrada', 'saida')
            AND "executante_id" IS NOT NULL
            AND "referencia_acesso_id" IS NULL
          )
          OR (
            "tipo" IN ('parada', 'abandono')
            AND "executante_id" IS NULL
            AND "referencia_acesso_id" IS NULL
            AND NULLIF(btrim("motivo"), '') IS NOT NULL
          )
          OR (
            "tipo" = 'retomada'
            AND "executante_id" IS NULL
            AND "referencia_acesso_id" IS NULL
          )
          OR (
            "tipo" = 'correcao'
            AND "executante_id" IS NULL
            AND "referencia_acesso_id" IS NOT NULL
            AND NULLIF(btrim("motivo"), '') IS NOT NULL
          )
        )
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "UQ_pt_acessos_id_pt_company"
      ON "pt_acessos" ("id", "pt_id", "company_id")
    `);

    await queryRunner.query(`
      DO $fk$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conrelid = 'public.pt_acessos'::regclass
            AND conname = 'FK_pt_acessos_referencia_id'
        ) THEN
          ALTER TABLE "pt_acessos"
            ADD CONSTRAINT "FK_pt_acessos_referencia_id"
            FOREIGN KEY ("referencia_acesso_id", "pt_id", "company_id")
            REFERENCES "pt_acessos"("id", "pt_id", "company_id")
            ON DELETE RESTRICT;
        END IF;
      END
      $fk$
    `);

    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_pt_registrado"
      ON "pt_acessos" ("pt_id", "registrado_em", "id")
    `);
    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_company_pt"
      ON "pt_acessos" ("company_id", "pt_id")
    `);
    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_pt_company"
      ON "pt_acessos" ("pt_id", "company_id")
    `);
    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_executante_company"
      ON "pt_acessos" ("executante_id", "company_id")
    `);
    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_registrado_por_company"
      ON "pt_acessos" ("registrado_por_id", "company_id")
    `);
    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_referencia_pt_company"
      ON "pt_acessos" ("referencia_acesso_id", "pt_id", "company_id")
    `);

    await queryRunner.query(
      `ALTER TABLE "pt_acessos" ENABLE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(
      `ALTER TABLE "pt_acessos" FORCE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(
      `DROP POLICY IF EXISTS "tenant_isolation_policy" ON "pt_acessos"`,
    );
    await queryRunner.query(`
      CREATE POLICY "tenant_isolation_policy"
      ON "pt_acessos"
      AS PERMISSIVE FOR ALL
      USING ("company_id" = current_company() OR is_super_admin() = true)
      WITH CHECK ("company_id" = current_company() OR is_super_admin() = true)
    `);
    await queryRunner.query(
      `DROP POLICY IF EXISTS "pt_acesso_relation_scope_0441" ON "pt_acessos"`,
    );
    await queryRunner.query(`
      CREATE POLICY "pt_acesso_relation_scope_0441"
      ON "pt_acessos"
      AS RESTRICTIVE FOR ALL
      USING (
        current_user = 'sgs_backup' OR (
          EXISTS (
            SELECT 1 FROM "pts" parent
            WHERE parent.id = "pt_acessos"."pt_id"
              AND parent.company_id = "pt_acessos"."company_id"
          )
          AND EXISTS (
            SELECT 1 FROM "users" registrador
            WHERE registrador.id = "pt_acessos"."registrado_por_id"
              AND registrador.company_id = "pt_acessos"."company_id"
          )
          AND (
            "pt_acessos"."executante_id" IS NULL
            OR EXISTS (
              SELECT 1 FROM "users" executante
              WHERE executante.id = "pt_acessos"."executante_id"
                AND executante.company_id = "pt_acessos"."company_id"
            )
          )
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM "pts" parent
          WHERE parent.id = "pt_acessos"."pt_id"
            AND parent.company_id = "pt_acessos"."company_id"
        )
        AND EXISTS (
          SELECT 1 FROM "users" registrador
          WHERE registrador.id = "pt_acessos"."registrado_por_id"
            AND registrador.company_id = "pt_acessos"."company_id"
        )
        AND (
          "pt_acessos"."executante_id" IS NULL
          OR EXISTS (
            SELECT 1 FROM "users" executante
            WHERE executante.id = "pt_acessos"."executante_id"
              AND executante.company_id = "pt_acessos"."company_id"
          )
        )
      )
    `);

    await queryRunner.query(`
      DO $grants$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app') THEN
          GRANT SELECT, INSERT ON TABLE "pt_acessos" TO sgs_app;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_admin') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "pt_acessos" TO sgs_admin;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_backup') THEN
          GRANT SELECT ON TABLE "pt_acessos" TO sgs_backup;
          DROP POLICY IF EXISTS "sgs_backup_read_0441" ON "pt_acessos";
          CREATE POLICY "sgs_backup_read_0441" ON "pt_acessos" AS PERMISSIVE FOR SELECT TO sgs_backup USING (true);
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
              p_user_id IN (t.user_id, t.auditado_por_id, t.responsavel_tecnico_id)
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
              -- Supervisores que registraram prorrogações NR-33 permanecem retidos com a PT.
              OR EXISTS (
                SELECT 1 FROM pt_prorrogacoes pr
                WHERE pr.pt_id = p.id
                  AND pr.prorrogado_por_id = p_user_id
              )
              -- Vigias/supervisores e executantes com eventos em pt_acessos permanecem retidos com a PT.
              OR EXISTS (
                SELECT 1 FROM pt_acessos pa
                WHERE pa.pt_id = p.id
                  AND p_user_id IN (pa.registrado_por_id, pa.executante_id)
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
          UNION ALL
          SELECT m.company_id,
                 CASE
                   WHEN EXISTS (
                     SELECT 1 FROM medical_exams m_max
                     WHERE m_max.company_id = u.company_id
                       AND m_max.user_id = p_user_id
                       AND m_max.deleted_at IS NULL
                       AND m_max.exposicao_anexo_v = 'substancia_quimica_cancerigena'
                   ) THEN 'medical_exam_carcinogen'
                   WHEN EXISTS (
                     SELECT 1 FROM medical_exams m_max
                     WHERE m_max.company_id = u.company_id
                       AND m_max.user_id = p_user_id
                       AND m_max.deleted_at IS NULL
                       AND m_max.exposicao_anexo_v = 'radiacao_ionizante'
                   ) THEN 'medical_exam_radiation'
                   ELSE 'medical_exam'
                 END,
                 m.id,
                 COALESCE(u.deleted_at, NOW())::date
          FROM medical_exams m
          WHERE m.company_id = u.company_id
            AND m.user_id = p_user_id
            AND m.deleted_at IS NULL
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

    await queryRunner.query(`
      DO $grants$
      BEGIN
        REVOKE EXECUTE ON FUNCTION public.gdpr_delete_user_data(uuid) FROM PUBLIC;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app') THEN
          REVOKE EXECUTE ON FUNCTION public.gdpr_delete_user_data(uuid) FROM sgs_app;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_admin') THEN
          GRANT EXECUTE ON FUNCTION public.gdpr_delete_user_data(uuid) TO sgs_admin;
        END IF;
      END
      $grants$
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (
      queryRunner.connection.options.type === 'sqlite' ||
      queryRunner.connection.options.type === 'better-sqlite3'
    ) {
      return;
    }

    // Restaura a definição da migration 440 antes de remover pt_acessos,
    // evitando que gdpr_delete_user_data referencie uma tabela inexistente.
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
              p_user_id IN (t.user_id, t.auditado_por_id, t.responsavel_tecnico_id)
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
              -- Supervisores que registraram prorrogações NR-33 permanecem retidos com a PT.
              OR EXISTS (
                SELECT 1 FROM pt_prorrogacoes pr
                WHERE pr.pt_id = p.id
                  AND pr.prorrogado_por_id = p_user_id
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
          UNION ALL
          SELECT m.company_id,
                 CASE
                   WHEN EXISTS (
                     SELECT 1 FROM medical_exams m_max
                     WHERE m_max.company_id = u.company_id
                       AND m_max.user_id = p_user_id
                       AND m_max.deleted_at IS NULL
                       AND m_max.exposicao_anexo_v = 'substancia_quimica_cancerigena'
                   ) THEN 'medical_exam_carcinogen'
                   WHEN EXISTS (
                     SELECT 1 FROM medical_exams m_max
                     WHERE m_max.company_id = u.company_id
                       AND m_max.user_id = p_user_id
                       AND m_max.deleted_at IS NULL
                       AND m_max.exposicao_anexo_v = 'radiacao_ionizante'
                   ) THEN 'medical_exam_radiation'
                   ELSE 'medical_exam'
                 END,
                 m.id,
                 COALESCE(u.deleted_at, NOW())::date
          FROM medical_exams m
          WHERE m.company_id = u.company_id
            AND m.user_id = p_user_id
            AND m.deleted_at IS NULL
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

    await queryRunner.query(`DROP TABLE IF EXISTS "pt_acessos"`);
  }
}
