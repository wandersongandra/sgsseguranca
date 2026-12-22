import type { MigrationInterface, QueryRunner } from 'typeorm';
import { ExtendArrDocumentRetention1709000000433 } from '../migrations/1709000000433-extend-arr-document-retention';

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

describe('0433 ARR document retention migration contract', () => {
  const migration: MigrationInterface =
    new ExtendArrDocumentRetention1709000000433();

  it('só estende o prazo de ARR ainda guardada', async () => {
    const { query, queryRunner } = createQueryRunner();

    await migration.up(queryRunner);

    expect(query).toHaveBeenCalledTimes(1);
    const [[sql]] = query.mock.calls as [[string]];
    expect(sql.replace(/\s+/g, ' ').trim()).toBe(
      'UPDATE public.document_registry ' +
        "SET expires_at = document_date + INTERVAL '1825 days' " +
        "WHERE module = 'arr' AND status = 'ACTIVE' " +
        "AND expires_at < document_date + INTERVAL '1825 days'",
    );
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
