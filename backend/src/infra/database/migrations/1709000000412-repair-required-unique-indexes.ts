import { MigrationInterface, QueryRunner } from 'typeorm';

type UniqueIndexTarget = {
  table: string;
  name: string;
  keys: string[];
  keySql: string;
  predicate: string;
  supersedingKeys?: string[];
};

type IndexState = {
  index_exists: boolean | string;
  is_unique: boolean | string;
  is_valid: boolean | string;
  is_ready: boolean | string;
  is_btree: boolean | string;
  belongs_to_table: boolean | string;
  key_expressions: string[] | string;
  predicate: string | null;
};

export const REQUIRED_UNIQUE_INDEXES: UniqueIndexTarget[] = [
  {
    table: 'aprs',
    name: 'UQ_aprs_company_numero_active',
    keys: ['company_id', 'numero'],
    keySql: '"company_id", "numero"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'nonconformities',
    name: 'UQ_nonconformities_company_codigo_nc_active',
    keys: ['company_id', 'codigo_nc'],
    keySql: '"company_id", "codigo_nc"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'cats',
    name: 'UQ_cats_company_numero_active',
    keys: ['company_id', 'numero'],
    keySql: '"company_id", "numero"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'rdos',
    name: 'UQ_rdos_company_numero_active',
    keys: ['company_id', 'numero'],
    keySql: '"company_id", "numero"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'service_orders',
    name: 'UQ_service_orders_company_numero_active',
    keys: ['company_id', 'numero'],
    keySql: '"company_id", "numero"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'push_subscriptions',
    name: 'UQ_push_subscriptions_endpoint_active',
    keys: ['endpoint'],
    keySql: '"endpoint"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'user_mfa_credentials',
    name: 'IDX_user_mfa_credentials_user_type_active',
    keys: ['user_id', 'type'],
    keySql: '"user_id", "type"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'users',
    name: 'IDX_users_auth_user_id_active',
    keys: ['auth_user_id'],
    keySql: '"auth_user_id"',
    predicate: '"deleted_at" IS NULL AND "auth_user_id" IS NOT NULL',
  },
  {
    table: 'users',
    name: 'UQ_users_email_company_active',
    keys: ['email', 'company_id'],
    keySql: '"email", "company_id"',
    predicate: '"email" IS NOT NULL AND "deleted_at" IS NULL',
  },
  {
    table: 'users',
    name: 'UQ_users_cpf_hash_active',
    keys: ['cpf_hash'],
    keySql: '"cpf_hash"',
    predicate: '"cpf_hash" IS NOT NULL AND "deleted_at" IS NULL',
  },
  {
    table: 'pts',
    name: 'UQ_pts_company_numero',
    keys: ['company_id', 'numero'],
    keySql: '"company_id", "numero"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'apr_rules',
    name: 'UQ_apr_rules_code',
    keys: ['code'],
    keySql: '"code"',
    predicate: '',
  },
  {
    table: 'dds',
    name: 'UQ_dds_document_code_active',
    keys: ['document_code'],
    keySql: '"document_code"',
    predicate: '"document_code" IS NOT NULL AND "deleted_at" IS NULL',
  },
  {
    table: 'apr_feature_flags',
    name: 'UQ_apr_feature_flags_key_tenant',
    keys: ['key', 'tenantid'],
    keySql: '"key", "tenantId"',
    predicate: '',
  },
  {
    table: 'apr_approval_steps',
    name: 'UQ_apr_approval_steps_apr_level',
    keys: ['apr_id', 'level_order'],
    keySql: '"apr_id", "level_order"',
    predicate: '',
  },
  {
    table: 'aprs',
    name: 'UQ_aprs_verification_code_active',
    keys: ['verification_code'],
    keySql: '"verification_code"',
    predicate: '"verification_code" IS NOT NULL AND "deleted_at" IS NULL',
  },
  {
    table: 'document_registry_versions',
    name: 'UQ_document_registry_versions_chain',
    keys: ['company_id', 'document_id', 'document_type', 'version'],
    keySql: '"company_id", "document_id", "document_type", "version"',
    predicate: '',
  },
  {
    table: 'document_registry',
    name: 'UQ_document_registry_module_document_code_ci_active',
    keys: ['module', 'upper(document_code::text)'],
    keySql: '"module", upper("document_code"::text)',
    predicate: '"deleted_at" IS NULL AND "document_code" IS NOT NULL',
    // A 0427 redefine este índice por empresa. Em produção a 0412 é diferida e
    // pode rodar depois dela, então as duas definições são aceitas.
    supersedingKeys: ['company_id', 'module', 'upper(document_code::text)'],
  },
  {
    table: 'companies',
    name: 'UQ_companies_cnpj_active',
    keys: ['cnpj'],
    keySql: '"cnpj"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'document_registry',
    name: 'UQ_document_registry_source_active',
    keys: ['module', 'entity_id', 'document_type'],
    keySql: '"module", "entity_id", "document_type"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'photographic_report_days',
    name: 'UQ_photographic_report_days_report_date_active',
    keys: ['report_id', 'activity_date'],
    keySql: '"report_id", "activity_date"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'photographic_report_images',
    name: 'UQ_photographic_report_images_report_order_active',
    keys: ['report_id', 'image_order'],
    keySql: '"report_id", "image_order"',
    predicate: '"deleted_at" IS NULL',
  },
  {
    table: 'photographic_reports',
    name: 'UQ_photographic_reports_company_verification_code',
    keys: ['company_id', 'verification_code'],
    keySql: '"company_id", "verification_code"',
    predicate: '"verification_code" IS NOT NULL AND "deleted_at" IS NULL',
  },
  {
    table: 'users',
    name: 'UQ_users_id_company_id',
    keys: ['id', 'company_id'],
    keySql: '"id", "company_id"',
    predicate: '',
  },
  {
    table: 'sites',
    name: 'UQ_sites_id_company_id',
    keys: ['id', 'company_id'],
    keySql: '"id", "company_id"',
    predicate: '',
  },
];

function isTruthy(value: unknown): boolean {
  return value === true || value === 't' || value === 'true';
}

function normalizeSql(value: string | null | undefined): string {
  return String(value || '')
    .toLowerCase()
    .replaceAll('"', '')
    .replace(/[\s()]/g, '');
}

function parseKeyExpressions(value: string[] | string): string[] {
  if (Array.isArray(value)) return value;
  const trimmed = value.replace(/^\{|\}$/g, '');
  return trimmed ? trimmed.split(',') : [];
}

// Não exportar funções daqui: o TypeORM as carregaria como migrations.
function hasExpectedDefinition(
  state: IndexState | undefined,
  target: UniqueIndexTarget,
): boolean {
  if (!state || !isTruthy(state.index_exists)) return false;

  const keys = parseKeyExpressions(state.key_expressions).map(normalizeSql);
  const matches = (expected: string[]) =>
    keys.length === expected.length &&
    keys.every((key, index) => key === normalizeSql(expected[index]));
  return (
    isTruthy(state.belongs_to_table) &&
    isTruthy(state.is_unique) &&
    isTruthy(state.is_btree) &&
    (matches(target.keys) ||
      Boolean(target.supersedingKeys && matches(target.supersedingKeys))) &&
    normalizeSql(state.predicate) === normalizeSql(target.predicate)
  );
}

async function readIndexState(
  queryRunner: QueryRunner,
  target: UniqueIndexTarget,
): Promise<IndexState | undefined> {
  const rows = (await queryRunner.query(
    `
      SELECT
        true AS index_exists,
        i.indisunique AS is_unique,
        i.indisvalid AS is_valid,
        i.indisready AS is_ready,
        am.amname = 'btree' AS is_btree,
        i.indrelid = to_regclass($1) AS belongs_to_table,
        ARRAY(
          SELECT pg_get_indexdef(i.indexrelid, position, true)
          FROM generate_series(1, i.indnkeyatts) AS key_position(position)
          ORDER BY position
        ) AS key_expressions,
        pg_get_expr(i.indpred, i.indrelid) AS predicate
      FROM pg_class index_relation
      JOIN pg_namespace index_schema ON index_schema.oid = index_relation.relnamespace
      JOIN pg_index i ON i.indexrelid = index_relation.oid
      JOIN pg_am am ON am.oid = index_relation.relam
      WHERE index_schema.nspname = 'public'
        AND index_relation.relname = $2
    `,
    [`public.${target.table}`, target.name],
  )) as IndexState[];

  return rows[0];
}

async function tableExists(
  queryRunner: QueryRunner,
  target: UniqueIndexTarget,
): Promise<boolean> {
  const rows = (await queryRunner.query(
    `SELECT to_regclass($1) IS NOT NULL AS table_exists`,
    [`public.${target.table}`],
  )) as Array<{ table_exists: boolean | string }>;
  return isTruthy(rows[0]?.table_exists);
}

export class RepairRequiredUniqueIndexes1709000000412 implements MigrationInterface {
  name = 'RepairRequiredUniqueIndexes1709000000412';
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const target of REQUIRED_UNIQUE_INDEXES) {
      if (!(await tableExists(queryRunner, target))) {
        throw new Error(`0412 requires public.${target.table}`);
      }

      let state = await readIndexState(queryRunner, target);
      if (state && !hasExpectedDefinition(state, target)) {
        throw new Error(
          `0412 found a conflicting definition for public.${target.name}`,
        );
      }

      if (!state) {
        const predicate = target.predicate ? `WHERE ${target.predicate}` : '';
        await queryRunner.query(`
          CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "${target.name}"
          ON public."${target.table}" (${target.keySql})
          ${predicate}
        `);
        state = await readIndexState(queryRunner, target);
      } else if (!isTruthy(state.is_valid) || !isTruthy(state.is_ready)) {
        await queryRunner.query(
          `REINDEX INDEX CONCURRENTLY public."${target.name}"`,
        );
        state = await readIndexState(queryRunner, target);
      }

      if (
        !hasExpectedDefinition(state, target) ||
        !isTruthy(state?.is_valid) ||
        !isTruthy(state?.is_ready)
      ) {
        throw new Error(
          `0412 could not confirm a valid unique index for public.${target.table}`,
        );
      }
    }
  }

  public async down(): Promise<void> {
    // Preserve active-row uniqueness during rollback.
  }
}
