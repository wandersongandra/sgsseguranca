import type { QueryRunner } from 'typeorm';
import { getMetadataArgsStorage } from 'typeorm';
import {
  AddTokenHashToPublicValidationGrants1709000000438,
  TOKEN_HASH_INDEX_NAME,
} from '../migrations/1709000000438-add-token-hash-to-public-validation-grants';
import { PublicValidationGrant } from '../../../shared/entities/public-validation-grant.entity';

type QueryRunnerDouble = {
  connection: { options: { type: string } };
  hasTable: jest.Mock<Promise<boolean>, [string]>;
  query: jest.Mock<Promise<unknown>, [string, unknown[]?]>;
  statements: () => string[];
};

function makeRunner(options?: {
  driver?: string;
  hasTable?: boolean;
  invalidIndex?: boolean;
}): QueryRunnerDouble {
  const recorded: string[] = [];
  const query = jest.fn((sql: string, params?: unknown[]) => {
    const normalized = String(sql).replace(/\s+/g, ' ').trim();
    if (/FROM pg_index/.test(normalized)) {
      const requested = typeof params?.[0] === 'string' ? params[0] : '';
      return Promise.resolve(
        options?.invalidIndex && requested === TOKEN_HASH_INDEX_NAME
          ? [{ exists: 1 }]
          : [],
      );
    }
    recorded.push(normalized);
    return Promise.resolve([]);
  });

  return {
    connection: { options: { type: options?.driver ?? 'postgres' } },
    hasTable: jest.fn((_table: string) =>
      Promise.resolve(options?.hasTable ?? true),
    ),
    query,
    statements: () => [...recorded],
  };
}

describe('Migration 1709000000438 — token_hash em public_validation_grants (contrato)', () => {
  const migration = new AddTokenHashToPublicValidationGrants1709000000438();

  it('roda fora de transação para suportar CREATE UNIQUE INDEX CONCURRENTLY', () => {
    expect(migration.transaction).toBe(false);
    expect(migration.name).toBe(
      'AddTokenHashToPublicValidationGrants1709000000438',
    );
  });

  it('adiciona coluna nullable token_hash com ADD COLUMN IF NOT EXISTS e cria índice único CONCURRENTLY', async () => {
    const runner = makeRunner();
    await migration.up(runner as unknown as QueryRunner);

    const statements = runner.statements();
    expect(
      statements.some((sql) =>
        /^ALTER TABLE public\."public_validation_grants" ADD COLUMN IF NOT EXISTS "token_hash" varchar\(64\)$/i.test(
          sql,
        ),
      ),
    ).toBe(true);
    expect(
      statements.some((sql) =>
        new RegExp(
          `^CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "${TOKEN_HASH_INDEX_NAME}" ON public\\."public_validation_grants" \\("token_hash"\\) WHERE "token_hash" IS NOT NULL$`,
          'i',
        ).test(sql),
      ),
    ).toBe(true);
    expect(statements.some((sql) => /DROP INDEX CONCURRENTLY/i.test(sql))).toBe(
      false,
    );
    expect(statements.some((sql) => /SET LOCAL/i.test(sql))).toBe(false);
    expect(
      statements.some((sql) => /^SET lock_timeout = '5s'$/i.test(sql)),
    ).toBe(true);
    expect(statements.some((sql) => /^RESET lock_timeout$/i.test(sql))).toBe(
      true,
    );
  });

  it('descarta índice inválido (indisvalid = false) deixado por tentativa anterior antes de recriar', async () => {
    const runner = makeRunner({ invalidIndex: true });
    await migration.up(runner as unknown as QueryRunner);

    const statements = runner.statements();
    const dropAt = statements.findIndex((sql) =>
      sql.includes(
        `DROP INDEX CONCURRENTLY IF EXISTS public."${TOKEN_HASH_INDEX_NAME}"`,
      ),
    );
    const createAt = statements.findIndex((sql) =>
      sql.includes(
        `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "${TOKEN_HASH_INDEX_NAME}"`,
      ),
    );

    expect(dropAt).toBeGreaterThanOrEqual(0);
    expect(createAt).toBeGreaterThan(dropAt);
  });

  it('falha fechado se a tabela public_validation_grants não existir', async () => {
    const runner = makeRunner({ hasTable: false });
    await expect(
      migration.up(runner as unknown as QueryRunner),
    ).rejects.toThrow(/public_validation_grants/i);
    expect(runner.query).not.toHaveBeenCalled();
  });

  it('não faz nada em sqlite e better-sqlite3', async () => {
    for (const driver of ['sqlite', 'better-sqlite3']) {
      const runner = makeRunner({ driver });
      await migration.up(runner as unknown as QueryRunner);
      await migration.down(runner as unknown as QueryRunner);
      expect(runner.query).not.toHaveBeenCalled();
    }
  });

  it('down() remove o índice com CONCURRENTLY e a coluna token_hash', async () => {
    const runner = makeRunner();
    await migration.down(runner as unknown as QueryRunner);

    const statements = runner.statements();
    const dropIndexAt = statements.findIndex((sql) =>
      sql.includes(
        `DROP INDEX CONCURRENTLY IF EXISTS public."${TOKEN_HASH_INDEX_NAME}"`,
      ),
    );
    const dropColumnAt = statements.findIndex((sql) =>
      sql.includes(
        'ALTER TABLE public."public_validation_grants" DROP COLUMN IF EXISTS "token_hash"',
      ),
    );
    expect(dropIndexAt).toBeGreaterThanOrEqual(0);
    expect(dropColumnAt).toBeGreaterThan(dropIndexAt);
  });

  it('espelha a coluna token_hash na entidade PublicValidationGrant', () => {
    const column = getMetadataArgsStorage().columns.find(
      (col) =>
        col.target === PublicValidationGrant &&
        col.propertyName === 'token_hash',
    );
    expect(column).toBeDefined();
    expect(column?.options.type).toBe('varchar');
    expect(column?.options.length).toBe(64);
    expect(column?.options.nullable).toBe(true);
  });
});
