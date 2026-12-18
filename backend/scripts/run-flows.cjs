/**
 * Runs every business-flow suite (test/flows/*.flow.e2e-spec.ts) in its own
 * Jest process, one after another, and keeps going after a failure so the
 * flows report covers every module. Exits non-zero if any suite failed.
 *
 * Usage: node scripts/run-flows.cjs [name-filter]
 * FLOWS_REPEAT=n runs the whole set n times (default 1).
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const flowsDir = path.resolve(__dirname, '..', 'test', 'flows');
const filter = process.argv[2] ? new RegExp(process.argv[2]) : null;
const suites = fs
  .readdirSync(flowsDir)
  .filter((name) => name.endsWith('.flow.e2e-spec.ts'))
  .filter((name) => !filter || filter.test(name))
  .sort();

if (suites.length === 0) {
  console.error('[flows] nenhuma suíte encontrada');
  process.exit(1);
}

// A malformed count must fail the run, never skip the suites and pass.
const MAX_ROUNDS = 10;
const rawRounds = (process.env.FLOWS_REPEAT || '').trim();
const rounds = rawRounds ? Number(rawRounds) : 1;
if (!Number.isInteger(rounds) || rounds < 1 || rounds > MAX_ROUNDS) {
  console.error(
    `[flows] FLOWS_REPEAT deve ser um inteiro entre 1 e ${MAX_ROUNDS}`,
  );
  process.exit(1);
}
const failed = [];
for (let round = 1; round <= rounds; round += 1) {
  for (const suite of suites) {
    process.stdout.write(
      `\n[flows] === ${suite}${rounds > 1 ? ` (rodada ${round}/${rounds})` : ''} ===\n`,
    );
    const result = spawnSync(
      process.execPath,
      [
        '--max-old-space-size=5120',
        '--expose-gc',
        path.resolve(__dirname, 'run-jest.cjs'),
        '--config',
        './test/jest-e2e-flows.config.cjs',
        `test/flows/${suite}`,
      ],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          FLOWS_REPEAT_INDEX: String(round - 1),
        },
        cwd: path.resolve(__dirname, '..'),
      },
    );
    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      failed.push(rounds > 1 ? `${suite} (rodada ${round})` : suite);
    }
  }
}

if (failed.length > 0) {
  console.error(`\n[flows] suítes com falha: ${failed.join(', ')}`);
  process.exit(1);
}
console.log(
  `\n[flows] ${suites.length} suítes concluídas sem falha` +
    (rounds > 1 ? ` em ${rounds} rodadas` : ''),
);
