import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const gatePath = resolve(__dirname, '../../../scripts/db-audit-gate.awk');

const auditOutput = (indexRows: string, indexRowCount: string) => `
=== 7.3 indexes ===
| index_name |
(0 rows)
=== 7.6 duplicate indexes ===
| index_name |
(0 rows)
=== 7.7 invalid indexes ===
| table_name | index_name | indisvalid | indisready | indislive |
${indexRows}${indexRowCount}
=== 7.8 tenant foreign keys ===
| constraint_name |
(0 rows)
=== FIM DAS VERIFICACOES ===
`;

const runAuditGate = (input: string) =>
  spawnSync(process.env.AWK_BIN || 'awk', ['-f', gatePath], {
    encoding: 'utf8',
    input,
  });

describe('database SQL audit gate', () => {
  it('rejects invalid, unready, or non-live indexes from block 7.7', () => {
    const result = runAuditGate(
      auditOutput(
        '| public.documents | documents_invalid_idx | f | t | t |\n',
        '(1 row)\n',
      ),
    );

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('7.7');
  });

  it('passes when block 7.7 has no rows', () => {
    const result = runAuditGate(auditOutput('', '(0 rows)\n'));

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
  });

  it('continues to reject positive counts from blocks 1 through 6', () => {
    const result = runAuditGate(
      `=== 1.1 integrity counts ===
| check | total |
| orphaned rows | 2 |
(1 row)
${auditOutput('', '(0 rows)\n')}`,
    );

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('1.1');
  });
});
