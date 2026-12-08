import type { QueryRunner } from 'typeorm';
import { RepairArrUniqueIndex1709000000411 } from '../migrations/1709000000411-repair-arr-unique-index';

type QueryRunnerDouble = Pick<QueryRunner, 'query'> & {
  query: jest.MockedFunction<QueryRunner['query']>;
};

const validIndexState = {
  index_exists: true,
  is_unique: true,
  is_valid: true,
  is_ready: true,
  is_btree: true,
  belongs_to_arrs: true,
  key_expressions: ['company_id', 'document_code'],
  predicate: '(document_code IS NOT NULL) AND (deleted_at IS NULL)',
};

function createQueryRunner(
  states: Array<Record<string, unknown> | undefined>,
): QueryRunnerDouble {
  const query = jest.fn() as jest.MockedFunction<QueryRunner['query']>;
  const indexStates = [...states];
  query.mockImplementation((sql: string) => {
    if (sql.includes('AS table_exists')) {
      return Promise.resolve([{ table_exists: true }]);
    }
    if (sql.includes('pg_class index_relation')) {
      const state = indexStates.shift();
      return Promise.resolve(state ? [state] : []);
    }
    return Promise.resolve(undefined);
  });
  return { query };
}

describe('0411 ARR unique-index repair contract', () => {
  it('recognizes the expected scoped unique-index definition', () => {
    expect(
      RepairArrUniqueIndex1709000000411.hasExpectedDefinition(validIndexState),
    ).toBe(true);
  });

  it('rebuilds a matching invalid index concurrently and verifies it afterward', async () => {
    const queryRunner = createQueryRunner([
      { ...validIndexState, is_valid: false },
      validIndexState,
    ]);

    await new RepairArrUniqueIndex1709000000411().up(
      queryRunner as unknown as QueryRunner,
    );

    expect(queryRunner.query.mock.calls[2]?.[0]).toContain(
      'REINDEX INDEX CONCURRENTLY public."UQ_arrs_document_code_company_active"',
    );
  });

  it('creates and verifies a missing index concurrently', async () => {
    const queryRunner = createQueryRunner([undefined, validIndexState]);

    await new RepairArrUniqueIndex1709000000411().up(
      queryRunner as unknown as QueryRunner,
    );

    expect(queryRunner.query.mock.calls[2]?.[0]).toContain(
      'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS',
    );
  });

  it('fails closed when the same index name has another definition', async () => {
    const queryRunner = createQueryRunner([
      { ...validIndexState, key_expressions: ['document_code'] },
    ]);

    await expect(
      new RepairArrUniqueIndex1709000000411().up(
        queryRunner as unknown as QueryRunner,
      ),
    ).rejects.toThrow('0411 found a conflicting definition');
    expect(queryRunner.query).toHaveBeenCalledTimes(2);
  });

  it('does not drop the scoped index during rollback', async () => {
    await new RepairArrUniqueIndex1709000000411().down();
  });
});
