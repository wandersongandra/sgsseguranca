'use strict';

const networkErrors = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
]);

function classifyS3SummaryFailure(error) {
  if (!error || typeof error !== 'object') return 's3_request_failed';

  const codes = [error.code, error.Code, error.name, error.cause?.code].filter(
    (value) => typeof value === 'string',
  );
  if (codes.includes('ERR_INVALID_URL')) return 's3_configuration_invalid';
  if (codes.some((code) => networkErrors.has(code))) {
    return 's3_endpoint_unreachable';
  }
  if (codes.includes('MODULE_NOT_FOUND')) return 's3_dependency_missing';
  if (codes.includes('NoSuchBucket') || codes.includes('NotFound')) {
    return 's3_bucket_missing';
  }
  if (
    codes.some((code) =>
      ['AccessDenied', 'InvalidAccessKeyId', 'SignatureDoesNotMatch'].includes(code),
    )
  ) {
    return 'fixture_storage_permission_rejected';
  }

  const statusCode = error.$metadata?.httpStatusCode ?? error.statusCode;
  if (statusCode === 401 || statusCode === 403)
    return 'fixture_storage_permission_rejected';
  if (statusCode === 404) return 's3_bucket_missing';
  if (Number.isInteger(statusCode) && statusCode >= 500) return 's3_service_error';
  if (error.message === 'Disposable S3Mock configuration is unavailable.') {
    return 's3_configuration_invalid';
  }

  return 's3_request_failed';
}

module.exports = { classifyS3SummaryFailure };
