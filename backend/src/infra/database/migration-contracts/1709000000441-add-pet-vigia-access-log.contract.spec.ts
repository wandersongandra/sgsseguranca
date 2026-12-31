import type { MigrationInterface, QueryRunner } from 'typeorm';
import { AddPetVigiaAccessLog1709000000441 } from '../migrations/1709000000441-add-pet-vigia-access-log';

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

describe('0441 PET vigia access log migration contract', () => {
  const migration: MigrationInterface = new AddPetVigiaAccessLog1709000000441();

  it('declara transaction = false por utilizar CREATE INDEX CONCURRENTLY', () => {
    expect(
      (migration as unknown as { transaction?: boolean }).transaction,
    ).toBe(false);
  });

  it('cria tabela pt_acessos append-only com FKs compostas, CHECKs, índices CONCURRENTLY e RLS forçado', async () => {
    const sql = (await readStatements(migration)).join('\n');

    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "pt_acessos"');
    expect(sql).toContain('"tipo" varchar(20) NOT NULL');
    expect(sql).toContain('"registrado_em" timestamptz NOT NULL DEFAULT now()');
    expect(sql).toContain('CHK_pt_acessos_tipo');
    expect(sql).toContain('CHK_pt_acessos_campos_por_tipo');
    expect(sql).toContain(
      'FOREIGN KEY ("pt_id", "company_id") REFERENCES "pts"("id", "company_id") ON DELETE CASCADE',
    );
    expect(sql).toContain(
      'FOREIGN KEY ("executante_id", "company_id") REFERENCES "users"("id", "company_id") ON DELETE RESTRICT',
    );
    expect(sql).toContain(
      'FOREIGN KEY ("registrado_por_id", "company_id") REFERENCES "users"("id", "company_id") ON DELETE RESTRICT',
    );
    expect(sql).toContain(
      'FOREIGN KEY ("referencia_acesso_id", "pt_id", "company_id") REFERENCES "pt_acessos"("id", "pt_id", "company_id") ON DELETE RESTRICT',
    );

    expect(sql).toContain(
      'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "UQ_pt_acessos_id_pt_company"',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_pt_registrado"',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_company_pt"',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_pt_company"',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_executante_company"',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_registrado_por_company"',
    );
    expect(sql).toContain(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_pt_acessos_referencia_pt_company"',
    );

    expect(sql).toContain('ALTER TABLE "pt_acessos" ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ALTER TABLE "pt_acessos" FORCE ROW LEVEL SECURITY');
    expect(sql).toContain(
      'CREATE POLICY "tenant_isolation_policy" ON "pt_acessos"',
    );
    expect(sql).toContain(
      'CREATE POLICY "pt_acesso_relation_scope_0441" ON "pt_acessos"',
    );
    expect(sql).toContain(
      'CREATE POLICY "sgs_backup_read_0441" ON "pt_acessos" AS PERMISSIVE FOR SELECT TO sgs_backup USING (true)',
    );
    expect(sql).toContain(
      'GRANT SELECT, INSERT ON TABLE "pt_acessos" TO sgs_app',
    );
    expect(sql).not.toContain(
      'UPDATE, DELETE ON TABLE "pt_acessos" TO sgs_app',
    );
  });

  it('recria gdpr_delete_user_data preservando comentários da 0440 e adicionando pt_acessos', async () => {
    const statements = await readStatements(migration);
    const fn = statements.find((sql) =>
      sql.includes('CREATE OR REPLACE FUNCTION public.gdpr_delete_user_data'),
    );
    const allSql = statements.join('\n');

    expect(fn).toBeDefined();
    expect(fn).toContain('FROM pt_prorrogacoes pr');
    expect(fn).toContain('FROM pt_acessos pa');
    expect(fn).toContain(
      'p_user_id IN (pa.registrado_por_id, pa.executante_id)',
    );
    expect(fn).toContain('Restaurado: foi perdido pela migration 345.');
    expect(fn).toContain('GDPRDeletionService.deleteExpiredData');
    expect(fn).toContain('Quem saiu da APR ou da PT sem');
    expect(fn).toContain(
      'Repetir o pedido não pode guardar o rótulo no lugar do nome.',
    );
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
