'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const frontendRoot = path.resolve(__dirname, '..', '..');
const dependencyRoot = path.join(frontendRoot, 'node_modules');
const testPath = process.argv[2] || 'app/dashboard/pts/hooks/usePts.test.tsx';
const guardPath = path.join(__dirname, 'network-guard.cjs');
const tempRoot = path.resolve(
  frontendRoot,
  '..',
  '..',
  'sgs-visual-evidence',
  'checkpoint-3',
  'tmp',
);
const allowedTestPath = 'app/dashboard/pts/hooks/usePts.test.tsx';

if (testPath !== allowedTestPath) {
  throw new Error(`Only the focused PT hook suite is allowed: ${allowedTestPath}`);
}

if (!fs.existsSync(path.join(dependencyRoot, 'react', 'package.json'))) {
  throw new Error('A read-only dependency root with installed React is required.');
}

const reactVersion = require(
  path.join(dependencyRoot, 'react', 'package.json'),
).version;
const reactDomVersion = require(
  path.join(dependencyRoot, 'react-dom', 'package.json'),
).version;
if (reactVersion !== reactDomVersion) {
  throw new Error(`Incoherent React pair: react=${reactVersion}; react-dom=${reactDomVersion}`);
}
fs.mkdirSync(tempRoot, { recursive: true });

const jestBin = require.resolve('jest-cli/bin/jest', { paths: [dependencyRoot] });
const args = [
  jestBin,
  '--config',
  'jest.config.cjs',
  '--runInBand',
  '--no-cache',
  '--runTestsByPath',
  testPath,
  '--modulePaths',
  dependencyRoot,
];

const childEnv = {
  NODE_ENV: 'test',
  CI: 'true',
  TZ: 'UTC',
  NODE_PATH: dependencyRoot,
  NODE_OPTIONS: `--require=${guardPath}`,
  NEXT_TELEMETRY_DISABLED: '1',
  OTEL_SDK_DISABLED: 'true',
  TEMP: tempRoot,
  TMP: tempRoot,
  TMPDIR: tempRoot,
  NEXT_PUBLIC_API_URL: 'https://validacao.sgs.invalid',
  NEXT_PUBLIC_APP_URL: 'https://validacao.sgs.invalid',
  NEXT_PUBLIC_SITE_URL: 'https://validacao.sgs.invalid',
  SGS_HARNESS_NETWORK_ALLOWLIST: '',
};

const result = spawnSync(process.execPath, args, {
  cwd: frontendRoot,
  env: childEnv,
  stdio: 'inherit',
  timeout: 30000,
});

if (result.error) throw result.error;
process.exit(result.status ?? 1);
