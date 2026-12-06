export const RUNTIME_UPDATEABLE_SEQUENCES_QUERY: string;
export const SECURITY_DEFINER_FUNCTIONS_QUERY: string;

export interface SecurityPosturePolicyRow {
  table_name?: string;
  policyname?: string;
  cmd: string;
  permissive?: string;
  qual: string | null;
  with_check: string | null;
  roles?: string[];
  applies_to_current_user?: boolean;
}

export interface SecurityPosturePolicyCoverage {
  select: boolean;
  insert: boolean;
  update: boolean;
  delete: boolean;
  complete: boolean;
}

export function resolveTenantIsolationPolicyCoverage(
  policies: SecurityPosturePolicyRow[],
): SecurityPosturePolicyCoverage;

export function findRestrictiveOnlyTables(
  policies: SecurityPosturePolicyRow[],
): string[];

export function findUnscopedNullTenantPolicies(
  policies: SecurityPosturePolicyRow[],
): string[];

export function isSafeLocalCiAuditUrl(connectionString: string): boolean;

export function isTrustedGithubCiAuditContext(context: {
  ci?: string;
  githubActions?: string;
  repository?: string;
}): boolean;

export function assertAdminAuditConnectionContext(context: {
  databaseConfig?: { source?: string } | null;
  identity?: {
    database?: string;
    current_user?: string;
    session_user?: string;
  } | null;
  auditRole?: { rolname?: string; rolsuper?: boolean } | null;
}): void;

export function findUnsafeSecurityDefinerFunctions(
  functions: Array<{
    identity?: string;
    owner?: string;
    owner_can_login?: boolean | string;
    owner_superuser?: boolean | string;
    owner_createdb?: boolean | string;
    owner_createrole?: boolean | string;
    owner_replication?: boolean | string;
    owner_bypassrls?: boolean | string;
    owner_schema_create?: boolean | string;
    runtime_can_set_owner?: boolean | string;
    config?: string;
    public_execute?: boolean | string;
    admin_execute?: boolean | string;
    other_execute_grants?: boolean | string;
  }>,
): string[];

export function shouldFailStrictPostureGate(report: {
  status?: string;
  findings?: unknown[] | null;
}): boolean;

export function resolveSecurityPostureAuditOptions(input: {
  strict: boolean;
  ci?: string;
  githubActions?: string;
  repository?: string;
  databaseUser?: string;
  requestedRuntimeRole?: string;
  auditAsAdminRequested?: boolean;
}): { runtimeRole: string | null; auditAsAdmin: boolean };

export function splitTopLevelOr(expression: string): string[];
