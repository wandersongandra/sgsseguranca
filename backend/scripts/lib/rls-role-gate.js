function isRoleGatedSuperAdminSource(source) {
  if (typeof source !== 'string') return false;

  const normalized = source.toLowerCase().replace(/\s+/g, ' ');
  const roleGate = normalized.indexOf(
    "if not pg_has_role(current_user, 'sgs_rls_bypass', 'member') then",
  );
  if (roleGate < 0) return false;

  const denyReturn = normalized.indexOf('return false;', roleGate);
  const roleGateEnd = normalized.indexOf('end if;', denyReturn);
  const sessionFlag = normalized.indexOf(
    "current_setting('app.is_super_admin'",
    roleGateEnd,
  );
  return (
    denyReturn > roleGate &&
    roleGateEnd > denyReturn &&
    sessionFlag > roleGateEnd
  );
}

function hasRoleGatedGlobalAccess(scope) {
  const value = scope?.role_gated_global_access;
  return value === true || value === 't' || value === 'true';
}

async function setRoleGatedAdminContext(client, scope) {
  if (!hasRoleGatedGlobalAccess(scope)) return false;
  await client.query(
    `SELECT set_config('app.is_super_admin', 'true', false)`,
  );
  return true;
}

module.exports = {
  hasRoleGatedGlobalAccess,
  isRoleGatedSuperAdminSource,
  setRoleGatedAdminContext,
};
