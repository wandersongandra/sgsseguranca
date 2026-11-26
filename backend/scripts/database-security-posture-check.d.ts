export interface SecurityPosturePolicyRow {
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
