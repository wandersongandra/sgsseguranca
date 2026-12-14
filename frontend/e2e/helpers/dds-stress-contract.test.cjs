'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  evaluateConcurrentUploadStatuses,
  evaluateRateLimitStatuses,
  processRssDeltaBytes,
  classifyMetricsFailure,
  classifyForbiddenResponse,
  sanitizeFailureStage,
  sanitizedFailureDetails,
} = require('./dds-stress-contract.cjs');
const {
  isApiProcessCommand,
} = require('../../../infra/load-test/scripts/collect-api-metrics.cjs');
const {
  classifyS3SummaryFailure,
} = require('../../../infra/load-test/scripts/s3mock-object-summary-errors.cjs');

test('concurrent upload contract rejects zero accepted uploads', () => {
  const result = evaluateConcurrentUploadStatuses([413, 429, 413, 429, 413], 5);
  assert.equal(result.passed, false);
  assert.equal(result.accepted, 0);
});

test('concurrent upload contract rejects fewer than the expected uploads', () => {
  const result = evaluateConcurrentUploadStatuses([201, 201, 201, 201, 429], 5);
  assert.equal(result.passed, false);
  assert.equal(result.accepted, 4);
});

test('concurrent upload contract accepts only the full successful batch', () => {
  const result = evaluateConcurrentUploadStatuses([201, 201, 201, 201, 201], 5);
  assert.equal(result.passed, true);
});

test('rate-limit contract requires the configured number of accepted requests and one 429', () => {
  assert.equal(
    evaluateRateLimitStatuses([...Array(10).fill(201), 429], 10).passed,
    true,
  );
  assert.equal(
    evaluateRateLimitStatuses([...Array(10).fill(429), 429], 10).passed,
    false,
  );
  assert.equal(
    evaluateRateLimitStatuses([...Array(9).fill(201), 429, 429], 10).passed,
    false,
  );
});

test('process RSS delta uses bytes and does not report negative growth', () => {
  assert.equal(processRssDeltaBytes(100 * 1024 * 1024, 350 * 1024 * 1024), 250 * 1024 * 1024);
  assert.equal(processRssDeltaBytes(350, 100), 0);
});

test('failure stage diagnostics accept only known stage identifiers', () => {
  assert.equal(sanitizeFailureStage('tenant_a_login'), 'tenant_a_login');
  assert.equal(sanitizeFailureStage('password=synthetic-value'), 'unknown');
});

test('metrics diagnostics expose allowlisted reason codes only', () => {
  assert.equal(
    classifyMetricsFailure('METRICS_FAILURE=backend_process_missing'),
    'backend_process_missing',
  );
  assert.equal(
    classifyMetricsFailure('METRICS_FAILURE=backend_process_ambiguous'),
    'backend_process_ambiguous',
  );
  assert.equal(
    classifyMetricsFailure('METRICS_FAILURE=cgroup_memory_metrics_unavailable'),
    'cgroup_memory_metrics_unavailable',
  );
  assert.equal(
    classifyMetricsFailure('password=synthetic-value'),
    'command_failed',
  );
});

test('backend RSS matching ignores shell wrappers and other node scripts', () => {
  assert.equal(isApiProcessCommand('/usr/local/bin/node\0dist/main.js\0'), true);
  assert.equal(
    isApiProcessCommand('/usr/local/bin/node\0/app/backend/dist/main.js\0'),
    true,
  );
  assert.equal(
    isApiProcessCommand(
      '/bin/sh\0-lc\0node /opt/load-test/guard.mjs && node dist/main.js\0',
    ),
    false,
  );
  assert.equal(
    isApiProcessCommand(
      '/usr/local/bin/node\0/opt/load-test/scripts/collect-api-metrics.cjs\0',
    ),
    false,
  );
});

test('failure diagnostics keep safe reason codes and suppress raw error text', () => {
  assert.deepEqual(
    sanitizedFailureDetails(new Error('concurrent_upload_threshold_not_met')),
    {
      errorType: 'Error',
      errorCode: null,
      errorReasonCode: 'concurrent_upload_threshold_not_met',
    },
  );
  const unsafe = sanitizedFailureDetails(
    new Error('request failed https://api.invalid path password=synthetic'),
  );
  assert.equal(unsafe.errorReasonCode, null);
  assert.equal(JSON.stringify(unsafe).includes('api.invalid'), false);
  assert.equal(JSON.stringify(unsafe).includes('synthetic'), false);
});

test('forbidden response diagnostics classify without preserving response text', () => {
  assert.equal(
    classifyForbiddenResponse({ message: 'Token CSRF inválido' }),
    'csrf_rejected',
  );
  assert.equal(
    classifyForbiddenResponse({ message: 'Obra fora do escopo autorizado' }),
    'site_scope_denied',
  );
  assert.equal(
    classifyForbiddenResponse({ message: 'Permissão insuficiente para a operação' }),
    'permission_denied',
  );
  assert.equal(
    classifyForbiddenResponse({ message: 'Forbidden resource' }),
    'permission_denied',
  );

  const privateMessage = 'Forbidden for synthetic-user-123 with object 9fae';
  const reason = classifyForbiddenResponse({ message: privateMessage });
  assert.equal(reason, 'permission_denied');
  assert.equal(reason.includes(privateMessage), false);
});

test('failure diagnostics accept only allowlisted S3 summary codes from child stderr', () => {
  const safe = new Error('Command failed: docker exec');
  safe.stderr = 'S3_SUMMARY_FAILURE=s3_endpoint_unreachable\n';
  assert.deepEqual(sanitizedFailureDetails(safe), {
    errorType: 'Error',
    errorCode: null,
    errorReasonCode: 's3_endpoint_unreachable',
  });

  const unknown = new Error('Command failed: docker exec');
  unknown.stderr = 'S3_SUMMARY_FAILURE=unapproved_detail\n';
  assert.equal(sanitizedFailureDetails(unknown).errorReasonCode, null);
});

test('S3 summary diagnostics classify only allowlisted error metadata', () => {
  assert.equal(
    classifyS3SummaryFailure({ code: 'ECONNREFUSED' }),
    's3_endpoint_unreachable',
  );
  assert.equal(
    classifyS3SummaryFailure({ code: 'ERR_INVALID_URL' }),
    's3_configuration_invalid',
  );
  assert.equal(
    classifyS3SummaryFailure({ name: 'NoSuchBucket' }),
    's3_bucket_missing',
  );
  assert.equal(
    classifyS3SummaryFailure({ $metadata: { httpStatusCode: 403 } }),
    'fixture_storage_permission_rejected',
  );
  assert.equal(
    classifyS3SummaryFailure({ message: 'unrecognized error text' }),
    's3_request_failed',
  );
});
