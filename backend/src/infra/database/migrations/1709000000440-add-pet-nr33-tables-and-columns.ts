import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * PET (NR-33 / Portaria MTP 1.690/2022):
 * - Colunas em `pts`: `identificacao_espaco_confinado`, `objetivo_entrada` e `motivo_encerramento`.
 * - Tabelas relacionais `pt_supervisores_entrada` e `pt_vigias` com RLS tenant + escopo de vínculo.
 * - Tabela append-only `pt_prorrogacoes` para prorrogações NR-33 33.5.12.1 com RLS e índices CONCURRENTLY.
 * - Atualiza `public.gdpr_delete_user_data(uuid)` para incluir `pt_prorrogacoes.prorrogado_por_id` na retenção de PT.
 */
export class AddPetNr33TablesAndColumns1709000000440 implements MigrationInterface {
  name = 'AddPetNr33TablesAndColumns1709000000440';
  public readonly transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (
      queryRunner.connection.options.type === 'sqlite' ||
      queryRunner.connection.options.type === 'better-sqlite3'
    ) {
      return;
    }

    await queryRunner.query(`
      ALTER TABLE "pts"
        ADD COLUMN IF NOT EXISTS "identificacao_espaco_confinado" text,
        ADD COLUMN IF NOT EXISTS "objetivo_entrada" text,
        ADD COLUMN IF NOT EXISTS "motivo_encerramento" varchar(100)
    `);

    await queryRunner.query(`
      DO $chk$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conrelid = 'public.pts'::regclass
            AND conname = 'CHK_pts_motivo_encerramento_pet'
        ) THEN
          ALTER TABLE "pts"
            ADD CONSTRAINT "CHK_pts_motivo_encerramento_pet"
            CHECK (
              "motivo_encerramento" IS NULL OR "motivo_encerramento" IN (
                'Atividades concluídas',
                'Condição não prevista',
                'Saída de todos os trabalhadores do espaço confinado',
                'Substituição de vigia por outro não relacionado na PET'
              )
            );
        END IF;
      END
      $chk$
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "pt_supervisores_entrada" (
        "pt_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        CONSTRAINT "PK_pt_supervisores_entrada" PRIMARY KEY ("pt_id", "user_id"),
        CONSTRAINT "FK_pt_supervisores_entrada_pt_id" FOREIGN KEY ("pt_id") REFERENCES "pts"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_pt_supervisores_entrada_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "pt_vigias" (
        "pt_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        CONSTRAINT "PK_pt_vigias" PRIMARY KEY ("pt_id", "user_id"),
        CONSTRAINT "FK_pt_vigias_pt_id" FOREIGN KEY ("pt_id") REFERENCES "pts"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_pt_vigias_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "UQ_pts_id_company_id"
      ON "pts" ("id", "company_id")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "pt_prorrogacoes" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "company_id" uuid NOT NULL,
        "pt_id" uuid NOT NULL,
        "prorrogado_por_id" uuid NOT NULL,
        "data_hora_fim_anterior" timestamptz NOT NULL,
        "nova_data_hora_fim" timestamptz NOT NULL,
        "mesmas_atividades_e_riscos" boolean NOT NULL,
        "intervalos_parada_retomada" text NOT NULL,
        "mesmos_trabalhadores_vigias_supervisores" boolean NOT NULL,
        "continuidade_e_substituicoes" text NOT NULL,
        "monitoramento_continuo_atmosfera" boolean NOT NULL,
        "presenca_continua_vigia" boolean NOT NULL,
        "medidas_prevencao_reavaliadas" boolean NOT NULL,
        "leitura_id" varchar(120),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_pt_prorrogacoes" PRIMARY KEY ("id"),
        CONSTRAINT "FK_pt_prorrogacoes_company_id" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_pt_prorrogacoes_pt_id" FOREIGN KEY ("pt_id", "company_id") REFERENCES "pts"("id", "company_id") ON DELETE CASCADE,
        CONSTRAINT "FK_pt_prorrogacoes_prorrogado_por_id" FOREIGN KEY ("prorrogado_por_id", "company_id") REFERENCES "users"("id", "company_id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_pt_prorrogacoes_nova_fim_maior" CHECK ("nova_data_hora_fim" > "data_hora_fim_anterior")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_supervisores_entrada_user_id"
      ON "pt_supervisores_entrada" ("user_id")
    `);
    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_vigias_user_id"
      ON "pt_vigias" ("user_id")
    `);
    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_prorrogacoes_pt_created"
      ON "pt_prorrogacoes" ("pt_id", "created_at")
    `);
    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_prorrogacoes_company_pt"
      ON "pt_prorrogacoes" ("company_id", "pt_id")
    `);
    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_prorrogacoes_pt_company"
      ON "pt_prorrogacoes" ("pt_id", "company_id")
    `);
    await queryRunner.query(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_prorrogacoes_prorrogado_por_company"
      ON "pt_prorrogacoes" ("prorrogado_por_id", "company_id")
    `);

    for (const table of ['pt_supervisores_entrada', 'pt_vigias']) {
      const policyScopeName =
        table === 'pt_supervisores_entrada'
          ? 'pt_supervisor_entrada_relation_scope_0440'
          : 'pt_vigia_relation_scope_0440';

      await queryRunner.query(
        `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(
        `ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(
        `DROP POLICY IF EXISTS "tenant_isolation_policy" ON "${table}"`,
      );
      await queryRunner.query(`
        CREATE POLICY "tenant_isolation_policy"
        ON "${table}"
        AS PERMISSIVE FOR ALL
        USING (
          EXISTS (
            SELECT 1 FROM "pts" p
            WHERE p.id = "${table}"."pt_id"
              AND (p.company_id = current_company() OR is_super_admin() = true)
          )
        )
        WITH CHECK (
          EXISTS (
            SELECT 1 FROM "pts" p
            WHERE p.id = "${table}"."pt_id"
              AND (p.company_id = current_company() OR is_super_admin() = true)
          )
        )
      `);
      await queryRunner.query(
        `DROP POLICY IF EXISTS "${policyScopeName}" ON "${table}"`,
      );
      await queryRunner.query(`
        CREATE POLICY "${policyScopeName}"
        ON "${table}"
        AS RESTRICTIVE FOR ALL
        USING (
          current_user = 'sgs_backup' OR (
            EXISTS (
              SELECT 1 FROM "pts" parent
              WHERE parent.id = "${table}"."pt_id"
                AND (parent.company_id = current_company() OR is_super_admin() = true)
            )
            AND EXISTS (
              SELECT 1 FROM "users" related
              WHERE related.id = "${table}"."user_id"
                AND (related.company_id = current_company() OR is_super_admin() = true)
            )
          )
        )
        WITH CHECK (
          EXISTS (
            SELECT 1 FROM "pts" parent
            WHERE parent.id = "${table}"."pt_id"
              AND (parent.company_id = current_company() OR is_super_admin() = true)
          )
          AND EXISTS (
            SELECT 1 FROM "users" related
            WHERE related.id = "${table}"."user_id"
              AND (related.company_id = current_company() OR is_super_admin() = true)
          )
        )
      `);
    }

    await queryRunner.query(
      `ALTER TABLE "pt_prorrogacoes" ENABLE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(
      `ALTER TABLE "pt_prorrogacoes" FORCE ROW LEVEL SECURITY`,
    );
    await queryRunner.query(
      `DROP POLICY IF EXISTS "tenant_isolation_policy" ON "pt_prorrogacoes"`,
    );
    await queryRunner.query(`
      CREATE POLICY "tenant_isolation_policy"
      ON "pt_prorrogacoes"
      AS PERMISSIVE FOR ALL
      USING ("company_id" = current_company() OR is_super_admin() = true)
      WITH CHECK ("company_id" = current_company() OR is_super_admin() = true)
    `);
    await queryRunner.query(
      `DROP POLICY IF EXISTS "pt_prorrogacao_relation_scope_0440" ON "pt_prorrogacoes"`,
    );
    await queryRunner.query(`
      CREATE POLICY "pt_prorrogacao_relation_scope_0440"
      ON "pt_prorrogacoes"
      AS RESTRICTIVE FOR ALL
      USING (
        current_user = 'sgs_backup' OR (
          EXISTS (
            SELECT 1 FROM "pts" parent
            WHERE parent.id = "pt_prorrogacoes"."pt_id"
              AND parent.company_id = "pt_prorrogacoes"."company_id"
          )
          AND EXISTS (
            SELECT 1 FROM "users" related
            WHERE related.id = "pt_prorrogacoes"."prorrogado_por_id"
              AND related.company_id = "pt_prorrogacoes"."company_id"
          )
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM "pts" parent
          WHERE parent.id = "pt_prorrogacoes"."pt_id"
            AND parent.company_id = "pt_prorrogacoes"."company_id"
        )
        AND EXISTS (
          SELECT 1 FROM "users" related
          WHERE related.id = "pt_prorrogacoes"."prorrogado_por_id"
            AND related.company_id = "pt_prorrogacoes"."company_id"
        )
      )
    `);

    await queryRunner.query(`
      DO $grants$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "pt_supervisores_entrada", "pt_vigias" TO sgs_app;
          GRANT SELECT, INSERT ON TABLE "pt_prorrogacoes" TO sgs_app;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_admin') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "pt_supervisores_entrada", "pt_vigias", "pt_prorrogacoes" TO sgs_admin;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_backup') THEN
          GRANT SELECT ON TABLE "pt_supervisores_entrada", "pt_vigias", "pt_prorrogacoes" TO sgs_backup;
          DROP POLICY IF EXISTS "sgs_backup_read_0440" ON "pt_supervisores_entrada";
          CREATE POLICY "sgs_backup_read_0440" ON "pt_supervisores_entrada" AS PERMISSIVE FOR SELECT TO sgs_backup USING (true);
          DROP POLICY IF EXISTS "sgs_backup_read_0440" ON "pt_vigias";
          CREATE POLICY "sgs_backup_read_0440" ON "pt_vigias" AS PERMISSIVE FOR SELECT TO sgs_backup USING (true);
          DROP POLICY IF EXISTS "sgs_backup_read_0440" ON "pt_prorrogacoes";
          CREATE POLICY "sgs_backup_read_0440" ON "pt_prorrogacoes" AS PERMISSIVE FOR SELECT TO sgs_backup USING (true);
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

    await queryRunner.query(`DROP TABLE IF EXISTS "pt_prorrogacoes"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_pts_id_company_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "pt_vigias"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "pt_supervisores_entrada"`);
    await queryRunner.query(`
      ALTER TABLE "pts"
        DROP CONSTRAINT IF EXISTS "CHK_pts_motivo_encerramento_pet",
        DROP COLUMN IF EXISTS "motivo_encerramento",
        DROP COLUMN IF EXISTS "objetivo_entrada",
        DROP COLUMN IF EXISTS "identificacao_espaco_confinado"
    `);
  }
}
