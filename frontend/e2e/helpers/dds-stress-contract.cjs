'use strict';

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
  const errorReasonCode = /^[a-z][a-z0-9_]{1,80}$/.test(message) ? message : null;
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
  sanitizedFailureDetails,
};
