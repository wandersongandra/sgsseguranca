import type { MigrationInterface, QueryRunner } from 'typeorm';
import { ERASED_PERSON_NAME } from '../../../modules/users/document-people';
import { KeepNamesInDocumentsOnGdprErasure1709000000436 } from '../migrations/1709000000436-keep-names-in-documents-on-gdpr-erasure';
import { RetainEpiDeliveriesOnGdprErasure1709000000435 } from '../migrations/1709000000435-retain-epi-deliveries-on-gdpr-erasure';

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

describe('0436 retained names migration contract', () => {
  const migration: MigrationInterface =
    new KeepNamesInDocumentsOnGdprErasure1709000000436();

  async function readErasureFunction(): Promise<string> {
    const statements = await readStatements(migration);
    return statements[statements.length - 1];
  }

  it('isola os nomes por empresa e deixa o runtime só lendo', async () => {
    const sql = (await readStatements(migration)).join('\n');

    expect(sql).toContain(
      'ALTER TABLE public.document_retained_names ENABLE ROW LEVEL SECURITY',
    );
    expect(sql).toContain(
      'ALTER TABLE public.document_retained_names FORCE ROW LEVEL SECURITY',
    );
    expect(sql).toContain(
      'USING (company_id = current_company() OR is_super_admin() = true) WITH CHECK (company_id = current_company() OR is_super_admin() = true)',
    );
    expect(sql).toContain(
      'REVOKE ALL ON public.document_retained_names FROM sgs_app; GRANT SELECT ON public.document_retained_names TO sgs_app;',
    );
    expect(sql).not.toMatch(/GRANT [A-Z, ]*INSERT[^;]*TO sgs_app/);
    // Sem policy própria o backup lógico sairia sem estas linhas.
    expect(sql).toContain('FOR SELECT TO sgs_backup USING (true)');
  });

  it('guarda o nome antes de anonimizar o cadastro', async () => {
    const sql = await readErasureFunction();

    const keepsNames = sql.indexOf('INSERT INTO document_retained_names');
    expect(keepsNames).toBeGreaterThan(-1);
    expect(keepsNames).toBeLessThan(sql.indexOf('UPDATE users SET'));
    expect(sql).toContain(
      'ON CONFLICT (module, document_id, user_id) DO NOTHING',
    );
  });

  it('usa o mesmo rótulo que o sistema procura na leitura', async () => {
    const sql = await readErasureFunction();

    expect(sql).toContain(`SET nome = '${ERASED_PERSON_NAME}'`);
    expect(sql).toContain(`AND u.nome <> '${ERASED_PERSON_NAME}'`);
  });

  it('só guarda nome nos documentos que a norma manda arquivar', async () => {
    const sql = await readErasureFunction();
    const insert = sql.slice(
      sql.indexOf('INSERT INTO document_retained_names'),
      sql.indexOf('ON CONFLICT (module'),
    );

    for (const table of ['trainings', 'aprs', 'pts', 'arrs']) {
      expect(insert).toContain(`FROM ${table} `);
    }
    expect(insert).not.toMatch(/FROM (dds|dids|rdos|checklists|audits) /);
    // Quem estava na lista da APR ou da PT e saiu sem assinar não participou.
    expect(insert).not.toMatch(/apr_participants|pt_executantes/);
  });

  it('não muda o resto da função de exclusão', async () => {
    const previous = await readStatements(
      new RetainEpiDeliveriesOnGdprErasure1709000000435(),
    );
    const sql = await readErasureFunction();
    const before = previous[previous.length - 1];
    const untilEpi = (text: string) =>
      text.slice(0, text.indexOf("SELECT 'epi_assignments_retained'::text"));
    const afterName = (text: string) => text.slice(text.indexOf('cpf = NULL'));

    expect(untilEpi(sql)).toBe(untilEpi(before));
    expect(afterName(sql)).toBe(afterName(before));
  });

  it('não apaga os nomes guardados ao reverter', async () => {
    const query = jest.fn();

    await migration.down({ query } as unknown as QueryRunner);

    expect(query).not.toHaveBeenCalled();
  });

  it.each(['sqlite', 'better-sqlite3'])('é um no-op no %s', async (driver) => {
    await expect(readStatements(migration, driver)).resolves.toEqual([]);
  });
});
