export function isRoleGatedSuperAdminSource(source: unknown): boolean;
export function hasRoleGatedGlobalAccess(scope: {
  role_gated_global_access?: boolean | string;
} | null | undefined): boolean;
export function setRoleGatedAdminContext(
  client: { query(sql: string): Promise<unknown> },
  scope: { role_gated_global_access?: boolean | string } | null | undefined,
): Promise<boolean>;
