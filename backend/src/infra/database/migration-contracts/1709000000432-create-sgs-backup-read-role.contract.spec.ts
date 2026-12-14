import type { QueryRunner } from 'typeorm';
import { CreateSgsBackupReadRole1709000000432 } from '../migrations/1709000000432-create-sgs-backup-read-role';

function createQueryRunner(driver = 'postgres') {
  return {
    connection: { options: { type: driver } },
    query: jest.fn().mockResolvedValue(undefined),
  };
}

describe('0432 dedicated backup role migration contract', () => {
  it('creates a disabled read-only role and explicit SELECT policies for RLS tables', async () => {
    const runner = createQueryRunner();

    await new CreateSgsBackupReadRole1709000000432().up(
      runner as unknown as QueryRunner,
    );

    const statements = runner.query.mock.calls.map(([sql]) =>
      String(sql).replace(/\s+/g, ' '),
    );
    expect(statements[0]).toBe("SET LOCAL lock_timeout = '5s'");
    expect(statements[1]).toContain('CREATE ROLE sgs_backup NOLOGIN');
    expect(statements[1]).toContain('PASSWORD NULL');
    expect(statements[1]).toContain('NOBYPASSRLS');
    expect(statements[1]).toContain('NOINHERIT');
    expect(statements[1]).toContain('pg_auth_members');
    expect(statements[1]).toContain('GRANT SELECT ON ALL TABLES');
    expect(statements[1]).toContain(
      'GRANT SELECT ON TABLE %I.%I TO sgs_backup',
    );
    expect(statements[1]).toContain('GRANT SELECT ON ALL SEQUENCES');
    expect(statements[1]).toContain(
      'REVOKE CREATE ON DATABASE %I FROM sgs_backup',
    );
    expect(statements[1]).toContain(
      'CREATE POLICY sgs_backup_read_0432 ON %I.%I AS PERMISSIVE FOR SELECT TO sgs_backup USING (true)',
    );
    expect(statements[1]).toContain(
      'ALTER POLICY %I ON %I.%I USING ((%s) OR current_user = %L)',
    );
    expect(statements[1]).toContain("p.polcmd IN ('r', '*')");
    expect(statements[1]).toContain('migrated_expression');
    expect(statements[1]).toContain('SGS_BACKUP_0432:');
    expect(statements[1]).not.toMatch(
      /GRANT\s+(INSERT|UPDATE|DELETE|TRUNCATE)/i,
    );
  });

  it('removes only the migration policy and access grants on rollback', async () => {
    const runner = createQueryRunner();

    await new CreateSgsBackupReadRole1709000000432().down(
      runner as unknown as QueryRunner,
    );

    const sql = runner.query.mock.calls
      .map(([statement]) => String(statement))
      .join('\n');
    expect(sql).toContain('DROP POLICY sgs_backup_read_0432');
    expect(sql).toContain('REVOKE ALL PRIVILEGES ON ALL TABLES');
    expect(sql).toContain('REVOKE ALL PRIVILEGES ON ALL SEQUENCES');
    expect(sql).toContain('ALTER ROLE sgs_backup NOLOGIN PASSWORD NULL');
    expect(sql).toContain("LENGTH('SGS_BACKUP_0432:')");
    expect(sql).toContain('rollback policy expression changed after migration');
    expect(sql).not.toContain('DROP ROLE sgs_backup');
  });

  it('is a no-op outside PostgreSQL', async () => {
    const runner = createQueryRunner('better-sqlite3');

    await new CreateSgsBackupReadRole1709000000432().up(
      runner as unknown as QueryRunner,
    );
    await new CreateSgsBackupReadRole1709000000432().down(
      runner as unknown as QueryRunner,
    );

    expect(runner.query).not.toHaveBeenCalled();
  });
});
