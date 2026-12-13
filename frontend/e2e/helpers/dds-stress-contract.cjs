'use strict';

const failureStages = new Set([
  'runner_setup',
  'api_readiness',
  'tenant_a_login',
  'tenant_b_login',
  'video_fixture',
  'backend_preflight',
  'metrics_preflight',
  'storage_preflight',
  'concurrent_dds_setup',
  'concurrent_uploads',
  'concurrent_integrity',
  'cross_tenant_attachment_isolation',
  'concurrent_cleanup',
  'client_upload_abort',
  'oversized_upload',
  'tenant_rate_limit',
  'storage_recovery',
  'final_metrics',
  'report_generation',
]);
const metricsFailureReasons = new Set([
  'backend_process_ambiguous',
  'backend_process_missing',
  'cgroup_memory_metrics_unavailable',
  'metrics_collection_unavailable',
  'metrics_path_missing',
  'metrics_permission_denied',
]);
const s3SummaryFailureReasons = new Set([
  'fixture_storage_permission_rejected',
  's3_bucket_missing',
  's3_configuration_invalid',
  's3_dependency_missing',
  's3_endpoint_unreachable',
  's3_request_failed',
  's3_service_error',
]);

function sanitizeFailureStage(stage) {
  return failureStages.has(stage) ? stage : 'unknown';
}

function classifyMetricsFailure(stderr) {
  const match = /^METRICS_FAILURE=([a-z_]{1,48})$/m.exec(String(stderr || ''));
  return match && metricsFailureReasons.has(match[1]) ? match[1] : 'command_failed';
}

function classifyForbiddenResponse(payload) {
  const values = [payload?.message, payload?.error, payload?.code];
  const message = values
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .filter((value) => typeof value === 'string')
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (/csrf|cross.site request forgery/.test(message)) return 'csrf_rejected';
  if (/site|obra|escopo/.test(message)) return 'site_scope_denied';
  if (/tenant|empresa|company/.test(message)) return 'tenant_scope_denied';
  if (/role|papel/.test(message)) return 'role_denied';
  if (/permission|permiss|forbidden|unauthor/.test(message)) {
    return 'permission_denied';
  }
  return 'unknown_forbidden';
}

function evaluateConcurrentUploadStatuses(statuses, expectedUploads) {
  const accepted = statuses.filter((status) => status === 201).length;
  const unexpected = statuses.filter((status) => status !== 201).length;

  return {
    passed: statuses.length === expectedUploads && accepted === expectedUploads,
    expectedUploads,
    received: statuses.length,
    accepted,
    unexpected,
  };
}

function evaluateRateLimitStatuses(statuses, limit) {
  const accepted = statuses.filter((status) => status === 201).length;
  const rateLimited = statuses.filter((status) => status === 429).length;

  return {
    passed:
      statuses.length === limit + 1 &&
      accepted === limit &&
      rateLimited === 1,
    limit,
    accepted,
    rateLimited,
  };
}

function processRssDeltaBytes(baselineBytes, peakBytes) {
  return Math.max(0, peakBytes - baselineBytes);
}

function sanitizedFailureDetails(error) {
  const errorType =
    error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(error.name)
      ? error.name
      : 'unknown';
  const message = error instanceof Error ? error.message : '';
  const stderr =
    error && typeof error === 'object' && 'stderr' in error
      ? Buffer.isBuffer(error.stderr)
        ? error.stderr.toString('utf8')
        : typeof error.stderr === 'string'
          ? error.stderr
          : ''
      : '';
  const s3Failure = /^S3_SUMMARY_FAILURE=([a-z][a-z0-9_]{1,48})$/m.exec(stderr);
  const errorReasonCode =
    s3Failure && s3SummaryFailureReasons.has(s3Failure[1])
      ? s3Failure[1]
      : /^[a-z][a-z0-9_]{1,80}$/.test(message)
        ? message
        : null;
  const rawCode =
    error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const errorCode =
    typeof rawCode === 'string' && /^[A-Z0-9_]{2,32}$/.test(rawCode) ? rawCode : null;

  return { errorType, errorCode, errorReasonCode };
}

module.exports = {
  evaluateConcurrentUploadStatuses,
  evaluateRateLimitStatuses,
  processRssDeltaBytes,
  classifyMetricsFailure,
  classifyForbiddenResponse,
  sanitizeFailureStage,
  sanitizedFailureDetails,
};
