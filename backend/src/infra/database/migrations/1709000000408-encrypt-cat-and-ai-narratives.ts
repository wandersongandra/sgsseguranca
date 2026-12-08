import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  decryptSensitiveValue,
  encryptSensitiveValue,
} from '../../../shared/security/field-encryption.util';

const PREFIX = 'enc:v1:';
const BATCH_SIZE = 200;

type SensitiveColumn = { name: string; kind: 'text' | 'json' };
type DataRow = { id: string; [key: string]: unknown };

const TARGETS: Array<{ table: string; columns: SensitiveColumn[] }> = [
  {
    table: 'cats',
    columns: [
      { name: 'descricao', kind: 'text' },
      { name: 'local_ocorrencia', kind: 'text' },
      { name: 'pessoas_envolvidas', kind: 'json' },
      { name: 'attachments', kind: 'json' },
      { name: 'acao_imediata', kind: 'text' },
      { name: 'investigacao_detalhes', kind: 'text' },
      { name: 'causa_raiz', kind: 'text' },
      { name: 'plano_acao_fechamento', kind: 'text' },
      { name: 'licoes_aprendidas', kind: 'text' },
      { name: 'pdf_original_name', kind: 'text' },
    ],
  },
  {
    table: 'ai_interactions',
    columns: [
      { name: 'question', kind: 'text' },
      { name: 'response', kind: 'json' },
      { name: 'error_message', kind: 'text' },
      { name: 'human_review_reason', kind: 'text' },
    ],
  },
];

function jsonCiphertext(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.startsWith(PREFIX)) return value;
  const serialized = JSON.stringify(value);
  if (serialized === undefined) return null;
  const encrypted = encryptSensitiveValue(serialized);
  return encrypted?.startsWith(PREFIX) ? encrypted : null;
}

async function migrateTable(
  queryRunner: QueryRunner,
  target: (typeof TARGETS)[number],
  direction: 'encrypt' | 'decrypt',
): Promise<void> {
  const cols = target.columns.map(({ name }) => `"${name}"`).join(', ');
  const needsWork = target.columns
    .map(({ name, kind }) => {
      if (direction === 'encrypt') {
        return kind === 'text'
          ? `("${name}" IS NOT NULL AND btrim("${name}") <> '' AND "${name}" NOT LIKE '${PREFIX}%')`
          : `("${name}" IS NOT NULL AND jsonb_typeof("${name}") <> 'null' AND NOT (jsonb_typeof("${name}") = 'string' AND "${name}" #>> '{}' LIKE '${PREFIX}%'))`;
      }
      return kind === 'text'
        ? `("${name}" LIKE '${PREFIX}%')`
        : `(jsonb_typeof("${name}") = 'string' AND "${name}" #>> '{}' LIKE '${PREFIX}%')`;
    })
    .join(' OR ');
  let lastId = '';

  for (;;) {
    const rows = (await queryRunner.query(
      `SELECT id, ${cols} FROM public."${target.table}"
       WHERE id::text > $1 AND (${needsWork})
       ORDER BY id::text LIMIT $2`,
      [lastId, BATCH_SIZE],
    )) as DataRow[];
    if (rows.length === 0) break;

    for (const row of rows) {
      const sets: string[] = [];
      const values: unknown[] = [];
      for (const column of target.columns) {
        const value = row[column.name];
        if (direction === 'encrypt') {
          if (column.kind === 'text') {
            if (typeof value !== 'string' || value.startsWith(PREFIX)) continue;
            const encrypted = encryptSensitiveValue(value);
            if (encrypted?.startsWith(PREFIX)) {
              values.push(encrypted);
              sets.push(`"${column.name}" = $${values.length}`);
            }
          } else {
            const encrypted = jsonCiphertext(value);
            if (encrypted) {
              values.push(JSON.stringify(encrypted));
              sets.push(`"${column.name}" = $${values.length}::jsonb`);
            }
          }
          continue;
        }

        if (column.kind === 'text') {
          if (typeof value !== 'string' || !value.startsWith(PREFIX)) continue;
          const plaintext = decryptSensitiveValue(value);
          if (plaintext === null)
            throw new Error(
              `0408 could not decrypt ${target.table}.${column.name} for ${row.id}`,
            );
          values.push(plaintext);
          sets.push(`"${column.name}" = $${values.length}`);
        } else {
          if (typeof value !== 'string' || !value.startsWith(PREFIX)) continue;
          const plaintext = decryptSensitiveValue(value);
          if (plaintext === null)
            throw new Error(
              `0408 could not decrypt ${target.table}.${column.name} for ${row.id}`,
            );
          values.push(JSON.stringify(JSON.parse(plaintext) as unknown));
          sets.push(`"${column.name}" = $${values.length}::jsonb`);
        }
      }
      if (sets.length > 0) {
        const snapshots = target.columns.map((column) => {
          const value = row[column.name];
          return column.kind === 'json' && value !== null && value !== undefined
            ? JSON.stringify(value)
            : value;
        });
        const comparisons = target.columns.map((column, index) => {
          const position = values.length + index + 1;
          const cast = column.kind === 'json' ? '::jsonb' : '';
          return `"${column.name}" IS NOT DISTINCT FROM $${position}${cast}`;
        });
        values.push(...snapshots, row.id);
        await queryRunner.query(
          `UPDATE public."${target.table}" SET ${sets.join(', ')} WHERE id = $${values.length} AND ${comparisons.join(' AND ')}`,
          values,
        );
      }
    }
    lastId = rows[rows.length - 1].id;
  }

  const [{ remaining: remainingRows }] = (await queryRunner.query(`
    SELECT COUNT(*)::text AS remaining
    FROM public."${target.table}"
    WHERE ${needsWork}
  `)) as Array<{ remaining: string }>;
  if (Number(remainingRows) > 0) {
    throw new Error(
      direction === 'encrypt'
        ? `0408 left ${remainingRows} unencrypted rows in ${target.table}; retry after verifying all writers use the encrypted-column transformer`
        : `0408 could not decrypt ${remainingRows} rows in ${target.table}; retry after verifying no concurrent encrypted writes`,
    );
  }
}

/**
 * Deploy the dual-read transformer to every API/worker instance first. Then
 * enable FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED everywhere and run this
 * migration. The transformer keeps old plaintext readable during rollout.
 */
export class EncryptCatAndAiNarratives1709000000408 implements MigrationInterface {
  name = 'EncryptCatAndAiNarratives1709000000408';
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (
      process.env.FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED?.trim().toLowerCase() !==
      'true'
    ) {
      throw new Error(
        '0408 requires FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED=true after all application instances support encrypted-column reads',
      );
    }
    const encryptionProbe = encryptSensitiveValue('0408-key-preflight');
    if (!encryptionProbe?.startsWith(PREFIX)) {
      throw new Error('0408 requires active field encryption and a valid key');
    }

    await queryRunner.query(`SET lock_timeout = '5s'`);
    try {
      await queryRunner.query(`
        DROP INDEX IF EXISTS public.idx_ai_interactions_response_gin
      `);
    } finally {
      await queryRunner.query(`RESET lock_timeout`);
    }

    for (const target of TARGETS) {
      await migrateTable(queryRunner, target, 'encrypt');
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const target of [...TARGETS].reverse()) {
      await migrateTable(queryRunner, target, 'decrypt');
    }
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_ai_interactions_response_gin
      ON public.ai_interactions USING gin (response)
      WHERE response IS NOT NULL
    `);
  }
}
