import type { MigrationInterface, QueryRunner } from 'typeorm';
import { HardenRuntimeEvidencePrivileges1709000000442 } from '../migrations/1709000000442-harden-runtime-evidence-privileges';

async function readStatements(
  migration: MigrationInterface,
  direction: 'up' | 'down' = 'up',
): Promise<string[]> {
  const query = jest.fn().mockResolvedValue(undefined);
  await migration[direction]({
    connection: { options: { type: 'postgres' } },
    query,
  } as unknown as QueryRunner);
  return (query.mock.calls as [string][]).map(([sql]) =>
    sql.replace(/\s+/g, ' ').trim(),
  );
}

describe('0442 privilégios de evidência do runtime', () => {
  const migration: MigrationInterface =
    new HardenRuntimeEvidencePrivileges1709000000442();

  it('revoga mutações diretas das tabelas de histórico', async () => {
    const sql = (await readStatements(migration)).join('\n');

    expect(sql).toContain(
      'REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM sgs_app',
    );
    expect(sql).toContain('GRANT SELECT, INSERT ON TABLE public.%I TO sgs_app');
    for (const table of [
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
      'pt_prorrogacoes',
    ]) {
      expect(sql).toContain(`'${table}'`);
    }
    expect(sql).toContain("to_regclass('public.consent_versions')");
  });

  it('preserva apenas as mutações usadas pelos serviços de estado', async () => {
    const sql = (await readStatements(migration)).join('\n');

    expect(sql).toContain(
      'REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.audit_logs FROM sgs_app',
    );
    expect(sql).toContain(
      'REVOKE DELETE, TRUNCATE ON TABLE public.pdf_integrity_records FROM sgs_app',
    );
    expect(sql).toContain(
      'REVOKE DELETE, TRUNCATE ON TABLE public.signatures FROM sgs_app',
    );
    expect(sql).toContain(
      'REVOKE TRUNCATE ON TABLE public.document_registry FROM sgs_app',
    );
    expect(sql).toContain(
      'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.consent_versions FROM sgs_app',
    );
  });

  it('o down devolve só o que o runtime tinha antes', async () => {
    const sql = (await readStatements(migration, 'down')).join('\n');

    expect(sql).toContain('GRANT UPDATE, DELETE ON TABLE public.%I TO sgs_app');
    expect(sql).not.toContain('TRUNCATE');
    for (const table of [
      'forensic_trail_events',
      'rdo_audit_events',
      'consent_versions',
    ]) {
      expect(sql).not.toContain(table);
    }
  });

  it('é no-op em SQLite', async () => {
    const query = jest.fn();
    const runner = {
      connection: { options: { type: 'better-sqlite3' } },
      query,
    } as unknown as QueryRunner;

    await migration.up(runner);
    await migration.down?.(runner);

    expect(query).not.toHaveBeenCalled();
  });
});
