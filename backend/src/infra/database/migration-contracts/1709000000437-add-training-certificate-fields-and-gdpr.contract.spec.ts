import type { MigrationInterface, QueryRunner } from 'typeorm';
import { KeepNamesInDocumentsOnGdprErasure1709000000436 } from '../migrations/1709000000436-keep-names-in-documents-on-gdpr-erasure';
import { AddTrainingCertificateFieldsAndGdpr1709000000437 } from '../migrations/1709000000437-add-training-certificate-fields-and-gdpr';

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

describe('0437 training certificate fields & GDPR migration contract', () => {
  const migration: MigrationInterface =
    new AddTrainingCertificateFieldsAndGdpr1709000000437();

  async function readErasureFunction(): Promise<string> {
    const statements = await readStatements(migration);
    return statements[statements.length - 1];
  }

  it('adiciona as quatro colunas opcionais, o índice da FK e a FK multi-tenant do responsável técnico', async () => {
    const sql = (await readStatements(migration)).join('\n');

    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS "conteudo_programatico" text',
    );
    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS "local_realizacao" varchar(255)',
    );
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "instrutores" jsonb');
    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS "responsavel_tecnico_id" uuid',
    );
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "IDX_trainings_responsavel_tecnico_id" ON public.trainings ("responsavel_tecnico_id", "company_id")',
    );
    expect(sql).toContain(
      'FOREIGN KEY ("responsavel_tecnico_id", "company_id") REFERENCES public.users ("id", "company_id") ON DELETE NO ACTION',
    );
  });

  it('inclui responsavel_tecnico_id no bloco de treinamentos de gdpr_delete_user_data() sem alterar o restante da função', async () => {
    const previousStatements = await readStatements(
      new KeepNamesInDocumentsOnGdprErasure1709000000436(),
    );
    const previousFn = previousStatements[previousStatements.length - 1];
    const currentFn = await readErasureFunction();

    expect(currentFn).toContain(
      'p_user_id IN (t.user_id, t.auditado_por_id, t.responsavel_tecnico_id)',
    );
    expect(
      currentFn.replace(
        'p_user_id IN (t.user_id, t.auditado_por_id, t.responsavel_tecnico_id)',
        'p_user_id IN (t.user_id, t.auditado_por_id)',
      ),
    ).toBe(previousFn);
  });

  it('não apaga dados nem nomes retidos ao reverter', async () => {
    const query = jest.fn();

    await migration.down({
      connection: { options: { type: 'postgres' } },
      query,
    } as unknown as QueryRunner);

    expect(query).not.toHaveBeenCalled();
  });

  it.each(['sqlite', 'better-sqlite3'])('é um no-op no %s', async (driver) => {
    await expect(readStatements(migration, driver)).resolves.toEqual([]);
  });
});
