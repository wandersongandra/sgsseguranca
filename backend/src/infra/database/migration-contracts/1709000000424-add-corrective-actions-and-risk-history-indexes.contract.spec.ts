import type { QueryRunner } from 'typeorm';
import {
  AddCorrectiveActionsAndRiskHistoryIndexes1709000000424,
  EXPECTED_INDEXES,
} from '../migrations/1709000000424-add-corrective-actions-and-risk-history-indexes';

type QueryRunnerDouble = {
  query: jest.Mock;
  hasTable: jest.Mock;
  hasColumn: jest.Mock;
  connection: { options: { type: string } };
};

function createQueryRunner(
  options: {
    driver?: string;
    invalidIndexes?: string[];
    hasTable?: (table: string) => boolean;
    hasColumn?: (table: string, column: string) => boolean;
  } = {},
): QueryRunnerDouble {
  const invalid = new Set(options.invalidIndexes ?? []);
  return {
    connection: { options: { type: options.driver ?? 'postgres' } },
    hasTable: jest.fn((table: string) =>
      Promise.resolve(options.hasTable ? options.hasTable(table) : true),
    ),
    hasColumn: jest.fn((table: string, column: string) =>
      Promise.resolve(
        options.hasColumn ? options.hasColumn(table, column) : true,
      ),
    ),
    query: jest.fn((sql: string, params?: unknown[]) => {
      if (/FROM pg_index/.test(sql)) {
        return Promise.resolve(invalid.has(String(params?.[0])) ? [{}] : []);
      }
      return Promise.resolve(undefined);
    }),
  };
}

const asQueryRunner = (double: QueryRunnerDouble) =>
  double as unknown as QueryRunner;

const normalize = (sql: unknown): string => String(sql).replace(/\s+/g, ' ');

const statements = (double: QueryRunnerDouble): string[] =>
  double.query.mock.calls.map(([sql]) => normalize(sql));

describe('0424 corrective_actions / risk_history indexes migration contract', () => {
  it('runs outside a transaction, as CONCURRENTLY requires', () => {
    const migration =
      new AddCorrectiveActionsAndRiskHistoryIndexes1709000000424();

    expect(migration.transaction).toBe(false);
  });

  it('creates every index CONCURRENTLY IF NOT EXISTS, never plain or unconditional', async () => {
    const queryRunner = createQueryRunner();
    const migration =
      new AddCorrectiveActionsAndRiskHistoryIndexes1709000000424();

    await migration.up(asQueryRunner(queryRunner));

    const creates = statements(queryRunner).filter((sql) =>
      sql.startsWith('CREATE'),
    );
    expect(creates).toHaveLength(EXPECTED_INDEXES.length);
    for (const sql of creates) {
      expect(sql).toMatch(/^CREATE INDEX CONCURRENTLY IF NOT EXISTS "/);
    }
    expect(creates.join('\n')).not.toMatch(/CREATE UNIQUE/);
  });

  it('covers the corrective_actions query shapes and the risk_history FK', async () => {
    const queryRunner = createQueryRunner();
    const migration =
      new AddCorrectiveActionsAndRiskHistoryIndexes1709000000424();

    await migration.up(asQueryRunner(queryRunner));

    const creates = statements(queryRunner).filter((sql) =>
      sql.startsWith('CREATE'),
    );
    const find = (name: string) =>
      creates.find((sql) => sql.includes(`"${name}"`)) ?? '';

    expect(find('IDX_corrective_actions_company_due_active')).toContain(
      'ON "corrective_actions" ("company_id", "due_date") WHERE "deleted_at" IS NULL',
    );
    expect(find('IDX_corrective_actions_company_site_due_active')).toContain(
      '("company_id", "site_id", "due_date") WHERE "deleted_at" IS NULL',
    );
    expect(find('IDX_corrective_actions_company_source_active')).toContain(
      '("company_id", "source_type", "source_id") WHERE "deleted_at" IS NULL AND "source_id" IS NOT NULL',
    );
    expect(find('IDX_corrective_actions_responsible_user')).toContain(
      '("responsible_user_id") WHERE "responsible_user_id" IS NOT NULL',
    );
    expect(find('IDX_risk_history_risk_created')).toContain(
      'ON "risk_history" ("risk_id", "created_at" DESC)',
    );
  });

  it('does not add redundant indexes on tables already covered by 0024/0203/0120', () => {
    const tables = new Set(EXPECTED_INDEXES.map((index) => index.table));

    expect(tables).toEqual(new Set(['corrective_actions', 'risk_history']));
  });

  it('uses unique, convention-following names so IF NOT EXISTS cannot collide with older indexes', () => {
    const names = EXPECTED_INDEXES.map((index) => index.name);

    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name).toMatch(/^IDX_[a-z_]+$/);
    }
  });

  it('drops an INVALID leftover of the same name before recreating it', async () => {
    const leftover = 'IDX_corrective_actions_company_due_active';
    const queryRunner = createQueryRunner({ invalidIndexes: [leftover] });
    const migration =
      new AddCorrectiveActionsAndRiskHistoryIndexes1709000000424();

    await migration.up(asQueryRunner(queryRunner));

    const all = statements(queryRunner);
    const dropAt = all.findIndex(
      (sql) =>
        sql.includes('DROP INDEX CONCURRENTLY') && sql.includes(leftover),
    );
    const createAt = all.findIndex(
      (sql) => sql.startsWith('CREATE') && sql.includes(`"${leftover}"`),
    );
    expect(dropAt).toBeGreaterThanOrEqual(0);
    expect(dropAt).toBeLessThan(createAt);
    // Só o índice inválido é removido; os válidos são deixados em paz.
    expect(all.filter((sql) => sql.includes('DROP INDEX'))).toHaveLength(1);
  });

  it('fails closed when a required table is missing', async () => {
    const queryRunner = createQueryRunner({
      hasTable: (table) => table !== 'risk_history',
    });
    const migration =
      new AddCorrectiveActionsAndRiskHistoryIndexes1709000000424();

    await expect(migration.up(asQueryRunner(queryRunner))).rejects.toThrow(
      '0424 requires table risk_history',
    );
  });

  it('fails closed when a required column is missing, before creating that index', async () => {
    const queryRunner = createQueryRunner({
      hasColumn: (table, column) =>
        !(table === 'corrective_actions' && column === 'source_id'),
    });
    const migration =
      new AddCorrectiveActionsAndRiskHistoryIndexes1709000000424();

    await expect(migration.up(asQueryRunner(queryRunner))).rejects.toThrow(
      '0424 requires column corrective_actions.source_id',
    );
    expect(
      statements(queryRunner).some(
        (sql) =>
          sql.startsWith('CREATE') && sql.includes('company_source_active'),
      ),
    ).toBe(false);
  });

  it('is a no-op on SQLite, which has no CONCURRENTLY', async () => {
    const queryRunner = createQueryRunner({ driver: 'better-sqlite3' });
    const migration =
      new AddCorrectiveActionsAndRiskHistoryIndexes1709000000424();

    await migration.up(asQueryRunner(queryRunner));
    await migration.down(asQueryRunner(queryRunner));

    expect(queryRunner.query).not.toHaveBeenCalled();
  });

  it('drops exactly the indexes it created, CONCURRENTLY and IF EXISTS', async () => {
    const queryRunner = createQueryRunner();
    const migration =
      new AddCorrectiveActionsAndRiskHistoryIndexes1709000000424();

    await migration.down(asQueryRunner(queryRunner));

    const drops = statements(queryRunner);
    expect(drops).toHaveLength(EXPECTED_INDEXES.length);
    for (const index of EXPECTED_INDEXES) {
      expect(drops).toContain(
        `DROP INDEX CONCURRENTLY IF EXISTS "${index.name}"`,
      );
    }
  });
});
