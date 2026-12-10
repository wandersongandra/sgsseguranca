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

module.exports = {
  evaluateConcurrentUploadStatuses,
  evaluateRateLimitStatuses,
  processRssDeltaBytes,
};
