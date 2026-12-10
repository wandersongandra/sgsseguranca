const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const SafeModuleReporter = require('./safe-module-reporter.cjs');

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

test('writes sanitized global Playwright errors to the shard report', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sgs-module-reporter-'));
  const previousDirectory = process.env.MODULE_REPORT_DIR;
  const previousShard = process.env.MODULE_SHARD;
  process.env.MODULE_REPORT_DIR = directory;
  process.env.MODULE_SHARD = '2';
  t.after(() => {
    if (previousDirectory === undefined) delete process.env.MODULE_REPORT_DIR;
    else process.env.MODULE_REPORT_DIR = previousDirectory;
    if (previousShard === undefined) delete process.env.MODULE_SHARD;
    else process.env.MODULE_SHARD = previousShard;
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const reporter = new SafeModuleReporter();
  reporter.onBegin({}, { allTests: () => [] });
  reporter.onError(
    new Error(
      [
        'Login failed for 12345678901 user@example.invalid secret=synthetic-secret {"secret":"json-secret"} ',
        'postgresql://db.invalid/sst_test ',
        'https://localhost:8089/auth/login/reset-token?refresh_token=private-value ',
        '{"session":"synthetic-session"} Cookie: session=synthetic-cookie; csrf=synthetic-cookie',
      ].join(''),
    ),
  );
  reporter.onEnd({ status: 'failed' });

  const report = JSON.parse(
    fs.readFileSync(path.join(directory, 'modules-report-shard-2.json'), 'utf8'),
  );
  const serialized = JSON.stringify(report);
  assert.equal(report.globalErrors.length, 1);
  assert.match(serialized, /IDENTIFIER REDACTED/);
  assert.match(serialized, /EMAIL REDACTED/);
  assert.match(serialized, /CREDENTIAL REDACTED/);
  assert.match(serialized, /URL REDACTED/);
  assert.match(serialized, /COOKIE REDACTED/);
  for (const value of [
    '12345678901',
    'user@example.invalid',
    'private-value',
    'synthetic-secret',
    'json-secret',
    'synthetic-session',
    'synthetic-cookie',
    'reset-token',
    'db.invalid',
    'sst_test',
  ]) {
    assert.equal(serialized.includes(value), false);
  }
});

test('forwards only allowlisted module route diagnostics from worker stderr', () => {
  const reporter = new SafeModuleReporter();
  const originalWrite = process.stderr.write;
  let output = '';
  process.stderr.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    reporter.onStdErr(
      '[module-route-failures] companies.edit.synthetic[auth_profile_missing];sites.new[api_error_statuses_429x2,route_',
    );
    reporter.onStdErr('exception]\nuntrusted error details are ignored\n');
  } finally {
    process.stderr.write = originalWrite;
  }

  assert.equal(
    output,
    '[module-route-failures] companies.edit.synthetic[auth_profile_missing];sites.new[api_error_statuses_429x2,route_exception]\n',
  );
  assert.equal(output.includes('untrusted error details'), false);
});

test('redacts unrecognized module route reason values', () => {
  const reporter = new SafeModuleReporter();
  const originalWrite = process.stderr.write;
  let output = '';
  process.stderr.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    reporter.onStdErr(
      '[module-route-failures] companies.edit.synthetic[password=synthetic-value]\n',
    );
  } finally {
    process.stderr.write = originalWrite;
  }

  assert.equal(output, '[module-route-failures] companies.edit.synthetic[unclassified]\n');
  assert.equal(output.includes('synthetic-value'), false);
});

test('suppresses malformed module route diagnostics from worker stderr', () => {
  const reporter = new SafeModuleReporter();
  const originalWrite = process.stderr.write;
  let output = '';
  process.stderr.write = (chunk) => {
    output += String(chunk);
    return true;
  };

  try {
    reporter.onStdErr('[module-route-failures] ../companies[route_exception]\n');
  } finally {
    process.stderr.write = originalWrite;
  }

  assert.equal(output, '');
});
