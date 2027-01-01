import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Mantém o role de runtime no menor conjunto de privilégios compatível com os
 * fluxos existentes. O default privilege do bootstrap continua amplo para as
 * tabelas transacionais, portanto as tabelas que guardam prova precisam de uma
 * revogação explícita sempre que são criadas.
 *
 * Não há trigger de mutação nas tabelas abaixo. Várias delas são filhas com
 * ON DELETE CASCADE de documentos que ainda podem ser removidos enquanto estão
 * pendentes; um trigger também bloquearia o cascade. A proteção contra edição
 * direta do runtime vem do catálogo de privilégios. As trilhas que são
 * realmente append-only e não dependem desses cascades já têm o padrão de
 * trigger em forensic_trail_events e rdo_audit_events.
 */
export class HardenRuntimeEvidencePrivileges1709000000442
  implements MigrationInterface
{
  name = 'HardenRuntimeEvidencePrivileges1709000000442';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (
      queryRunner.connection.options.type === 'sqlite' ||
      queryRunner.connection.options.type === 'better-sqlite3'
    ) {
      return;
    }

    await queryRunner.query(`
      DO $privileges$
      DECLARE
        table_name text;
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app'
        ) THEN
          RETURN;
        END IF;

        FOREACH table_name IN ARRAY ARRAY[
          'pt_acessos',
          'apr_logs',
          'apr_approval_records',
          'dds_approval_records',
          'forensic_trail_events',
          'rdo_audit_events',
          'document_registry_versions',
          'privacy_request_events',
          'risk_history',
          'user_consents',
          'pt_prorrogacoes'
        ]
        LOOP
          IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
            EXECUTE format(
              'GRANT SELECT, INSERT ON TABLE public.%I TO sgs_app',
              table_name
            );
            EXECUTE format(
              'REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM sgs_app',
              table_name
            );
          END IF;
        END LOOP;

        -- audit_logs é expurgado pelo job de retenção, mas não é editado.
        IF to_regclass('public.audit_logs') IS NOT NULL THEN
          REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.audit_logs FROM sgs_app;
        END IF;

        -- consent_versions é catálogo imutável para o runtime. A restauração
        -- privilegiada usa sgs_admin; sgs_app só precisa consultar versões.
        IF to_regclass('public.consent_versions') IS NOT NULL THEN
          GRANT SELECT ON TABLE public.consent_versions TO sgs_app;
          REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.consent_versions FROM sgs_app;
        END IF;

        -- pdf_integrity_records usa upsert por hash; UPDATE é necessário para
        -- completar os metadados, mas DELETE/TRUNCATE não fazem parte do fluxo.
        IF to_regclass('public.pdf_integrity_records') IS NOT NULL THEN
          REVOKE DELETE, TRUNCATE ON TABLE public.pdf_integrity_records FROM sgs_app;
        END IF;

        -- Assinaturas são removidas logicamente por softDelete (deleted_at).
        -- A permissão de UPDATE permanece explicitamente documentada no
        -- catálogo; DELETE físico e TRUNCATE não são usados pelo runtime.
        IF to_regclass('public.signatures') IS NOT NULL THEN
          REVOKE DELETE, TRUNCATE ON TABLE public.signatures FROM sgs_app;
        END IF;

        -- document_registry é o estado atual do documento: o serviço cria,
        -- atualiza e remove a referência em uma transação governada.
        IF to_regclass('public.document_registry') IS NOT NULL THEN
          REVOKE TRUNCATE ON TABLE public.document_registry FROM sgs_app;
        END IF;
      END
      $privileges$
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (
      queryRunner.connection.options.type === 'sqlite' ||
      queryRunner.connection.options.type === 'better-sqlite3'
    ) {
      return;
    }

    await queryRunner.query(`
      DO $privileges$
      DECLARE
        table_name text;
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app'
        ) THEN
          RETURN;
        END IF;

        FOREACH table_name IN ARRAY ARRAY[
          'pt_acessos',
          'apr_logs',
          'apr_approval_records',
          'dds_approval_records',
          'forensic_trail_events',
          'rdo_audit_events',
          'document_registry_versions',
          'privacy_request_events',
          'risk_history',
          'user_consents',
          'pt_prorrogacoes'
        ]
        LOOP
          IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
            EXECUTE format(
              'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO sgs_app',
              table_name
            );
          END IF;
        END LOOP;

        IF to_regclass('public.audit_logs') IS NOT NULL THEN
          GRANT UPDATE, DELETE ON TABLE public.audit_logs TO sgs_app;
        END IF;
        IF to_regclass('public.pdf_integrity_records') IS NOT NULL THEN
          GRANT DELETE ON TABLE public.pdf_integrity_records TO sgs_app;
        END IF;
        IF to_regclass('public.signatures') IS NOT NULL THEN
          GRANT DELETE ON TABLE public.signatures TO sgs_app;
        END IF;
        IF to_regclass('public.consent_versions') IS NOT NULL THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.consent_versions TO sgs_app;
        END IF;
      END
      $privileges$
    `);
  }
}
