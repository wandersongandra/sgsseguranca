const { Client } = require('/app/node_modules/pg');

function readMigrationTarget() {
  const value = process.env.DATABASE_MIGRATION_URL;
  if (!value) throw new Error('DATABASE_MIGRATION_URL is required');

  const target = new URL(value);
  const expectedDatabase = process.env.DATABASE_NAME;
  if (
    target.protocol !== 'postgres:' &&
    target.protocol !== 'postgresql:'
  ) {
    throw new Error('migration database protocol rejected');
  }
  if (
    target.hostname !== 'postgres' ||
    !expectedDatabase ||
    decodeURIComponent(target.pathname.slice(1)) !== expectedDatabase ||
    decodeURIComponent(target.username) !== 'sgs_migrator'
  ) {
    throw new Error('migration database target rejected');
  }

  return value;
}

async function grantRuntimePrivileges() {
  const client = new Client({ connectionString: readMigrationTarget() });
  await client.connect();
  try {
    await client.query('GRANT USAGE ON SCHEMA public TO sgs_app');
    await client.query(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sgs_app',
    );
    await client.query(
      'GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO sgs_app',
    );
    await client.query(
      'REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM sgs_app',
    );
    await client.query(`
      GRANT EXECUTE ON FUNCTION
        public.current_company(),
        public.is_super_admin(),
        public.current_user_role(),
        public.current_app_user_id(),
        public.current_site_id(),
        public.current_site_scope(),
        public.current_site_ids(),
        public.update_updated_at_column(),
        public.try_parse_uuid(text),
        public.find_login_user(text, text),
        public.update_login_user_password_hash(uuid, text),
        public.find_user_bridge(uuid, uuid),
        public.reset_login_user_password(uuid, text),
        public.verify_signature_by_hash_public(text),
        public.verify_apr_evidence_by_hash_public(text)
      TO sgs_app
    `);
    await client.query(`
      ALTER DEFAULT PRIVILEGES FOR ROLE sgs_migrator IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sgs_app
    `);
    await client.query(`
      ALTER DEFAULT PRIVILEGES FOR ROLE sgs_migrator IN SCHEMA public
      GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO sgs_app
    `);

    const { rows } = await client.query(`
      SELECT role.rolsuper, role.rolbypassrls,
             pg_has_role('sgs_app', 'sgs_rls_bypass', 'MEMBER') AS bypass_member
      FROM pg_roles role
      WHERE role.rolname = 'sgs_app'
    `);
    if (
      rows.length !== 1 ||
      rows[0].rolsuper ||
      rows[0].rolbypassrls ||
      rows[0].bypass_member
    ) {
      throw new Error('runtime database role posture rejected');
    }
  } finally {
    await client.end();
  }
}

grantRuntimePrivileges().catch((error) => {
  console.error(`[sgs-postgres] runtime grants failed: ${error.message}`);
  process.exitCode = 1;
});
