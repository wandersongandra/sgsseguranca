import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { requireRunnerEnv } from './auth-bootstrap';

export async function recordModuleCases(cases: Record<string, 'PASS' | 'FAIL'>): Promise<void> {
  const directory = requireRunnerEnv('MODULE_REPORT_DIR');
  const shard = requireRunnerEnv('MODULE_SHARD').replace(/[^0-9a-z-]/gi, '');
  const file = path.join(directory, `module-cases-shard-${shard}.json`);
  await mkdir(directory, { recursive: true });

  let current: Record<string, 'PASS' | 'FAIL'> = {};
  try {
    current = JSON.parse(await readFile(file, 'utf8')) as Record<string, 'PASS' | 'FAIL'>;
  } catch {
    current = {};
  }
  await writeFile(file, `${JSON.stringify({ ...current, ...cases }, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export type ModuleRouteDiagnostics = {
  routeFailures: Record<string, string>;
  authEndpointStatuses: {
    csrf: Record<string, number>;
    refresh: Record<string, number>;
    me: Record<string, number>;
  };
  refreshFailureKinds: Record<string, number>;
  refreshRequestMetadata: {
    total: number;
    withRefreshTokenCookie: number;
    withRefreshCsrfCookie: number;
    withRefreshCsrfHeader: number;
    withNonEmptyRefreshTokenCookie: number;
    withNonEmptyRefreshCsrfCookie: number;
    withMatchingRefreshCsrfHeader: number;
  };
};

export async function recordModuleRouteDiagnostics(
  diagnostics: ModuleRouteDiagnostics,
): Promise<void> {
  const directory = requireRunnerEnv('MODULE_REPORT_DIR');
  const shard = requireRunnerEnv('MODULE_SHARD').replace(/[^0-9a-z-]/gi, '');
  const file = path.join(directory, `module-diagnostics-shard-${shard}.json`);
  await mkdir(directory, { recursive: true });
  let current: ModuleRouteDiagnostics = {
    routeFailures: {},
    authEndpointStatuses: { csrf: {}, refresh: {}, me: {} },
    refreshFailureKinds: {},
    refreshRequestMetadata: {
      total: 0,
      withRefreshTokenCookie: 0,
      withRefreshCsrfCookie: 0,
      withRefreshCsrfHeader: 0,
      withNonEmptyRefreshTokenCookie: 0,
      withNonEmptyRefreshCsrfCookie: 0,
      withMatchingRefreshCsrfHeader: 0,
    },
  };
  try {
    current = JSON.parse(await readFile(file, 'utf8')) as ModuleRouteDiagnostics;
  } catch {
    // First route group in this shard, or no prior diagnostic artifact.
  }

  const mergeCounts = (left: Record<string, number>, right: Record<string, number>) =>
    Object.entries(right).reduce<Record<string, number>>(
      (counts, [status, count]) => {
        counts[status] = (counts[status] || 0) + count;
        return counts;
      },
      { ...left },
    );
  const combined: ModuleRouteDiagnostics = {
    routeFailures: { ...current.routeFailures, ...diagnostics.routeFailures },
    authEndpointStatuses: {
      csrf: mergeCounts(current.authEndpointStatuses.csrf, diagnostics.authEndpointStatuses.csrf),
      refresh: mergeCounts(
        current.authEndpointStatuses.refresh,
        diagnostics.authEndpointStatuses.refresh,
      ),
      me: mergeCounts(current.authEndpointStatuses.me, diagnostics.authEndpointStatuses.me),
    },
    refreshFailureKinds: mergeCounts(
      current.refreshFailureKinds,
      diagnostics.refreshFailureKinds,
    ),
    refreshRequestMetadata: {
      total: current.refreshRequestMetadata.total + diagnostics.refreshRequestMetadata.total,
      withRefreshTokenCookie:
        current.refreshRequestMetadata.withRefreshTokenCookie +
        diagnostics.refreshRequestMetadata.withRefreshTokenCookie,
      withRefreshCsrfCookie:
        current.refreshRequestMetadata.withRefreshCsrfCookie +
        diagnostics.refreshRequestMetadata.withRefreshCsrfCookie,
      withRefreshCsrfHeader:
        current.refreshRequestMetadata.withRefreshCsrfHeader +
        diagnostics.refreshRequestMetadata.withRefreshCsrfHeader,
      withNonEmptyRefreshTokenCookie:
        current.refreshRequestMetadata.withNonEmptyRefreshTokenCookie +
        diagnostics.refreshRequestMetadata.withNonEmptyRefreshTokenCookie,
      withNonEmptyRefreshCsrfCookie:
        current.refreshRequestMetadata.withNonEmptyRefreshCsrfCookie +
        diagnostics.refreshRequestMetadata.withNonEmptyRefreshCsrfCookie,
      withMatchingRefreshCsrfHeader:
        current.refreshRequestMetadata.withMatchingRefreshCsrfHeader +
        diagnostics.refreshRequestMetadata.withMatchingRefreshCsrfHeader,
    },
  };
  await writeFile(file, `${JSON.stringify(combined, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}
