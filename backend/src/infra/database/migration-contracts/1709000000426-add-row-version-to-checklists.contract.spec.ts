import { getMetadataArgsStorage } from 'typeorm';
import type { QueryRunner } from 'typeorm';
import { Checklist } from '../../../modules/checklists/entities/checklist.entity';
import {
  AddRowVersionToChecklists1709000000426,
  CHECKLISTS_TABLE,
} from '../migrations/1709000000426-add-row-version-to-checklists';

type QueryRunnerDouble = {
  query: jest.Mock;
  hasTable: jest.Mock;
  connection: { options: { type: string } };
};

function createQueryRunner(
  options: { driver?: string; tableMissing?: boolean } = {},
): QueryRunnerDouble {
  return {
    connection: { options: { type: options.driver ?? 'postgres' } },
    hasTable: jest.fn(() => Promise.resolve(!options.tableMissing)),
    query: jest.fn().mockResolvedValue(undefined),
  };
}

const asQueryRunner = (double: QueryRunnerDouble) =>
  double as unknown as QueryRunner;

const normalize = (sql: unknown): string => String(sql).replace(/\s+/g, ' ');

describe('0426 checklists row_version migration contract', () => {
  it('adiciona row_version NOT NULL DEFAULT 1, idempotente e sem reescrever dados', async () => {
    const queryRunner = createQueryRunner();
    const migration = new AddRowVersionToChecklists1709000000426();

    await migration.up(asQueryRunner(queryRunner));

    const alters = queryRunner.query.mock.calls
      .map(([sql]) => normalize(sql))
      .filter((sql) => sql.startsWith('ALTER TABLE'));
    expect(alters).toEqual([
      `ALTER TABLE "${CHECKLISTS_TABLE}" ADD COLUMN IF NOT EXISTS "row_version" integer NOT NULL DEFAULT 1`,
    ]);
  });

  it('usa lock_timeout curto antes do ALTER para não bloquear o tráfego da tabela', async () => {
    const queryRunner = createQueryRunner();
    const migration = new AddRowVersionToChecklists1709000000426();

    await migration.up(asQueryRunner(queryRunner));

    const statements = queryRunner.query.mock.calls.map(([sql]) =>
      normalize(sql),
    );
    const lockAt = statements.findIndex((sql) =>
      sql.includes("lock_timeout = '5s'"),
    );
    const alterAt = statements.findIndex((sql) =>
      sql.startsWith('ALTER TABLE'),
    );
    expect(lockAt).toBe(0);
    expect(lockAt).toBeLessThan(alterAt);
  });

  it('falha fechado, sem alterar nada, se a tabela não existir', async () => {
    const queryRunner = createQueryRunner({ tableMissing: true });
    const migration = new AddRowVersionToChecklists1709000000426();

    await expect(migration.up(asQueryRunner(queryRunner))).rejects.toThrow(
      '0426 requires table checklists',
    );
    expect(queryRunner.query).not.toHaveBeenCalled();
  });

  it('é um no-op no SQLite', async () => {
    const queryRunner = createQueryRunner({ driver: 'better-sqlite3' });
    const migration = new AddRowVersionToChecklists1709000000426();

    await migration.up(asQueryRunner(queryRunner));
    await migration.down(asQueryRunner(queryRunner));

    expect(queryRunner.query).not.toHaveBeenCalled();
  });

  it('down remove só a coluna adicionada', async () => {
    const queryRunner = createQueryRunner();
    const migration = new AddRowVersionToChecklists1709000000426();

    await migration.down(asQueryRunner(queryRunner));

    const drops = queryRunner.query.mock.calls
      .map(([sql]) => normalize(sql))
      .filter((sql) => sql.startsWith('ALTER TABLE'));
    expect(drops).toEqual([
      `ALTER TABLE "${CHECKLISTS_TABLE}" DROP COLUMN IF EXISTS "row_version"`,
    ]);
  });
});

describe('0426 checklists row_version entity contract', () => {
  it('Checklist declara @VersionColumn mapeada para a coluna row_version', () => {
    const column = getMetadataArgsStorage().columns.find(
      (candidate) =>
        candidate.target === Checklist &&
        candidate.propertyName === 'row_version',
    );

    expect(column?.mode).toBe('version');
    expect(column?.options.name).toBe('row_version');
  });
});
