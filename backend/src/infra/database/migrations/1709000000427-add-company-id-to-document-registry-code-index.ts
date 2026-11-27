import { MigrationInterface, QueryRunner } from 'typeorm';

type IndexState = {
  is_unique: boolean | string;
  is_valid: boolean | string;
  is_ready: boolean | string;
  key_expressions: string[] | string;
};

const INDEX_NAME = 'UQ_document_registry_module_document_code_ci_active';
const NEXT_INDEX_NAME = `${INDEX_NAME}_next`;
const EXPECTED_KEYS = ['company_id', 'module', 'upper(document_code::text)'];

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

function normalizeSql(value: string): string {
  return value
    .toLowerCase()
    .replaceAll('"', '')
    .replace(/[\s()]/g, '');
}

function parseKeyExpressions(value: string[] | string): string[] {
  if (Array.isArray(value)) return value;
  const trimmed = value.replace(/^\{|\}$/g, '');
  return trimmed ? trimmed.split(',') : [];
}

// Não exportar funções daqui: o TypeORM as carregaria como migrations.
function isCompanyScoped(state: IndexState | undefined): boolean {
  if (!state) return false;
  const keys = parseKeyExpressions(state.key_expressions).map(normalizeSql);
  return (
    isTruthy(state.is_unique) &&
    isTruthy(state.is_valid) &&
    isTruthy(state.is_ready) &&
    keys.length === EXPECTED_KEYS.length &&
    keys.every((key, index) => key === normalizeSql(EXPECTED_KEYS[index]))
  );
}

async function readIndexState(
  queryRunner: QueryRunner,
  indexName: string,
): Promise<IndexState | undefined> {
  const rows = (await queryRunner.query(
    `
      SELECT
        i.indisunique AS is_unique,
        i.indisvalid AS is_valid,
        i.indisready AS is_ready,
        ARRAY(
          SELECT pg_get_indexdef(i.indexrelid, position, true)
          FROM generate_series(1, i.indnkeyatts) AS key_position(position)
          ORDER BY position
        ) AS key_expressions
      FROM pg_class index_relation
      JOIN pg_namespace index_schema ON index_schema.oid = index_relation.relnamespace
      JOIN pg_index i ON i.indexrelid = index_relation.oid
      WHERE index_schema.nspname = 'public'
        AND index_relation.relname = $1
    `,
    [indexName],
  )) as IndexState[];

  return rows[0];
}

/**
 * F22 — o código documental passa a ser único por empresa.
 *
 * O código de alguns documentos é um número que só é único dentro da empresa
 * (a PT usa o próprio `numero`), então o índice global em
 * (module, upper(document_code)) impedia a segunda empresa de emitir o PDF.
 *
 * O índice novo é criado ao lado do antigo e só depois assume o nome dele: a
 * tabela nunca fica sem proteção de unicidade, inclusive se a migration for
 * interrompida e repetida.
 */
export class AddCompanyIdToDocumentRegistryCodeIndex1709000000427 implements MigrationInterface {
  name = 'AddCompanyIdToDocumentRegistryCodeIndex1709000000427';
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (isCompanyScoped(await readIndexState(queryRunner, INDEX_NAME))) {
      await queryRunner.query(
        `DROP INDEX CONCURRENTLY IF EXISTS public."${NEXT_INDEX_NAME}"`,
      );
      return;
    }

    let next = await readIndexState(queryRunner, NEXT_INDEX_NAME);
    if (!isCompanyScoped(next)) {
      // Sobra inválida de uma criação concorrente interrompida.
      await queryRunner.query(
        `DROP INDEX CONCURRENTLY IF EXISTS public."${NEXT_INDEX_NAME}"`,
      );
      await queryRunner.query(`
        CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "${NEXT_INDEX_NAME}"
        ON public.document_registry ("company_id", "module", upper("document_code"::text))
        WHERE "deleted_at" IS NULL AND "document_code" IS NOT NULL
      `);
      next = await readIndexState(queryRunner, NEXT_INDEX_NAME);
    }
    if (!isCompanyScoped(next)) {
      throw new Error(
        `0427 could not confirm a valid unique index for public.document_registry`,
      );
    }

    await queryRunner.query(
      `DROP INDEX CONCURRENTLY IF EXISTS public."${INDEX_NAME}"`,
    );
    await queryRunner.query(
      `ALTER INDEX public."${NEXT_INDEX_NAME}" RENAME TO "${INDEX_NAME}"`,
    );
  }

  public async down(): Promise<void> {
    // Voltar à unicidade global falharia se duas empresas já repetiram um código.
  }
}
