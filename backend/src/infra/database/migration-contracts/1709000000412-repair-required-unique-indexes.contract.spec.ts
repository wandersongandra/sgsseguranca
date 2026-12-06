import type { QueryRunner } from 'typeorm';
import {
  RepairRequiredUniqueIndexes1709000000412,
  REQUIRED_UNIQUE_INDEXES,
} from '../migrations/1709000000412-repair-required-unique-indexes';

type QueryRunnerDouble = Pick<QueryRunner, 'query'> & {
  query: jest.MockedFunction<QueryRunner['query']>;
};

function validState(target: (typeof REQUIRED_UNIQUE_INDEXES)[number]) {
  return {
    index_exists: true,
    is_unique: true,
    is_valid: true,
    is_ready: true,
    is_btree: true,
    belongs_to_table: true,
    key_expressions: target.keys,
    predicate: `(${target.predicate})`,
  };
}

function createQueryRunner(
  statesByName: Map<string, Array<Record<string, unknown> | undefined>>,
  missingTable = false,
): QueryRunnerDouble {
  const query = jest.fn() as jest.MockedFunction<QueryRunner['query']>;
  query.mockImplementation((sql: string, parameters?: unknown[]) => {
    if (sql.includes('AS table_exists')) {
      return Promise.resolve([{ table_exists: !missingTable }]);
    }
    if (sql.includes('FROM pg_class index_relation')) {
      const indexName =
        Array.isArray(parameters) && typeof parameters[1] === 'string'
          ? parameters[1]
          : '';
      const state = statesByName.get(indexName)?.shift();
      return Promise.resolve(state ? [state] : []);
    }
    return Promise.resolve(undefined);
  });
  return { query };
}

function statesForAllIndexes(): Map<
  string,
  Array<Record<string, unknown> | undefined>
> {
  return new Map(
    REQUIRED_UNIQUE_INDEXES.map((target) => [
      target.name,
      [validState(target)],
    ]),
  );
}

describe('0412 required unique-index repair contract', () => {
  it('covers the critical unique indexes identified by the audit', () => {
    expect(REQUIRED_UNIQUE_INDEXES.map(({ name }) => name).sort()).toEqual(
      [
        'UQ_aprs_company_numero_active',
        'UQ_nonconformities_company_codigo_nc_active',
        'UQ_cats_company_numero_active',
        'UQ_rdos_company_numero_active',
        'UQ_service_orders_company_numero_active',
        'UQ_push_subscriptions_endpoint_active',
        'IDX_user_mfa_credentials_user_type_active',
        'IDX_users_auth_user_id_active',
        'UQ_document_registry_module_document_code_ci_active',
        'UQ_companies_cnpj_active',
        'UQ_document_registry_source_active',
        'UQ_photographic_report_days_report_date_active',
        'UQ_photographic_report_images_report_order_active',
        'UQ_photographic_reports_company_verification_code',
        'UQ_users_email_company_active',
        'UQ_users_cpf_hash_active',
        'UQ_pts_company_numero',
        'UQ_apr_rules_code',
        'UQ_dds_document_code_active',
        'UQ_apr_feature_flags_key_tenant',
        'UQ_apr_approval_steps_apr_level',
        'UQ_aprs_verification_code_active',
        'UQ_document_registry_versions_chain',
        'UQ_users_id_company_id',
        'UQ_sites_id_company_id',
      ].sort(),
    );
    for (const target of REQUIRED_UNIQUE_INDEXES) {
      const normalizedKeys = target.keySql.split(',').map((key) =>
        key
          .toLowerCase()
          .replaceAll('"', '')
          .replace(/[\s()]/g, ''),
      );
      expect(normalizedKeys).toEqual(
        target.keys.map((key) => key.toLowerCase().replace(/[\s()]/g, '')),
      );
    }
  });

  it('leaves matching valid indexes in place', async () => {
    const queryRunner = createQueryRunner(statesForAllIndexes());

    await new RepairRequiredUniqueIndexes1709000000412().up(
      queryRunner as unknown as QueryRunner,
    );

    expect(
      queryRunner.query.mock.calls.some(([sql]) =>
        String(sql).includes('REINDEX INDEX CONCURRENTLY'),
      ),
    ).toBe(false);
    expect(
      queryRunner.query.mock.calls.some(([sql]) =>
        String(sql).includes('CREATE UNIQUE INDEX CONCURRENTLY'),
      ),
    ).toBe(false);
  });

  it('rebuilds a matching invalid index and creates a missing index concurrently', async () => {
    const [invalidTarget, missingTarget] = REQUIRED_UNIQUE_INDEXES;
    const states = statesForAllIndexes();
    states.set(invalidTarget.name, [
      { ...validState(invalidTarget), is_valid: false },
      validState(invalidTarget),
    ]);
    states.set(missingTarget.name, [undefined, validState(missingTarget)]);
    const queryRunner = createQueryRunner(states);

    await new RepairRequiredUniqueIndexes1709000000412().up(
      queryRunner as unknown as QueryRunner,
    );

    expect(
      queryRunner.query.mock.calls.some(([sql]) =>
        String(sql).includes('REINDEX INDEX CONCURRENTLY'),
      ),
    ).toBe(true);
    expect(
      queryRunner.query.mock.calls.some(([sql]) =>
        String(sql).includes('CREATE UNIQUE INDEX CONCURRENTLY'),
      ),
    ).toBe(true);
  });

  it('creates full unique indexes without adding a partial predicate', async () => {
    const target = REQUIRED_UNIQUE_INDEXES.find(
      ({ name }) => name === 'UQ_apr_rules_code',
    );
    if (!target) throw new Error('APR rules unique-index target missing');

    const states = statesForAllIndexes();
    states.set(target.name, [undefined, validState(target)]);
    const queryRunner = createQueryRunner(states);

    await new RepairRequiredUniqueIndexes1709000000412().up(
      queryRunner as unknown as QueryRunner,
    );

    const createIndex = queryRunner.query.mock.calls.find(([sql]) =>
      String(sql).includes(`ON public."${target.table}" ("code")`),
    );
    expect(String(createIndex?.[0])).toContain(
      'CREATE UNIQUE INDEX CONCURRENTLY',
    );
    expect(String(createIndex?.[0])).not.toMatch(/\bWHERE\b/i);
  });

  it('aborts on an index name with a conflicting definition', async () => {
    const target = REQUIRED_UNIQUE_INDEXES[0];
    const states = statesForAllIndexes();
    states.set(target.name, [
      { ...validState(target), key_expressions: ['numero'] },
    ]);
    const queryRunner = createQueryRunner(states);

    await expect(
      new RepairRequiredUniqueIndexes1709000000412().up(
        queryRunner as unknown as QueryRunner,
      ),
    ).rejects.toThrow(
      `0412 found a conflicting definition for public.${target.name}`,
    );
  });

  it('accepts the company-scoped document code index left by 0427', async () => {
    const target = REQUIRED_UNIQUE_INDEXES.find(
      ({ name }) =>
        name === 'UQ_document_registry_module_document_code_ci_active',
    );
    if (!target?.supersedingKeys) {
      throw new Error('Document code unique-index target missing');
    }
    const states = statesForAllIndexes();
    states.set(target.name, [
      { ...validState(target), key_expressions: target.supersedingKeys },
    ]);

    await expect(
      new RepairRequiredUniqueIndexes1709000000412().up(
        createQueryRunner(states) as unknown as QueryRunner,
      ),
    ).resolves.toBeUndefined();
  });

  it('fails closed when a required table is absent', async () => {
    const queryRunner = createQueryRunner(statesForAllIndexes(), true);

    await expect(
      new RepairRequiredUniqueIndexes1709000000412().up(
        queryRunner as unknown as QueryRunner,
      ),
    ).rejects.toThrow('0412 requires public.aprs');
  });

  it('preserves active-row uniqueness during rollback', async () => {
    await new RepairRequiredUniqueIndexes1709000000412().down();
  });
});
