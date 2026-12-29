import type { MigrationInterface, QueryRunner } from 'typeorm';
import { AddPetNr33TablesAndColumns1709000000440 } from '../migrations/1709000000440-add-pet-nr33-tables-and-columns';

async function readStatements(
  migration: MigrationInterface,
  driver = 'postgres',
): Promise<string[]> {
  const query = jest.fn().mockResolvedValue(undefined);
  await migration.up({
    connection: { options: { type: driver } },
    query,
  } as unknown as QueryRunner);
  return (query.mock.calls as [string][]).map(([sql]) =>
    sql.replace(/\s+/g, ' ').trim(),
  );
}

describe('0440 PET NR-33 tables and columns migration contract', () => {
  const migration: MigrationInterface =
    new AddPetNr33TablesAndColumns1709000000440();

  it('declara transaction = false por utilizar CREATE INDEX CONCURRENTLY', () => {
    expect(
      (migration as unknown as { transaction?: boolean }).transaction,
    ).toBe(false);
  });

  it('adiciona colunas e CHECK de motivo_encerramento em pts', async () => {
    const sql = (await readStatements(migration)).join('\n');

    expect(sql).toContain('ALTER TABLE "pts"');
    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS "identificacao_espaco_confinado" text',
    );
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "objetivo_entrada" text');
    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS "motivo_encerramento" varchar(100)',
    );
    expect(sql).toContain('CHK_pts_motivo_encerramento_pet');
    expect(sql).toContain(
      'Substituição de vigia por outro não relacionado na PET',
    );
  });

  it('cria pt_supervisores_entrada, pt_vigias e pt_prorrogacoes com RLS forçado, índices CONCURRENTLY e backup policy', async () => {
    const sql = (await readStatements(migration)).join('\n');

    for (const table of [
      'pt_supervisores_entrada',
      'pt_vigias',
      'pt_prorrogacoes',
    ]) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS "${table}"`);
      expect(sql).toContain(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      expect(sql).toContain(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      expect(sql).toContain(
        `CREATE POLICY "tenant_isolation_policy" ON "${table}"`,
      );
      expect(sql).toContain(
        `CREATE POLICY "sgs_backup_read_0440" ON "${table}" AS PERMISSIVE FOR SELECT TO sgs_backup USING (true)`,
      );
    }

    expect(sql).toContain(
      'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "UQ_pts_id_company_id"',
    );
    expect(sql).toContain(
      'FOREIGN KEY ("pt_id", "company_id") REFERENCES "pts"("id", "company_id")',
    );
    expect(sql).toContain(
      'FOREIGN KEY ("prorrogado_por_id", "company_id") REFERENCES "users"("id", "company_id")',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_supervisores_entrada_user_id"',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_vigias_user_id"',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_prorrogacoes_pt_created"',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_prorrogacoes_company_pt"',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_prorrogacoes_pt_company"',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_prorrogacoes_prorrogado_por_company"',
    );
    expect(sql).toContain(
      'GRANT SELECT, INSERT ON TABLE "pt_prorrogacoes" TO sgs_app',
    );
  });

  it('inclui pt_prorrogacoes na retenção de nomes LGPD mantendo grants restritos', async () => {
    const statements = await readStatements(migration);
    const fn = statements.find((sql) =>
      sql.includes('CREATE OR REPLACE FUNCTION public.gdpr_delete_user_data'),
    );
    const allSql = statements.join('\n');

    expect(fn).toBeDefined();
    expect(fn).toContain('FROM pt_prorrogacoes pr');
    expect(fn).toContain('pr.prorrogado_por_id = p_user_id');
    expect(fn).toContain('Restaurado: foi perdido pela migration 345.');
    expect(fn).toContain('GDPRDeletionService.deleteExpiredData');
    expect(fn).toContain('Quem saiu da APR ou da PT sem');
    expect(fn).toContain(
      'Repetir o pedido não pode guardar o rótulo no lugar do nome.',
    );
    expect(fn).toContain('prorrogações NR-33');
    expect(fn).toContain("SET search_path TO 'public'");
    expect(allSql).toContain(
      'REVOKE EXECUTE ON FUNCTION public.gdpr_delete_user_data(uuid) FROM PUBLIC',
    );
    expect(allSql).toContain(
      'GRANT EXECUTE ON FUNCTION public.gdpr_delete_user_data(uuid) TO sgs_admin',
    );
  });

  it('é no-op em SQLite no up() e no down()', async () => {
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
