const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const aggregatorPath = path.join(__dirname, 'aggregate-module-reports.cjs');

function runAggregator(caseCount) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sgs-module-aggregate-'));
  try {
    const cases = Object.fromEntries(
      Array.from({ length: caseCount }, (_, index) => [
        `synthetic-case-${String(index + 1).padStart(2, '0')}`,
        'PASS',
      ]),
    );

    for (let shard = 1; shard <= 4; shard += 1) {
      fs.writeFileSync(
        path.join(directory, `modules-report-shard-${shard}.json`),
        JSON.stringify({
          status: 'passed',
          counts: { passed: 0, failed: 0, skipped: 0, timedOut: 0, interrupted: 0 },
        }),
      );
      const shardCases = Object.fromEntries(
        Object.entries(cases).filter((_, index) => index % 4 === shard - 1),
      );
      fs.writeFileSync(
        path.join(directory, `module-cases-shard-${shard}.json`),
        JSON.stringify(shardCases),
      );
    }

    const result = spawnSync(process.execPath, [aggregatorPath], {
      encoding: 'utf8',
      env: { ...process.env, MODULE_REPORT_DIR: directory },
    });
    const report = JSON.parse(
      fs.readFileSync(path.join(directory, 'modules-report.json'), 'utf8'),
    );
    return { exitCode: result.status, report };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('accepts the 80 module cases emitted by the current matrix', () => {
  const { exitCode, report } = runAggregator(80);

  assert.equal(exitCode, 0);
  assert.equal(report.status, 'passed');
  assert.equal(report.routes.total, 80);
  assert.equal(report.routes.failed, 0);
});

test('fails closed when a module case is missing', () => {
  const { exitCode, report } = runAggregator(79);

  assert.equal(exitCode, 1);
  assert.equal(report.status, 'failed');
  assert.equal(report.routes.status, 'FAIL');
});
