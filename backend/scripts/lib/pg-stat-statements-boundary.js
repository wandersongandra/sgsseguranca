'use strict';

const RELATIONS = ['pg_stat_statements', 'pg_stat_statements_info'];
const NEON_EXTENSION_OWNER = 'neondb_owner';
const NEON_MANAGED_RELATION_OWNER = 'cloud_admin';
const NEON_MANAGED_ACL_GRANTOR = 'cloud_admin';
const RUNTIME_PRIVILEGED_ROLES = new Set([
  'pg_monitor',
  'pg_read_all_stats',
  'pg_read_all_settings',
  'pg_stat_scan_tables',
  'pg_read_server_files',
  'pg_write_server_files',
  'pg_execute_server_program',
  'pg_signal_backend',
  'pg_read_all_data',
  'pg_write_all_data',
  'neon_superuser',
  'cloud_admin',
]);
const PROVIDER_ROLES = new Set(['cloud_admin', 'neon_superuser']);

function isTruthy(value) {
  return value === true || value === 't' || value === 'true';
}

function relationMap(rows) {
  return new Map(rows.map((row) => [String(row.relation_name), row]));
}

function aclRowsFor(acls, relationName) {
  return acls.filter((row) => String(row.relation_name) === relationName);
}

// O driver `pg` entrega `name[]` como texto ('{a,b}'): ignorá-lo faria o
// check de membership privilegiada nunca falhar.
function normalizeRoleNames(value) {
  const roles =
    typeof value === 'string'
      ? value.replace(/^\{|\}$/g, '').split(',')
      : value;
  if (!Array.isArray(roles)) return [];
  return roles
    .map((role) => String(role || '').replace(/^"|"$/g, ''))
    .filter((role) => role.length > 0);
}

function classifyAclEntry({
  relationName,
  acl,
  runtimeRole,
  requireAdminNormalization,
}) {
  const grantee = String(acl.grantee || '');
  const privilege = String(acl.privilege_type || '');
  const grantor = String(acl.grantor || '');

  if (grantee === 'PUBLIC') return [];
  if (grantee === runtimeRole) {
    return [`${relationName} has a direct runtime ACL`];
  }
  if (grantee === 'sgs_admin') {
    const allowed =
      !requireAdminNormalization ||
      (relationName === 'pg_stat_statements' &&
        privilege === 'SELECT' &&
        !isTruthy(acl.is_grantable));
    return allowed ? [] : [`${relationName} has an unsafe admin ACL`];
  }
  if (!PROVIDER_ROLES.has(grantee) || grantor !== NEON_MANAGED_ACL_GRANTOR) {
    return [`${relationName} has an unknown or customer-controlled ACL`];
  }
  return [];
}

function classifyRelationAcls({
  relationName,
  relationAcls,
  runtimeRole,
  requireAdminNormalization,
}) {
  const failures = [];
  const publicAcls = relationAcls.filter(
    (row) => String(row.grantee || '') === 'PUBLIC',
  );
  const publicSelect = publicAcls.filter(
    (row) =>
      String(row.privilege_type || '') === 'SELECT' &&
      String(row.grantor || '') === NEON_MANAGED_ACL_GRANTOR &&
      !isTruthy(row.is_grantable),
  );
  if (publicSelect.length !== 1 || publicAcls.length !== 1) {
    failures.push(
      `${relationName} PUBLIC ACL is not provider-owned SELECT only`,
    );
  }
  if (
    publicAcls.some(
      (row) => String(row.grantor || '') !== NEON_MANAGED_ACL_GRANTOR,
    )
  ) {
    failures.push(`unexpected PUBLIC ACL provenance on ${relationName}`);
  }
  for (const acl of relationAcls) {
    failures.push(
      ...classifyAclEntry({
        relationName,
        acl,
        runtimeRole,
        requireAdminNormalization,
      }),
    );
  }
  return {
    failures,
    publicAclGrantors: publicAcls.map((row) => String(row.grantor || '')),
  };
}

function classifyRelationBoundary({
  relationName,
  relationRows,
  acls,
  runtimeRole,
  requireAdminNormalization,
}) {
  const relation = relationRows.get(relationName);
  if (!relation) {
    return {
      failures: [`${relationName} relation is missing`],
      owner: null,
      publicAclGrantors: undefined,
    };
  }

  const owner = String(relation.owner || '');
  const failures = [];
  if (owner !== NEON_MANAGED_RELATION_OWNER) {
    failures.push(`unexpected ${relationName} owner`);
  }
  const aclResult = classifyRelationAcls({
    relationName,
    relationAcls: aclRowsFor(acls, relationName),
    runtimeRole,
    requireAdminNormalization,
  });
  return {
    failures: [...failures, ...aclResult.failures],
    owner,
    publicAclGrantors: aclResult.publicAclGrantors,
  };
}

function classifyPgStatStatementsBoundary({
  relations,
  acls,
  extensionOwner,
  canSetProviderRole,
  currentUser,
  runtimeRole,
  runtimePrivilegedMemberships = [],
  requireAdminNormalization = true,
}) {
  const relationRows = relationMap(relations);
  const failures = [];
  const normalizedRuntimePrivilegedMemberships = normalizeRoleNames(
    runtimePrivilegedMemberships,
  );
  const relationOwners = {};
  const publicAclGrantors = {};

  if (String(extensionOwner || '') !== NEON_EXTENSION_OWNER) {
    failures.push('unexpected extension owner for pg_stat_statements');
  }
  if (
    String(runtimeRole || currentUser || '') === NEON_MANAGED_RELATION_OWNER ||
    canSetProviderRole
  ) {
    failures.push('unexpected SET ROLE capability for cloud_admin');
  }
  if (
    normalizedRuntimePrivilegedMemberships.some((role) =>
      RUNTIME_PRIVILEGED_ROLES.has(role),
    )
  ) {
    failures.push('runtime privileged membership is present');
  }

  for (const relationName of RELATIONS) {
    const result = classifyRelationBoundary({
      relationName,
      relationRows,
      acls,
      runtimeRole: String(runtimeRole || 'sgs_app'),
      requireAdminNormalization,
    });
    failures.push(...result.failures);
    if (result.owner !== null) {
      relationOwners[relationName] = result.owner;
      publicAclGrantors[relationName] = result.publicAclGrantors;
    }
  }

  return {
    classification:
      failures.length === 0 ? 'MANAGED_PROVIDER_CONSTRAINT' : 'FAIL',
    failures,
    provider: 'Neon',
    extensionOwner: String(extensionOwner || ''),
    relationOwners,
    publicAclGrantors,
    managedRelationOwner: NEON_MANAGED_RELATION_OWNER,
    managedAclGrantor: NEON_MANAGED_ACL_GRANTOR,
    executorRole: String(currentUser || ''),
    runtimeRole: String(runtimeRole || currentUser || ''),
    runtimePrivilegedMemberships: normalizedRuntimePrivilegedMemberships,
    pgStatStatementsOwner: relationOwners.pg_stat_statements || null,
    pgStatStatementsInfoOwner: relationOwners.pg_stat_statements_info || null,
    customerCanRevokeProviderAcl: false,
    customerCanSetProviderRole: isTruthy(canSetProviderRole),
    customerRole: String(runtimeRole || currentUser || ''),
    relations: RELATIONS,
  };
}

async function inspectPgStatStatementsBoundary(client, options = {}) {
  const runtimeRole = options.runtimeRole || 'sgs_app';
  const relationResult = await client.query(
    `
      SELECT
        c.relname AS relation_name,
        c.relkind,
        pg_get_userbyid(c.relowner) AS owner,
        pg_get_viewdef(c.oid, true) AS view_definition
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = ANY($1::text[])
      ORDER BY c.relname
    `,
    [RELATIONS],
  );
  const extensionResult = await client.query(`
    SELECT pg_get_userbyid(extowner) AS extension_owner
    FROM pg_extension
    WHERE extname = 'pg_stat_statements'
  `);
  const aclResult = await client.query(
    `
      SELECT
        c.relname AS relation_name,
        CASE WHEN acl.grantee = 0 THEN 'PUBLIC'
             ELSE pg_get_userbyid(acl.grantee) END AS grantee,
        pg_get_userbyid(acl.grantor) AS grantor,
        acl.privilege_type,
        acl.is_grantable
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
      WHERE n.nspname = 'public'
        AND c.relname = ANY($1::text[])
      ORDER BY c.relname, grantee, acl.privilege_type
    `,
    [RELATIONS],
  );
  const roleResult = await client.query(
    `
      SELECT
        current_user AS current_user,
        pg_has_role($1::name, 'cloud_admin', 'SET') AS can_set_provider_role
    `,
    [runtimeRole],
  );
  const runtimeRoleResult = await client.query(
    `
      WITH RECURSIVE inherited_roles(role_oid) AS (
        SELECT oid FROM pg_roles WHERE rolname = $1::name
        UNION
        SELECT am.roleid
        FROM pg_auth_members am
        JOIN inherited_roles ir ON ir.role_oid = am.member
        WHERE am.inherit_option
      )
      SELECT COALESCE(
        array_agg(r.rolname::text ORDER BY r.rolname),
        ARRAY[]::text[]
      ) AS runtime_privileged_memberships
      FROM inherited_roles ir
      JOIN pg_roles r ON r.oid = ir.role_oid
      WHERE r.rolname = ANY($2::text[])
    `,
    [runtimeRole, [...RUNTIME_PRIVILEGED_ROLES]],
  );

  const result = classifyPgStatStatementsBoundary({
    relations: relationResult.rows,
    acls: aclResult.rows,
    extensionOwner: extensionResult.rows[0]?.extension_owner,
    canSetProviderRole: roleResult.rows[0]?.can_set_provider_role,
    currentUser: roleResult.rows[0]?.current_user,
    runtimeRole,
    runtimePrivilegedMemberships:
      runtimeRoleResult.rows[0]?.runtime_privileged_memberships,
    requireAdminNormalization: options.requireAdminNormalization !== false,
  });

  return {
    ...result,
    relationMetadata: relationResult.rows.map((row) => ({
      relation_name: row.relation_name,
      relkind: row.relkind,
      owner: row.owner,
      has_view_definition: Boolean(row.view_definition),
    })),
    aclRows: aclResult.rows,
    extensionOwner: extensionResult.rows[0]?.extension_owner || null,
  };
}

function evaluatePgStatBehavior({
  ownQueryVisible,
  foreignQueryVisible,
  sameRoleCrossSessionVisible,
  sensitiveLiteralVisible,
  infoSensitiveFields,
  resetDenied,
}) {
  const failures = [];
  if (!ownQueryVisible) failures.push('own query is not visible');
  if (foreignQueryVisible) failures.push('foreign-role query is visible');
  if (!sameRoleCrossSessionVisible) {
    failures.push('same-role cross-session visibility is missing');
  }
  if (sensitiveLiteralVisible) failures.push('sensitive literal is visible');
  if (infoSensitiveFields) failures.push('info view exposes sensitive fields');
  if (!resetDenied) failures.push('runtime reset is not denied');

  return {
    classification: failures.length === 0 ? 'PASS' : 'FAIL',
    failures,
    sensitiveLiterals: sensitiveLiteralVisible ? 'PRESENT' : 'NONE',
    reset: resetDenied ? 'DENIED' : 'ALLOWED',
  };
}

module.exports = {
  RELATIONS,
  classifyPgStatStatementsBoundary,
  evaluatePgStatBehavior,
  inspectPgStatStatementsBoundary,
};
