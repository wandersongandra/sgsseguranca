import type { QueryRunner } from 'typeorm';
import { RevokeRuntimeSequenceUpdate1709000000430 } from '../migrations/1709000000430-revoke-runtime-sequence-update';

function createQueryRunner(
  roles = { runtime_exists: true, owner_exists: true },
  driver = 'postgres',
) {
  const query = jest.fn((sql: string) =>
    Promise.resolve(
      sql.includes('/* 0430:role-preflight */') ? [roles] : undefined,
    ),
  );
  return {
    query,
    connection: { options: { type: driver } },
    sql: () => query.mock.calls.map(([sql]) => sql.replace(/\s+/g, ' ')),
  };
}

describe('0430 runtime sequence privilege migration contract', () => {
  it('revokes UPDATE for existing and future sequences only', async () => {
    const runner = createQueryRunner();
    await new RevokeRuntimeSequenceUpdate1709000000430().up(
      runner as unknown as QueryRunner,
    );

    const statements = runner.sql();
    expect(statements).toHaveLength(3);
    expect(statements[1]).toBe(
      'REVOKE UPDATE ON ALL SEQUENCES IN SCHEMA public FROM sgs_app',
    );
    expect(statements[2]).toContain(
      'ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public REVOKE UPDATE ON SEQUENCES FROM sgs_app',
    );
    expect(statements.join('\n')).not.toMatch(/REVOKE (USAGE|SELECT)/);
  });

  it('does not change grants when the runtime role is absent', async () => {
    const runner = createQueryRunner({
      runtime_exists: false,
      owner_exists: true,
    });
    await new RevokeRuntimeSequenceUpdate1709000000430().up(
      runner as unknown as QueryRunner,
    );
    expect(runner.query).toHaveBeenCalledTimes(1);
  });

  it('restores the prior grants on rollback', async () => {
    const runner = createQueryRunner();
    await new RevokeRuntimeSequenceUpdate1709000000430().down(
      runner as unknown as QueryRunner,
    );

    expect(runner.sql()).toContain(
      'GRANT UPDATE ON ALL SEQUENCES IN SCHEMA public TO sgs_app',
    );
    expect(runner.sql().at(-1)).toContain(
      'ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public GRANT UPDATE ON SEQUENCES TO sgs_app',
    );
  });

  it('is a no-op outside PostgreSQL', async () => {
    const runner = createQueryRunner(undefined, 'better-sqlite3');
    await new RevokeRuntimeSequenceUpdate1709000000430().up(
      runner as unknown as QueryRunner,
    );
    expect(runner.query).not.toHaveBeenCalled();
  });
});
