'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const posixBashSkip =
  process.platform === 'win32'
    ? 'cleanup shell integration runs on the Linux GitHub runner'
    : false;

function runCleanup({
  composeExitCode = 0,
  edgePresent = false,
  removeExitCode = 0,
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sgs-cleanup-test-'));
  const bin = path.join(root, 'bin');
  const runnerTemp = path.join(root, 'runner-temp');
  const envFile = path.join(runnerTemp, 'runtime.env');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(runnerTemp, { recursive: true });
  fs.writeFileSync(envFile, '', 'utf8');
  if (edgePresent) {
    fs.writeFileSync(
      path.join(runnerTemp, 'sgs-modules-edge-id'),
      'a'.repeat(12),
      'utf8',
    );
  }
  fs.writeFileSync(
    path.join(bin, 'docker'),
    '#!/usr/bin/env bash\n' +
      'case "$1" in\n' +
      '  container) exit "${FAKE_DOCKER_CONTAINER_EXIT:-1}" ;;\n' +
      '  rm) exit "${FAKE_DOCKER_REMOVE_EXIT:-0}" ;;\n' +
      '  compose) exit "${FAKE_DOCKER_COMPOSE_EXIT:-0}" ;;\n' +
      'esac\n' +
      'exit 0\n',
    { mode: 0o755 },
  );

  try {
    return spawnSync('bash', [path.join(__dirname, 'cleanup-modules-stack.sh')], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: bin + path.delimiter + process.env.PATH,
        RUNNER_TEMP: runnerTemp,
        SGS_CI_ENV_FILE: envFile,
        COMPOSE_PROJECT_NAME: 'sgs-cleanup-contract',
        FAKE_DOCKER_COMPOSE_EXIT: String(composeExitCode),
        FAKE_DOCKER_CONTAINER_EXIT: edgePresent ? '0' : '1',
        FAKE_DOCKER_REMOVE_EXIT: String(removeExitCode),
      },
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test(
  'cleanup step fails when Docker cannot tear down the disposable project',
  { skip: posixBashSkip },
  () => {
    const result = runCleanup({ composeExitCode: 1 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Disposable stack cleanup failed/);
  },
);

test(
  'cleanup step passes when Docker tears down the disposable project',
  { skip: posixBashSkip },
  () => {
    const result = runCleanup();
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
  },
);

test(
  'cleanup step fails when the disposable edge container cannot be removed',
  { skip: posixBashSkip },
  () => {
    const result = runCleanup({ edgePresent: true, removeExitCode: 1 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Disposable edge container cleanup failed/);
  },
);
