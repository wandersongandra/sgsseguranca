'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { main, parseEnvironmentFile, validateSecretValues } = require('./check-secrets.cjs');

function randomSecret() {
  return randomBytes(32).toString('hex');
}

function strongValues() {
  return {
    JWT_SECRET: randomSecret(),
    JWT_REFRESH_SECRET: randomSecret(),
    MFA_JWT_SECRET: randomSecret(),
  };
}

test('accepts distinct strong authentication secrets', () => {
  assert.deepEqual(validateSecretValues(strongValues()), []);
});

test('rejects missing, short, weak, and equal authentication secrets by name', () => {
  const values = strongValues();
  delete values.MFA_JWT_SECRET;
  values.JWT_SECRET = 'a'.repeat(64);
  values.JWT_REFRESH_SECRET = values.JWT_SECRET;
  const errors = validateSecretValues(values);
  assert.ok(errors.some((error) => error.startsWith('MFA_JWT_SECRET:')));
  assert.ok(errors.some((error) => error.startsWith('JWT_SECRET: weak')));
  assert.ok(errors.some((error) => error.includes('must differ')));
  assert.equal(errors.some((error) => error.includes('aaaaaaaa')), false);
});

test('parses a protected env file without logging values', () => {
  const values = parseEnvironmentFile(`JWT_SECRET=${randomSecret()}\n# ignored\n`);
  assert.equal(values.JWT_SECRET.length, 64);
  assert.equal(Object.keys(values).length, 1);
});

test('environment mode rejects an invalid secret set without printing values', () => {
  const weak = 'a'.repeat(64);
  const output = [];
  const errors = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (message) => output.push(String(message));
  console.error = (message) => errors.push(String(message));
  try {
    assert.equal(main(['--env'], {
      JWT_SECRET: weak,
      JWT_REFRESH_SECRET: weak,
      MFA_JWT_SECRET: randomSecret(),
    }), 1);
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
  assert.equal([...output, ...errors].join(' ').includes(weak), false);
  assert.ok(errors.join(' ').includes('JWT_SECRET'));
});
