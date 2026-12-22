import type { MigrationInterface, QueryRunner } from 'typeorm';
import { RetainEpiDeliveriesOnGdprErasure1709000000435 } from '../migrations/1709000000435-retain-epi-deliveries-on-gdpr-erasure';

function createQueryRunner(driver = 'postgres') {
  const query = jest.fn().mockResolvedValue(undefined);
  return {
    query,
    queryRunner: {
      connection: { options: { type: driver } },
      query,
    } as unknown as QueryRunner,
  };
}

describe('0435 GDPR erasure migration contract', () => {
  const migration: MigrationInterface =
    new RetainEpiDeliveriesOnGdprErasure1709000000435();

  async function readErasureFunction(): Promise<string> {
    const { query, queryRunner } = createQueryRunner();
    await migration.up(queryRunner);
    const statements = (query.mock.calls as [string][]).map(([sql]) => sql);
    expect(statements).toHaveLength(3);
    expect(statements[0]).toContain(
      'ADD COLUMN IF NOT EXISTS nome_trabalhador text',
    );
    return statements[2].replace(/\s+/g, ' ');
  }

  it('não grava NULL em coluna obrigatória', async () => {
    const sql = await readErasureFunction();

    expect(sql).not.toContain('"userId" = NULL');
    expect(sql).toContain(`"userId" = '00000000-0000-0000-0000-000000000000'`);
    const epiBlock = sql.slice(
      sql.indexOf('UPDATE epi_assignments'),
      sql.indexOf('UPDATE users'),
    );
    expect(epiBlock).not.toContain('user_id = NULL');
  });

  it('guarda o nome na entrega antes de anonimizar o cadastro', async () => {
    const sql = await readErasureFunction();

    const keepsName = sql.indexOf(
      'SET nome_trabalhador = (SELECT nome FROM users WHERE id = p_user_id)',
    );
    expect(keepsName).toBeGreaterThan(-1);
    expect(keepsName).toBeLessThan(sql.indexOf('UPDATE users'));
    // Repetir o pedido não pode trocar o nome guardado pelo cadastro anonimizado.
    expect(sql).toContain('AND nome_trabalhador IS NULL');
    expect(sql).not.toContain('assinatura_entrega =');
  });

  it('continua cobrindo as demais tabelas', async () => {
    const sql = await readErasureFunction();

    for (const label of [
      'audit_logs',
      'user_sessions',
      'document_registry',
      'ai_interactions',
      'user_consents',
      'apr_risk_evidences',
      'pts_text_fields',
      'epi_assignments_retained',
      'users',
    ]) {
      expect(sql).toContain(`'${label}'::text`);
    }
  });

  it('não volta para a versão que falhava', async () => {
    const { query, queryRunner } = createQueryRunner();

    await migration.down(queryRunner);

    expect(query).not.toHaveBeenCalled();
  });

  it.each(['sqlite', 'better-sqlite3'])('é um no-op no %s', async (driver) => {
    const { query, queryRunner } = createQueryRunner(driver);

    await migration.up(queryRunner);

    expect(query).not.toHaveBeenCalled();
  });
});
