import { KNOWN_SGS_ENV_KEYS } from '../config/environment-contract';

export type WorkerBootstrapFailureCategory =
  | 'environment_contract'
  | 'nest_dependency_resolution'
  | 'module_load'
  | 'database_auth_or_permission'
  | 'database_connection'
  | 'redis_or_queue'
  | 'pdf_renderer'
  | 'dependency_connection'
  | 'nest_module_initialization';

export type WorkerBootstrapDiagnostic = {
  event: 'worker_bootstrap_failed';
  category: WorkerBootstrapFailureCategory;
  errorName: string;
  errorCode?: string;
  environmentVariables: string[];
};

type ErrorDetails = {
  names: string[];
  codes: string[];
  messages: string[];
};

type PendingError = { value: unknown; depth: number };

type ErrorCandidate = {
  name?: unknown;
  code?: unknown;
  message?: unknown;
  cause?: unknown;
  errors?: unknown;
};

const SAFE_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SAFE_ERROR_CODE = /^(?:[A-Z][A-Z0-9_]{0,31}|[0-9A-Z]{5})$/;
const CONNECTION_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
]);

function isErrorCandidate(value: unknown): value is ErrorCandidate {
  return typeof value === 'object' && value !== null;
}

function appendErrorCandidateDetails(
  candidate: ErrorCandidate,
  details: ErrorDetails,
): void {
  if (
    typeof candidate.name === 'string' &&
    SAFE_IDENTIFIER.test(candidate.name)
  ) {
    details.names.push(candidate.name);
  }
  if (
    typeof candidate.code === 'string' &&
    SAFE_ERROR_CODE.test(candidate.code)
  ) {
    details.codes.push(candidate.code);
  }
  if (typeof candidate.message === 'string') {
    details.messages.push(candidate.message);
  }
}

function enqueueNestedErrors(
  candidate: ErrorCandidate,
  depth: number,
  visitedCount: number,
  pending: PendingError[],
): void {
  if (depth >= 5) return;

  if (candidate.cause) {
    pending.push({ value: candidate.cause, depth: depth + 1 });
  }
  if (Array.isArray(candidate.errors)) {
    for (const nested of candidate.errors.slice(0, 8 - visitedCount)) {
      pending.push({ value: nested, depth: depth + 1 });
    }
  }
}

function collectErrorDetails(error: unknown): ErrorDetails {
  const details: ErrorDetails = { names: [], codes: [], messages: [] };
  const visited = new Set<object>();
  const pending: PendingError[] = [{ value: error, depth: 0 }];

  while (pending.length > 0 && visited.size < 8) {
    const current = pending.shift();
    if (!current) break;
    if (typeof current.value === 'string') {
      details.messages.push(current.value);
      continue;
    }
    if (!isErrorCandidate(current.value) || visited.has(current.value)) {
      continue;
    }
    visited.add(current.value);

    appendErrorCandidateDetails(current.value, details);
    enqueueNestedErrors(
      current.value,
      current.depth,
      visited.size,
      pending,
    );
  }

  return details;
}

function classifyFailure(
  details: ErrorDetails,
): WorkerBootstrapFailureCategory {
  const names = details.names.join(' ');
  const codes = details.codes.join(' ');
  const messages = details.messages.join(' ').toLowerCase();

  if (
    names.includes('EnvironmentContractError') ||
    codes.includes('ENVIRONMENT_CONTRACT_INVALID') ||
    messages.includes('environment contract') ||
    (messages.includes('jwt_issuer') &&
      messages.includes('jwt_audience') &&
      /required|obrigat/.test(messages))
  ) {
    return 'environment_contract';
  }
  if (
    names.includes('UnknownDependenciesException') ||
    /cannot resolve dependencies|can't resolve dependencies/.test(messages)
  ) {
    return 'nest_dependency_resolution';
  }
  if (
    codes.includes('MODULE_NOT_FOUND') ||
    codes.includes('ERR_MODULE_NOT_FOUND')
  ) {
    return 'module_load';
  }
  if (
    codes.includes('28P01') ||
    codes.includes('42501') ||
    /password authentication failed|permission denied for schema/.test(messages)
  ) {
    return 'database_auth_or_permission';
  }
  if (
    ['57P01', '57P02', '57P03', '08000', '08003', '08006'].some((code) =>
      codes.includes(code),
    ) ||
    /postgres|typeorm|database connection|database.*unavailable/.test(messages)
  ) {
    return 'database_connection';
  }
  if (/redis|bullmq|queue connection/.test(messages)) {
    return 'redis_or_queue';
  }
  if (/puppeteer|chromium|browser executable/.test(messages)) {
    return 'pdf_renderer';
  }
  if (details.codes.some((code) => CONNECTION_CODES.has(code))) {
    return 'dependency_connection';
  }

  return 'nest_module_initialization';
}

export function buildWorkerBootstrapDiagnostic(
  error: unknown,
): WorkerBootstrapDiagnostic {
  const details = collectErrorDetails(error);
  const mentionedText = details.messages.join('\n');
  const environmentVariables = [...KNOWN_SGS_ENV_KEYS]
    .filter((name) => mentionedText.includes(name))
    .sort();
  const errorName = details.names[0] ?? 'WorkerBootstrapError';
  const errorCode = details.codes[0];

  return {
    event: 'worker_bootstrap_failed',
    category: classifyFailure(details),
    errorName,
    ...(errorCode ? { errorCode } : {}),
    environmentVariables,
  };
}
