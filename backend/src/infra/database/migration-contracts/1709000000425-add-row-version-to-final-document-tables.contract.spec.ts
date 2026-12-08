import { getMetadataArgsStorage } from 'typeorm';
import type { QueryRunner } from 'typeorm';
import { Apr } from '../../../modules/aprs/entities/apr.entity';
import { Audit } from '../../../modules/audits/entities/audit.entity';
import { Cat } from '../../../modules/cats/entities/cat.entity';
import { Did } from '../../../modules/dids/entities/did.entity';
import { Rdo } from '../../../modules/rdos/entities/rdo.entity';
import { ServiceOrder } from '../../../modules/service-orders/entities/service-order.entity';
import { Training } from '../../../modules/trainings/entities/training.entity';
import {
  AddRowVersionToFinalDocumentTables1709000000425,
  ROW_VERSIONED_TABLES,
} from '../migrations/1709000000425-add-row-version-to-final-document-tables';

type QueryRunnerDouble = {
  query: jest.Mock;
  hasTable: jest.Mock;
  connection: { options: { type: string } };
};

function createQueryRunner(
  options: { driver?: string; missingTable?: string } = {},
): QueryRunnerDouble {
  return {
    connection: { options: { type: options.driver ?? 'postgres' } },
    hasTable: jest.fn((table: string) =>
      Promise.resolve(table !== options.missingTable),
    ),
    query: jest.fn().mockResolvedValue(undefined),
  };
}

const asQueryRunner = (double: QueryRunnerDouble) =>
  double as unknown as QueryRunner;

const normalize = (sql: unknown): string => String(sql).replace(/\s+/g, ' ');

describe('0425 row_version migration contract', () => {
  it('adiciona row_version NOT NULL DEFAULT 1 a cada tabela, idempotente e sem reescrever dados', async () => {
    const queryRunner = createQueryRunner();
    const migration = new AddRowVersionToFinalDocumentTables1709000000425();

    await migration.up(asQueryRunner(queryRunner));

    const alters = queryRunner.query.mock.calls
      .map(([sql]) => normalize(sql))
      .filter((sql) => sql.startsWith('ALTER TABLE'));
    expect(alters).toHaveLength(ROW_VERSIONED_TABLES.length);
    for (const table of ROW_VERSIONED_TABLES) {
      expect(alters).toContain(
        `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "row_version" integer NOT NULL DEFAULT 1`,
      );
    }
  });

  it('usa lock_timeout curto antes dos ALTER para não bloquear o tráfego da tabela', async () => {
    const queryRunner = createQueryRunner();
    const migration = new AddRowVersionToFinalDocumentTables1709000000425();

    await migration.up(asQueryRunner(queryRunner));

    const statements = queryRunner.query.mock.calls.map(([sql]) =>
      normalize(sql),
    );
    const lockAt = statements.findIndex((sql) =>
      sql.includes("lock_timeout = '5s'"),
    );
    const firstAlterAt = statements.findIndex((sql) =>
      sql.startsWith('ALTER TABLE'),
    );
    expect(lockAt).toBe(0);
    expect(lockAt).toBeLessThan(firstAlterAt);
  });

  it('falha fechado, sem alterar nada, se uma das tabelas não existir', async () => {
    const queryRunner = createQueryRunner({ missingTable: 'cats' });
    const migration = new AddRowVersionToFinalDocumentTables1709000000425();

    await expect(migration.up(asQueryRunner(queryRunner))).rejects.toThrow(
      '0425 requires table cats',
    );
    expect(queryRunner.query).not.toHaveBeenCalled();
  });

  it('é um no-op no SQLite', async () => {
    const queryRunner = createQueryRunner({ driver: 'better-sqlite3' });
    const migration = new AddRowVersionToFinalDocumentTables1709000000425();

    await migration.up(asQueryRunner(queryRunner));
    await migration.down(asQueryRunner(queryRunner));

    expect(queryRunner.query).not.toHaveBeenCalled();
  });

  it('down remove só a coluna adicionada, de cada tabela', async () => {
    const queryRunner = createQueryRunner();
    const migration = new AddRowVersionToFinalDocumentTables1709000000425();

    await migration.down(asQueryRunner(queryRunner));

    const drops = queryRunner.query.mock.calls
      .map(([sql]) => normalize(sql))
      .filter((sql) => sql.startsWith('ALTER TABLE'));
    expect(drops).toHaveLength(ROW_VERSIONED_TABLES.length);
    for (const table of ROW_VERSIONED_TABLES) {
      expect(drops).toContain(
        `ALTER TABLE "${table}" DROP COLUMN IF EXISTS "row_version"`,
      );
    }
  });
});

describe('0425 row_version entity contract', () => {
  const entities: ReadonlyArray<readonly [string, object]> = [
    ['aprs', Apr],
    ['rdos', Rdo],
    ['audits', Audit],
    ['dids', Did],
    ['trainings', Training],
    ['cats', Cat],
    ['service_orders', ServiceOrder],
  ];

  it('cobre exatamente as tabelas da migration', () => {
    expect(entities.map(([table]) => table).sort()).toEqual(
      [...ROW_VERSIONED_TABLES].sort(),
    );
  });

  it.each(entities)(
    '%s declara @VersionColumn mapeada para a coluna row_version',
    (_table, target) => {
      const column = getMetadataArgsStorage().columns.find(
        (candidate) =>
          candidate.target === target &&
          candidate.propertyName === 'row_version',
      );

      expect(column?.mode).toBe('version');
      expect(column?.options.name).toBe('row_version');
    },
  );
});
