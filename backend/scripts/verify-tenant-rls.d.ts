export interface TenantRlsPolicyRow {
  cmd: string;
  permissive?: string;
  qual: string | null;
  with_check: string | null;
  roles?: string[];
  applies_to_current_user?: boolean;
}

export interface TenantRlsPolicyCoverage {
  command: string;
  hasCoverage: boolean;
  permissivePolicyCount: number;
}

export interface RuntimeObjectRlsCheck {
  object_name: string;
  object_kind: string;
  tenant_columns: string[] | string;
  runtime_can_select: boolean;
  security_invoker?: boolean;
  pg_stat_statements_classification?: string;
}

export interface TenantRlsQueryClient {
  query(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface TenantRlsVerificationReport {
  status: 'pass' | 'fail' | 'incomplete';
  checkedTablesCount: number;
  failuresCount: number;
  failures: Array<{
    schema: string;
    tableName: string;
    tenantColumns: string[];
    issues: string[];
    policies: unknown[];
  }>;
  warnings: string[];
}

export function getPolicyCommandCoverage(
  policies: TenantRlsPolicyRow[],
  tenantColumns: string[],
  expectedCommands?: string[],
): TenantRlsPolicyCoverage[];

export function hasCompletePolicyCoverage(
  policyCoverage: Array<{ hasCoverage: boolean }>,
): boolean;

export function getUnprotectedRuntimeObjectIssues(
  row: RuntimeObjectRlsCheck,
): string[];

export function verifyTenantRls(options?: {
  schema?: string;
  tables?: string[];
  client?: TenantRlsQueryClient;
}): Promise<TenantRlsVerificationReport>;

export { isRoleGatedSuperAdminSource } from './lib/rls-role-gate.js';
