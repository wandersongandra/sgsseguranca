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

test('writes a failed summary when every browser shard stops before reporting', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sgs-module-aggregate-empty-'));
  const directory = path.join(root, 'missing-reports');
  try {
    const result = spawnSync(process.execPath, [aggregatorPath], {
      encoding: 'utf8',
      env: { ...process.env, MODULE_REPORT_DIR: directory },
    });
    const report = JSON.parse(
      fs.readFileSync(path.join(directory, 'modules-report.json'), 'utf8'),
    );

    assert.equal(result.status, 1);
    assert.equal(report.status, 'failed');
    assert.equal(report.shards, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('accepts the 89 module cases emitted by the current matrix', () => {
  const { exitCode, report } = runAggregator(89);

  assert.equal(exitCode, 0);
  assert.equal(report.status, 'passed');
  assert.equal(report.routes.total, 89);
  assert.equal(report.routes.failed, 0);
});

test('fails closed when a module case is missing', () => {
  const { exitCode, report } = runAggregator(88);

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

function captureStderr(run) {
  const originalWrite = process.stderr.write;
  let output = '';
  process.stderr.write = (chunk) => {
    output += String(chunk);
    return true;
  };
  try {
    run();
  } finally {
    process.stderr.write = originalWrite;
  }
  return output;
}

test('forwards session diagnostics of failed routes', () => {
  const reporter = new SafeModuleReporter();
  const output = captureStderr(() =>
    reporter.onStdErr(
      '[module-route-failures] documentos.new[auth_profile_missing,ended_at_login,' +
        'auth_csrf200x1_refresh401x1_me401x2,refresh_refresh_token_replayedx1,' +
        'profile_named_0,profile_named_any_1,profile_unnamed_0,headers_1,dialogs_1,' +
        'dialog_onboarding,profile_never]\n',
    ),
  );

  assert.equal(
    output,
    '[module-route-failures] documentos.new[auth_profile_missing,ended_at_login,' +
      'auth_csrf200x1_refresh401x1_me401x2,refresh_refresh_token_replayedx1,' +
      'profile_named_0,profile_named_any_1,profile_unnamed_0,headers_1,dialogs_1,' +
      'dialog_onboarding,profile_never]\n',
  );
});

test('forwards module access diagnostics made only of allowlisted facts', () => {
  const reporter = new SafeModuleReporter();
  const line =
    '[module-access-diagnostics] stage=search_result usersGet=2 usersStatus=200x2 ' +
    'usersSearchGet=1 usersSearchStatus=200x1 lastSearchCount=1 searchValueLength=31 ' +
    'optionCount=2 errorToast=false stepUpStatus=201 onSettings=true onLogin=false';
  const output = captureStderr(() => reporter.onStdErr(`${line}\n`));

  assert.equal(output, `${line}\n`);
});

test('forwards bounded TST browser and API diagnostics without raw paths', () => {
  const reporter = new SafeModuleReporter();
  const line =
    '[module-access-diagnostics] stage=tst_sites_ui_heading sitesNavMs=184 ' +
    'sitesHeadingMs=23 apiAuthMe=200x1 apiAuthMeMaxMs=31 apiSites=200x1 ' +
    'apiSitesMaxMs=44 apiOther=none apiOtherMaxMs=0 apiFailures=1 ' +
    'headingCount=1 mainHeadingCount=1 visibleHeadingCount=1 ' +
    'documentReadyState=complete';
  const output = captureStderr(() => reporter.onStdErr(`${line}\n`));

  assert.equal(output, `${line}\n`);
});

test('forwards only allowlisted query-spoof denial classifications', () => {
  const reporter = new SafeModuleReporter();
  const safeLine =
    '[module-access-diagnostics] stage=tst_query_spoof ' +
    'querySpoof=companyId_400_-1_0_0_0_tenant_id_reflected';
  const output = captureStderr(() => {
    reporter.onStdErr(`${safeLine}\n`);
    reporter.onStdErr(
      '[module-access-diagnostics] stage=tst_query_spoof ' +
        'querySpoof=companyId_400_-1_0_0_0_raw-response-value\n',
    );
  });

  assert.equal(output, `${safeLine}\n`);
});

test('drops module access diagnostics with unknown keys or values', () => {
  const reporter = new SafeModuleReporter();
  const output = captureStderr(() => {
    reporter.onStdErr('[module-access-diagnostics] stage=search_result token=synthetic-value\n');
    reporter.onStdErr('[module-access-diagnostics] stage=Search-Result usersGet=2\n');
    reporter.onStdErr('[module-access-diagnostics] usersStatus=200x2_name\n');
  });

  assert.equal(output, '');
});
