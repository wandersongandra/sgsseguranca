export type SafeDrBootstrapFailureClass =
  | 'configuration_validation'
  | 'nest_dependency_resolution'
  | 'database_query_failed'
  | 'backup_role_contract'
  | 'object_store_auth'
  | 'object_store_missing'
  | 'network'
  | 'module_load_failed'
  | 'runtime_type_error'
  | 'runtime_error';

export type SafeDrBootstrapFailureSource =
  | 'postgres_driver'
  | 'typeorm'
  | 'redis'
  | 'object_storage_sdk'
  | 'nestjs_injector'
  | 'application_provider'
  | 'node_runtime'
  | 'unknown';

const SAFE_FAILURE_CLASSES = new Set<SafeDrBootstrapFailureClass>([
  'configuration_validation',
  'nest_dependency_resolution',
  'database_query_failed',
  'backup_role_contract',
  'object_store_auth',
  'object_store_missing',
  'network',
  'module_load_failed',
  'runtime_type_error',
  'runtime_error',
]);

const SAFE_FAILURE_SOURCES = new Set<SafeDrBootstrapFailureSource>([
  'postgres_driver',
  'typeorm',
  'redis',
  'object_storage_sdk',
  'nestjs_injector',
  'application_provider',
  'node_runtime',
  'unknown',
]);

const SAFE_ENVIRONMENT_NAMES = new Set([
  'API_CRONS_DISABLED',
  'AWS_ACCESS_KEY_ID',
  'AWS_BUCKET_NAME',
  'AWS_ENDPOINT',
  'AWS_REGION',
  'AWS_S3_BUCKET',
  'AWS_S3_ENDPOINT',
  'AWS_SECRET_ACCESS_KEY',
  'CSRF_SECRET',
  'DATABASE_ADMIN_URL',
  'DATABASE_DIRECT_URL',
  'DATABASE_HOST',
  'DATABASE_MIGRATION_URL',
  'DATABASE_NAME',
  'DATABASE_PASSWORD',
  'DATABASE_PORT',
  'DATABASE_PUBLIC_URL',
  'DATABASE_READ_REPLICA_URL',
  'DATABASE_SSL',
  'DATABASE_SSL_ALLOW_INSECURE',
  'DATABASE_URL',
  'DATABASE_USER',
  'DR_BACKUP_DATABASE_URL',
  'DR_BACKUP_NAME',
  'DR_BACKUP_ROOT',
  'DR_ENVIRONMENT_NAME',
  'DR_RESTORE_DATABASE_URL',
  'DR_STORAGE_BACKUP_PREFIX',
  'DR_STORAGE_PROTECTION_LIMIT_PER_SOURCE',
  'DR_STORAGE_REPLICA_ACCESS_KEY_ID',
  'DR_STORAGE_REPLICA_BUCKET',
  'DR_STORAGE_REPLICA_ENDPOINT',
  'DR_STORAGE_REPLICA_FORCE_PATH_STYLE',
  'DR_STORAGE_REPLICA_REGION',
  'DR_STORAGE_REPLICA_SECRET_ACCESS_KEY',
  'DR_TEST_AUTO_CREATE_BUCKETS',
  'JWT_AUDIENCE',
  'JWT_ISSUER',
  'JWT_REFRESH_SECRET',
  'JWT_SECRET',
  'MFA_JWT_SECRET',
  'NODE_ENV',
  'REDIS_DISABLED',
  'REDIS_URL',
  'S3_FORCE_PATH_STYLE',
]);

const REQUIRED_JWT_ENVIRONMENT_NAMES = [
  'JWT_ISSUER',
  'JWT_AUDIENCE',
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'MFA_JWT_SECRET',
] as const;

const NETWORK_ERROR_CODES = new Set([
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ETIMEDOUT',
]);
const RUNTIME_TYPE_ERROR_MESSAGE =
  /Cannot read properties of (?:undefined|null)|is not defined/i;
const RUNTIME_TYPE_ERROR_NAMES = new Set([
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
]);

type BootstrapErrorShape = {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  driverError?: { code?: unknown } | null;
  stack?: unknown;
  safeFailureClass?: unknown;
  safeFailureSource?: unknown;
  environmentVariableNames?: unknown;
};

export class SafeDrNestBootstrapFailure extends Error {
  readonly safeFailureClass: SafeDrBootstrapFailureClass;
  readonly safeFailureSource: SafeDrBootstrapFailureSource;
  readonly environmentVariableNames: readonly string[];

  constructor(
    failureClass: SafeDrBootstrapFailureClass,
    failureSource: SafeDrBootstrapFailureSource,
    environmentVariableNames: readonly string[],
  ) {
    super('dr_nest_context_bootstrap_failed');
    this.name = 'SafeDrNestBootstrapFailure';
    this.safeFailureClass = failureClass;
    this.safeFailureSource = failureSource;
    this.environmentVariableNames = environmentVariableNames;
  }
}

function getErrorShape(error: unknown): BootstrapErrorShape {
  if (typeof error !== 'object' || error === null) return {};
  return error;
}

function errorMessage(error: unknown): string {
  const message = getErrorShape(error).message;
  return typeof message === 'string' ? message : '';
}

function knownEnvironmentNamesInMessage(message: string): Set<string> {
  const messageTokens = new Set(
    message.match(/\b[A-Z][A-Z0-9_]{1,63}\b/g) ?? [],
  );

  return new Set(
    [...SAFE_ENVIRONMENT_NAMES].filter((name) => messageTokens.has(name)),
  );
}

export function classifySafeDrBootstrapFailure(
  error: unknown,
): SafeDrBootstrapFailureClass {
  const failure = getErrorShape(error);
  const message = errorMessage(error);
  const name = typeof failure.name === 'string' ? failure.name : '';
  const codes = [failure.code, failure.driverError?.code].filter(
    (code): code is string => typeof code === 'string',
  );

  if (
    name === 'SafeDrNestBootstrapFailure' &&
    typeof failure.safeFailureClass === 'string' &&
    SAFE_FAILURE_CLASSES.has(
      failure.safeFailureClass as SafeDrBootstrapFailureClass,
    )
  ) {
    return failure.safeFailureClass as SafeDrBootstrapFailureClass;
  }

  const context = { name, message, codes };
  return (
    SAFE_FAILURE_RULES.find((rule) => rule.matches(context))?.failureClass ??
    'runtime_error'
  );
}

type SafeFailureContext = {
  name: string;
  message: string;
  codes: string[];
};

const SAFE_FAILURE_RULES: readonly {
  failureClass: SafeDrBootstrapFailureClass;
  matches: (context: SafeFailureContext) => boolean;
}[] = [
  {
    failureClass: 'nest_dependency_resolution',
    matches: ({ name, message }) =>
      name === 'UnknownDependenciesException' ||
      /UnknownDependenciesException|Nest can(?:not|'t) resolve dependencies/i.test(
        message,
      ),
  },
  {
    failureClass: 'configuration_validation',
    matches: ({ name, message, codes }) =>
      name === 'EnvironmentContractError' ||
      codes.includes('ENVIRONMENT_CONTRACT_INVALID') ||
      (knownEnvironmentNamesInMessage(message).size > 0 &&
        /required|missing|invalid|validation|must be set/i.test(message)),
  },
  {
    failureClass: 'database_query_failed',
    matches: ({ name, message, codes }) =>
      name === 'QueryFailedError' ||
      codes.some((code) => /^[0-9A-Z]{5}$/.test(code)) ||
      /\bSQLSTATE\b/i.test(message),
  },
  {
    failureClass: 'backup_role_contract',
    matches: ({ name, message }) =>
      name === 'ForbiddenException' ||
      /permission denied|backup role contract/i.test(message),
  },
  {
    failureClass: 'object_store_auth',
    matches: ({ name, message }) =>
      ['AccessDenied', 'InvalidAccessKeyId', 'SignatureDoesNotMatch'].includes(
        name,
      ) ||
      /\b(?:AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch)\b/.test(
        message,
      ),
  },
  {
    failureClass: 'object_store_missing',
    matches: ({ name, message }) =>
      ['NoSuchBucket', 'NoSuchKey', 'NotFound'].includes(name) ||
      /\b(?:NoSuchBucket|NoSuchKey)\b/.test(message),
  },
  {
    failureClass: 'network',
    matches: ({ message, codes }) =>
      codes.some((code) => NETWORK_ERROR_CODES.has(code)) ||
      [...NETWORK_ERROR_CODES].some((code) => message.includes(code)),
  },
  {
    failureClass: 'module_load_failed',
    matches: ({ name, message, codes }) =>
      codes.includes('ERR_MODULE_NOT_FOUND') ||
      name === 'ModuleNotFoundError' ||
      /ERR_MODULE_NOT_FOUND|Cannot find module/i.test(message),
  },
  {
    failureClass: 'runtime_type_error',
    matches: ({ name, message }) =>
      RUNTIME_TYPE_ERROR_NAMES.has(name) ||
      RUNTIME_TYPE_ERROR_MESSAGE.test(message),
  },
];

function classifySafeDrBootstrapSource(
  error: unknown,
  failureClass: SafeDrBootstrapFailureClass,
): SafeDrBootstrapFailureSource {
  const failure = getErrorShape(error);
  const name = typeof failure.name === 'string' ? failure.name : '';
  const stack = typeof failure.stack === 'string' ? failure.stack : '';

  if (
    name === 'SafeDrNestBootstrapFailure' &&
    typeof failure.safeFailureSource === 'string' &&
    SAFE_FAILURE_SOURCES.has(
      failure.safeFailureSource as SafeDrBootstrapFailureSource,
    )
  ) {
    return failure.safeFailureSource as SafeDrBootstrapFailureSource;
  }

  if (failureClass === 'nest_dependency_resolution') return 'nestjs_injector';
  if (failureClass === 'database_query_failed') {
    return name === 'QueryFailedError' ? 'typeorm' : 'postgres_driver';
  }
  if (
    failureClass === 'object_store_auth' ||
    failureClass === 'object_store_missing'
  ) {
    return 'object_storage_sdk';
  }
  const source = STACK_SOURCE_RULES.find(([pattern]) =>
    pattern.test(stack),
  )?.[1];
  if (source) return source;
  return 'unknown';
}

const STACK_SOURCE_RULES: readonly [RegExp, SafeDrBootstrapFailureSource][] = [
  [/node_modules[\\/]pg(?:-protocol|-pool)?[\\/]/i, 'postgres_driver'],
  [/node_modules[\\/]typeorm[\\/]/i, 'typeorm'],
  [/node_modules[\\/](?:ioredis|bullmq)[\\/]/i, 'redis'],
  [/node_modules[\\/]@aws-sdk[\\/]/i, 'object_storage_sdk'],
  [/node_modules[\\/]@nestjs[\\/]core[\\/]injector[\\/]/i, 'nestjs_injector'],
  [/[\\/]backend[\\/]src[\\/]/i, 'application_provider'],
  [/node:internal[\\/]/i, 'node_runtime'],
];

function collectSafeEnvironmentVariableNames(
  error: unknown,
  overrides: Readonly<Record<string, string | undefined>>,
): string[] {
  const names = new Set(
    Object.keys(overrides).filter((name) => SAFE_ENVIRONMENT_NAMES.has(name)),
  );
  for (const name of knownEnvironmentNamesInMessage(errorMessage(error))) {
    names.add(name);
  }
  for (const name of REQUIRED_JWT_ENVIRONMENT_NAMES) {
    names.add(name);
  }
  return [...names].sort();
}

export function createSafeDrNestBootstrapFailure(
  error: unknown,
  overrides: Readonly<Record<string, string | undefined>>,
): SafeDrNestBootstrapFailure {
  const failureClass = classifySafeDrBootstrapFailure(error);
  return new SafeDrNestBootstrapFailure(
    failureClass,
    classifySafeDrBootstrapSource(error, failureClass),
    collectSafeEnvironmentVariableNames(error, overrides),
  );
}

export function formatSafeDrNestBootstrapFailure(
  failure: SafeDrNestBootstrapFailure,
): string {
  const environmentNames = failure.environmentVariableNames.join(',') || 'none';
  return [
    '[DR][NEST] status=failed',
    `DR_NEST_FAILURE_CATEGORY=${failure.safeFailureClass}`,
    `DR_NEST_ENV_VARS=${environmentNames}`,
  ].join(' ');
}

export function reportSafeDrNestBootstrapFailure(
  error: unknown,
  overrides: Readonly<Record<string, string | undefined>>,
): SafeDrNestBootstrapFailure {
  const failure = createSafeDrNestBootstrapFailure(error, overrides);
  console.error(formatSafeDrNestBootstrapFailure(failure));
  return failure;
}
