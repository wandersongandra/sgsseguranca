import type { MigrationInterface, QueryRunner } from 'typeorm';
import { ExtendEpiAndTrainingDocumentRetention1709000000434 } from '../migrations/1709000000434-extend-epi-and-training-document-retention';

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

describe('0434 EPI and training document retention migration contract', () => {
  const migration: MigrationInterface =
    new ExtendEpiAndTrainingDocumentRetention1709000000434();

  it('só estende o prazo de documento ainda guardado', async () => {
    const { query, queryRunner } = createQueryRunner();

    await migration.up(queryRunner);

    const statements = (query.mock.calls as [string][]).map(([sql]) =>
      sql.replace(/\s+/g, ' ').trim(),
    );
    expect(statements).toEqual([
      'UPDATE public.document_registry ' +
        "SET expires_at = document_date + INTERVAL '20 years' " +
        "WHERE module IN ('epi', 'training') AND status = 'ACTIVE' " +
        "AND expires_at < document_date + INTERVAL '20 years'",
      'UPDATE public.document_registry ' +
        "SET expires_at = document_date + INTERVAL '5 years' " +
        "WHERE status = 'ACTIVE' " +
        "AND expires_at >= document_date + INTERVAL '1825 days' " +
        "AND expires_at < document_date + INTERVAL '5 years'",
    ]);
  });

  it('não encurta o prazo ao reverter', async () => {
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
