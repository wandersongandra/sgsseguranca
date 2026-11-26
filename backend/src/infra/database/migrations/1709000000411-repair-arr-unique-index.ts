import { MigrationInterface, QueryRunner } from 'typeorm';

type IndexState = {
  index_exists: boolean | string;
  is_unique: boolean | string;
  is_valid: boolean | string;
  is_ready: boolean | string;
  is_btree: boolean | string;
  belongs_to_arrs: boolean | string;
  key_expressions: string[] | string;
  predicate: string | null;
};

const INDEX_NAME = 'UQ_arrs_document_code_company_active';
const EXPECTED_KEYS = ['company_id', 'document_code'];

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

function normalizeSql(value: string | null | undefined): string {
  return String(value || '')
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
function hasExpectedDefinition(state: IndexState | undefined): boolean {
  if (!state || !isTruthy(state.index_exists)) return false;

  const keys = parseKeyExpressions(state.key_expressions).map(normalizeSql);
  return (
    isTruthy(state.belongs_to_arrs) &&
    isTruthy(state.is_unique) &&
    isTruthy(state.is_btree) &&
    keys.length === EXPECTED_KEYS.length &&
    keys.every((key, index) => key === normalizeSql(EXPECTED_KEYS[index])) &&
    normalizeSql(state.predicate) ===
      normalizeSql('document_code IS NOT NULL AND deleted_at IS NULL')
  );
}

async function readIndexState(
  queryRunner: QueryRunner,
): Promise<IndexState | undefined> {
  const rows = (await queryRunner.query(
    `
      SELECT
        true AS index_exists,
        i.indisunique AS is_unique,
        i.indisvalid AS is_valid,
        i.indisready AS is_ready,
        am.amname = 'btree' AS is_btree,
        i.indrelid = to_regclass('public.arrs') AS belongs_to_arrs,
        ARRAY(
          SELECT pg_get_indexdef(i.indexrelid, position, true)
          FROM generate_series(1, i.indnkeyatts) AS key_position(position)
          ORDER BY position
        ) AS key_expressions,
        pg_get_expr(i.indpred, i.indrelid) AS predicate
      FROM pg_class index_relation
      JOIN pg_namespace index_schema ON index_schema.oid = index_relation.relnamespace
      JOIN pg_index i ON i.indexrelid = index_relation.oid
      JOIN pg_am am ON am.oid = index_relation.relam
      WHERE index_schema.nspname = 'public'
        AND index_relation.relname = $1
    `,
    [INDEX_NAME],
  )) as IndexState[];

  return rows[0];
}

export class RepairArrUniqueIndex1709000000411 implements MigrationInterface {
  static readonly hasExpectedDefinition = hasExpectedDefinition;

  name = 'RepairArrUniqueIndex1709000000411';
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    const tableRows = (await queryRunner.query(
      `SELECT to_regclass('public.arrs') IS NOT NULL AS table_exists`,
    )) as Array<{ table_exists: boolean | string }>;
    if (!isTruthy(tableRows[0]?.table_exists)) {
      throw new Error('0411 requires public.arrs');
    }

    let state = await readIndexState(queryRunner);
    if (state && !hasExpectedDefinition(state)) {
      throw new Error(
        `0411 found a conflicting definition for public.${INDEX_NAME}`,
      );
    }

    if (!state) {
      await queryRunner.query(`
        CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "${INDEX_NAME}"
        ON public.arrs (company_id, document_code)
        WHERE document_code IS NOT NULL AND deleted_at IS NULL
      `);
      state = await readIndexState(queryRunner);
    } else if (!isTruthy(state.is_valid) || !isTruthy(state.is_ready)) {
      await queryRunner.query(
        `REINDEX INDEX CONCURRENTLY public."${INDEX_NAME}"`,
      );
      state = await readIndexState(queryRunner);
    }

    if (
      !hasExpectedDefinition(state) ||
      !isTruthy(state?.is_valid) ||
      !isTruthy(state?.is_ready)
    ) {
      throw new Error(
        `0411 could not confirm a valid unique index for public.arrs document codes`,
      );
    }
  }

  public async down(): Promise<void> {
    // Preserve the scoped uniqueness invariant during rollback.
  }
}
