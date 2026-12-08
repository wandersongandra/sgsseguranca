import type { QueryRunner } from 'typeorm';
import { EnforceUserSitesSameTenantRelations1709000000413 } from '../migrations/1709000000413-enforce-user-sites-same-tenant-relations';

type QueryRunnerDouble = Pick<QueryRunner, 'query'> & {
  query: jest.MockedFunction<QueryRunner['query']>;
};

function createQueryRunner(): QueryRunnerDouble {
  return {
    query: jest.fn() as jest.MockedFunction<QueryRunner['query']>,
  };
}

describe('0413 user_sites same-tenant foreign key migration contract', () => {
  it('adds and validates tenant-paired user and site references', async () => {
    const queryRunner = createQueryRunner();
    queryRunner.query.mockResolvedValueOnce([]);
    queryRunner.query.mockResolvedValueOnce([]);
    queryRunner.query.mockResolvedValueOnce([]);
    queryRunner.query.mockResolvedValueOnce([]);
    queryRunner.query.mockResolvedValueOnce([]);
    queryRunner.query.mockResolvedValueOnce([]);

    await new EnforceUserSitesSameTenantRelations1709000000413().up(
      queryRunner as unknown as QueryRunner,
    );

    expect(queryRunner.query).toHaveBeenCalledTimes(6);
    const statements = queryRunner.query.mock.calls.map(([sql]) =>
      String(sql).replace(/\s+/g, ' '),
    );
    expect(statements[1]).toContain('FOREIGN KEY ("user_id", "company_id")');
    expect(statements[1]).toContain(
      'REFERENCES public."users" ("id", "company_id")',
    );
    expect(statements[1]).toContain('ON DELETE CASCADE NOT VALID');
    expect(statements[2]).toContain(
      'VALIDATE CONSTRAINT "FK_user_sites_tenant_user"',
    );
    expect(statements[4]).toContain('FOREIGN KEY ("site_id", "company_id")');
    expect(statements[4]).toContain(
      'REFERENCES public."sites" ("id", "company_id")',
    );
    expect(statements[5]).toContain(
      'VALIDATE CONSTRAINT "FK_user_sites_tenant_site"',
    );
  });

  it('rejects a same-name constraint whose columns, target, or delete action differ', async () => {
    const queryRunner = createQueryRunner();
    queryRunner.query.mockResolvedValueOnce([
      {
        definition_matches: false,
        is_validated: false,
      },
    ]);

    await expect(
      new EnforceUserSitesSameTenantRelations1709000000413().up(
        queryRunner as unknown as QueryRunner,
      ),
    ).rejects.toThrow('0413 found an existing FK_user_sites_tenant_user');
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });

  it('validates a matching existing constraint and skips one already validated', async () => {
    const queryRunner = createQueryRunner();
    queryRunner.query
      .mockResolvedValueOnce([
        {
          definition_matches: true,
          is_validated: false,
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          definition_matches: true,
          is_validated: true,
        },
      ]);

    await new EnforceUserSitesSameTenantRelations1709000000413().up(
      queryRunner as unknown as QueryRunner,
    );

    expect(queryRunner.query).toHaveBeenCalledTimes(3);
    expect(String(queryRunner.query.mock.calls[1]?.[0])).toContain(
      'VALIDATE CONSTRAINT "FK_user_sites_tenant_user"',
    );
  });
});
