const assert = require('node:assert/strict');
const test = require('node:test');
const { cookieHeader } = require('./cookie-header.cjs');

test('selects the requested cookie from separate Set-Cookie headers', () => {
  const headers = {
    getSetCookie: () => [
      'csrf-token=test-only; Path=/; HttpOnly',
      'refresh-token=second-test; Path=/; HttpOnly',
    ],
  };

  assert.equal(cookieHeader(headers, 'csrf-token'), 'csrf-token=test-only');
});

test('parses a coalesced fallback header without mistaking an Expires date for a cookie', () => {
  const headers = {
    get: () => 'csrf-token=test-only; Expires=Thu, 04 Dec 2026 20:00:00 GMT; Path=/, refresh-token=second-test; Path=/',
  };

  assert.equal(cookieHeader(headers, 'refresh-token'), 'refresh-token=second-test');
});

test('matches cookie names exactly and case-insensitively', () => {
  const headers = { get: () => 'csrf-token=test-only; Path=/' };

  assert.equal(cookieHeader(headers, 'CSRF-TOKEN'), 'CSRF-TOKEN=test-only');
  assert.equal(cookieHeader(headers, 'csrf.*'), '');
});

test('returns an empty header when the requested cookie is absent', () => {
  const headers = { get: () => 'session=test-only; Path=/' };

  assert.equal(cookieHeader(headers, 'csrf-token'), '');
});
