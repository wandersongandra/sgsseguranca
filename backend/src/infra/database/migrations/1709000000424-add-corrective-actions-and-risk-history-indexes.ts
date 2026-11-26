import { MigrationInterface, QueryRunner } from 'typeorm';

type IndexColumn = { name: string; desc?: boolean };

type IndexDefinition = {
  name: string;
  table: string;
  columns: readonly IndexColumn[];
  /** Predicado parcial; precisa referenciar apenas colunas de `predicateColumns`. */
  where?: string;
  predicateColumns?: readonly string[];
};

/**
 * Índices ausentes confirmados na auditoria (F5, backend/docs/database-audit-2026-11.md).
 *
 * Fora desta lista de propósito: `epis`, `machines` e `tools`. A migration 0024
 * já cria `idx_<tabela>_company_created` e `idx_<tabela>_company_status` para
 * toda tabela com essas colunas, e `epis` ainda tem os parciais da 0203/0120.
 *
 * `corrective_actions` — o serviço lista ordenando por `due_date`, filtra por
 * `site_id` para usuários de uma obra, e deduplica por (source_type, source_id)
 * ao criar ação a partir de NC/auditoria. Só existiam (company_id, status),
 * (company_id, created_at) e o parcial por company_id.
 *
 * `risk_history` — FK `risk_id` (ON DELETE CASCADE, migration 0030) sem índice:
 * cada exclusão de risco varre a tabela inteira.
 */
export const EXPECTED_INDEXES: readonly IndexDefinition[] = [
  {
    name: 'IDX_corrective_actions_company_due_active',
    table: 'corrective_actions',
    columns: [{ name: 'company_id' }, { name: 'due_date' }],
    where: '"deleted_at" IS NULL',
    predicateColumns: ['deleted_at'],
  },
  {
    name: 'IDX_corrective_actions_company_site_due_active',
    table: 'corrective_actions',
    columns: [
      { name: 'company_id' },
      { name: 'site_id' },
      { name: 'due_date' },
    ],
    where: '"deleted_at" IS NULL',
    predicateColumns: ['deleted_at'],
  },
  {
    name: 'IDX_corrective_actions_company_source_active',
    table: 'corrective_actions',
    columns: [
      { name: 'company_id' },
      { name: 'source_type' },
      { name: 'source_id' },
    ],
    where: '"deleted_at" IS NULL AND "source_id" IS NOT NULL',
    predicateColumns: ['deleted_at', 'source_id'],
  },
  {
    name: 'IDX_corrective_actions_responsible_user',
    table: 'corrective_actions',
    columns: [{ name: 'responsible_user_id' }],
    where: '"responsible_user_id" IS NOT NULL',
    predicateColumns: ['responsible_user_id'],
  },
  {
    name: 'IDX_risk_history_risk_created',
    table: 'risk_history',
    columns: [{ name: 'risk_id' }, { name: 'created_at', desc: true }],
  },
];

const isSqlite = (queryRunner: QueryRunner): boolean =>
  queryRunner.connection.options.type === 'sqlite' ||
  queryRunner.connection.options.type === 'better-sqlite3';

const columnList = (columns: readonly IndexColumn[]): string =>
  columns
    .map((column) => `"${column.name}"${column.desc ? ' DESC' : ''}`)
    .join(', ');

export class AddCorrectiveActionsAndRiskHistoryIndexes1709000000424 implements MigrationInterface {
  name = 'AddCorrectiveActionsAndRiskHistoryIndexes1709000000424';

  // CREATE/DROP INDEX CONCURRENTLY não rodam dentro de transação.
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) {
      return;
    }

    for (const index of EXPECTED_INDEXES) {
      await this.assertTableShape(queryRunner, index);
      await this.dropInvalidIndex(queryRunner, index.name);

      const predicate = index.where ? ` WHERE ${index.where}` : '';
      await queryRunner.query(
        `CREATE INDEX CONCURRENTLY IF NOT EXISTS "${index.name}"
           ON "${index.table}" (${columnList(index.columns)})${predicate}`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (isSqlite(queryRunner)) {
      return;
    }

    for (const index of [...EXPECTED_INDEXES].reverse()) {
      await queryRunner.query(
        `DROP INDEX CONCURRENTLY IF EXISTS "${index.name}"`,
      );
    }
  }

  /**
   * Falha fechado em vez de pular: tabela ou coluna ausente significa que o
   * schema não é o auditado, e um índice "criado" sobre nada seria enganoso.
   */
  private async assertTableShape(
    queryRunner: QueryRunner,
    index: IndexDefinition,
  ): Promise<void> {
    if (!(await queryRunner.hasTable(index.table))) {
      throw new Error(`0424 requires table ${index.table}`);
    }

    const required = [
      ...index.columns.map((column) => column.name),
      ...(index.predicateColumns ?? []),
    ];
    for (const column of required) {
      if (!(await queryRunner.hasColumn(index.table, column))) {
        throw new Error(`0424 requires column ${index.table}.${column}`);
      }
    }
  }

  /**
   * Um CREATE INDEX CONCURRENTLY interrompido deixa um índice INVALID com o
   * mesmo nome, e `IF NOT EXISTS` o pularia para sempre. Remove-o antes de
   * recriar.
   */
  private async dropInvalidIndex(
    queryRunner: QueryRunner,
    indexName: string,
  ): Promise<void> {
    const invalid = (await queryRunner.query(
      `SELECT 1
         FROM pg_index i
         JOIN pg_class c ON c.oid = i.indexrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = $1
          AND NOT i.indisvalid`,
      [indexName],
    )) as unknown[];

    if (Array.isArray(invalid) && invalid.length > 0) {
      await queryRunner.query(
        `DROP INDEX CONCURRENTLY IF EXISTS public."${indexName}"`,
      );
    }
  }
}
