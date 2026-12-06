import type { QueryRunner } from 'typeorm';
import { AddCompanyIdToDocumentRegistryCodeIndex1709000000427 } from '../migrations/1709000000427-add-company-id-to-document-registry-code-index';

const INDEX_NAME = 'UQ_document_registry_module_document_code_ci_active';
const NEXT_INDEX_NAME = `${INDEX_NAME}_next`;

const companyScoped = {
  is_unique: true,
  is_valid: true,
  is_ready: true,
  key_expressions: ['company_id', 'module', 'upper(document_code::text)'],
};
const globalScoped = {
  ...companyScoped,
  key_expressions: ['module', 'upper(document_code::text)'],
};

function createQueryRunner(
  statesByName: Record<string, Array<Record<string, unknown> | undefined>>,
) {
  const statements: string[] = [];
  const query = jest.fn((sql: string, parameters?: unknown[]) => {
    if (sql.includes('FROM pg_class index_relation')) {
      const state = statesByName[String(parameters?.[0])]?.shift();
      return Promise.resolve(state ? [state] : []);
    }
    statements.push(sql.replace(/\s+/g, ' ').trim());
    return Promise.resolve(undefined);
  });
  return { queryRunner: { query } as unknown as QueryRunner, statements };
}

describe('0427 company-scoped document code index contract', () => {
  const migration = new AddCompanyIdToDocumentRegistryCodeIndex1709000000427();

  it('runs outside a transaction', () => {
    expect(migration.transaction).toBe(false);
  });

  it('only drops the old index after the new one is confirmed valid', async () => {
    const { queryRunner, statements } = createQueryRunner({
      [INDEX_NAME]: [globalScoped],
      [NEXT_INDEX_NAME]: [undefined, companyScoped],
    });

    await migration.up(queryRunner);

    expect(statements).toEqual([
      `DROP INDEX CONCURRENTLY IF EXISTS public."${NEXT_INDEX_NAME}"`,
      expect.stringContaining(
        `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "${NEXT_INDEX_NAME}" ON public.document_registry ("company_id", "module"`,
      ),
      `DROP INDEX CONCURRENTLY IF EXISTS public."${INDEX_NAME}"`,
      `ALTER INDEX public."${NEXT_INDEX_NAME}" RENAME TO "${INDEX_NAME}"`,
    ]);
  });

  it('keeps the old index when the new one cannot be confirmed', async () => {
    const { queryRunner, statements } = createQueryRunner({
      [INDEX_NAME]: [globalScoped],
      [NEXT_INDEX_NAME]: [undefined, { ...companyScoped, is_valid: false }],
    });

    await expect(migration.up(queryRunner)).rejects.toThrow(
      '0427 could not confirm',
    );

    expect(statements).not.toContain(
      `DROP INDEX CONCURRENTLY IF EXISTS public."${INDEX_NAME}"`,
    );
  });

  it('finishes an interrupted run by renaming the index already built', async () => {
    const { queryRunner, statements } = createQueryRunner({
      [INDEX_NAME]: [undefined],
      [NEXT_INDEX_NAME]: [companyScoped],
    });

    await migration.up(queryRunner);

    expect(statements).toEqual([
      `DROP INDEX CONCURRENTLY IF EXISTS public."${INDEX_NAME}"`,
      `ALTER INDEX public."${NEXT_INDEX_NAME}" RENAME TO "${INDEX_NAME}"`,
    ]);
  });

  it('does nothing to an index that is already company scoped', async () => {
    const { queryRunner, statements } = createQueryRunner({
      [INDEX_NAME]: [companyScoped],
    });

    await migration.up(queryRunner);

    expect(statements).toEqual([
      `DROP INDEX CONCURRENTLY IF EXISTS public."${NEXT_INDEX_NAME}"`,
    ]);
  });
});
