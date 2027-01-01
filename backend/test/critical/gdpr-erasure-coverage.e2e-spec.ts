import { UsersService } from '../../src/modules/users/users.service';
import {
  EXPORT_RECORD_QUERIES,
  type ExportRecordQuery,
} from '../../src/modules/users/users-data-export.records';
import { TestApp } from '../helpers/test-app';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

type CatalogRow = {
  table_name: string;
  column_name: string;
  source: 'user_reference' | 'pii_column';
};

type FunctionRow = { definition: string | null };

type ExportQuery = Pick<ExportRecordQuery, 'sql'>;

/**
 * These are not a way to silence the catalog. Each entry is a documented
 * legal/operational hold that must be reviewed when its retention policy
 * changes. A table with a user reference stays a failure unless it is in this
 * list or the erasure function visibly handles the table.
 */
const ERASURE_LEGAL_EXCEPTIONS: Readonly<Record<string, string>> = {
  cats: 'CAT e acidente ocupacional: evidência legal do controlador, retida conforme a política documental de SST.',
  companies:
    'E-mail de contato da empresa é dado do controlador/estabelecimento, não é possível atribuí-lo ao titular sem regra de domínio.',
  contracts:
    'Nome do contratante pertence ao documento contratual e pode ser de terceiro; a eliminação exige validação do controlador.',
  disaster_recovery_executions:
    'Trilha de execução de recuperação de desastre é evidência operacional e pode conter o responsável pela operação.',
  document_registry_versions:
    'Cadeia append-only de versões é evidência de integridade documental e permanece sob retenção legal.',
  forensic_trail_events:
    'Trilha forense append-only mantém a cadeia de hashes para investigação de incidentes e não pode ser editada individualmente.',
  gdpr_deletion_requests:
    'O pedido de eliminação é a prova do exercício do direito e da decisão de retenção/eliminação.',
  mail_logs:
    'Logs transacionais de e-mail seguem a retenção operacional de 90 dias por segurança e suporte, com limpeza posterior.',
  pdf_integrity_records:
    'Registro criptográfico de integridade prova a autenticidade do PDF oficial e fica sob retenção do documento.',
  photographic_reports:
    'Nomes de cliente/projeto/responsável são metadados de relatório documental e podem pertencer a terceiros.',
  privacy_request_events:
    'Eventos do atendimento de privacidade formam a trilha de auditoria do pedido e da decisão do controlador.',
  privacy_requests:
    'A requisição de privacidade e seu estado são evidência de conformidade e não podem ser apagados junto com o titular.',
  tenant_onboarding_invites:
    'Convite de onboarding é registro do controlador/tenant antes da criação do titular e tem expiração própria.',
};

const EXPORT_LEGAL_EXCEPTIONS: Readonly<Record<string, string>> = {
  ...ERASURE_LEGAL_EXCEPTIONS,
  document_registry_versions:
    'A exportação entrega metadados do documento; versões append-only, hashes e conteúdo ficam na limitação documental.',
  forensic_trail_events:
    'A exportação entrega somente a contagem/inventário de segurança, nunca IP, token, hash ou payload forense.',
  gdpr_deletion_requests:
    'Pedidos de privacidade são trilha interna de conformidade, não conteúdo portátil automático.',
  pdf_integrity_records:
    'A exportação não inclui material criptográfico nem hashes internos de integridade documental.',
  privacy_request_events:
    'Eventos internos do atendimento não são retornados para não expor dados de terceiros e controles operacionais.',
  user_mfa_credentials:
    'Segredos TOTP são credenciais de autenticação e nunca podem entrar em uma exportação.',
  user_mfa_recovery_codes:
    'Códigos de recuperação são credenciais de autenticação e nunca podem entrar em uma exportação.',
  user_sessions:
    'Sessões e tokens são controles de segurança, não dados portáveis; somente a existência fica sob auditoria.',
};

const CATALOG_SQL = `
  WITH user_fk_columns AS (
    SELECT child.relname AS table_name, child_attr.attname AS column_name
    FROM pg_constraint fk
    INNER JOIN pg_class child ON child.oid = fk.conrelid
    INNER JOIN pg_namespace child_ns ON child_ns.oid = child.relnamespace
    INNER JOIN pg_class parent ON parent.oid = fk.confrelid
    INNER JOIN pg_namespace parent_ns ON parent_ns.oid = parent.relnamespace
    INNER JOIN LATERAL unnest(fk.conkey) AS key(attnum) ON TRUE
    INNER JOIN pg_attribute child_attr
      ON child_attr.attrelid = child.oid
     AND child_attr.attnum = key.attnum
    WHERE fk.contype = 'f'
      AND child_ns.nspname = 'public'
      AND parent_ns.nspname = 'public'
      AND parent.relname = 'users'
  ),
  user_reference_columns AS (
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND (
        lower(column_name) IN ('user_id', 'userid')
        OR lower(column_name) LIKE '%_user_id'
      )
  ),
  personal_columns AS (
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND (
        lower(column_name) IN (
          'cpf', 'cpf_hash', 'cpf_ciphertext', 'email', 'email_contato',
          'telefone', 'phone', 'celular', 'mobile', 'nome_completo',
          'full_name', 'nome_trabalhador', 'signer_name',
          'responsible_name', 'contractor_name', 'contact_name'
        )
        OR (lower(table_name) = 'users' AND lower(column_name) IN ('nome', 'name'))
      )
  )
  SELECT DISTINCT table_name, column_name, 'user_reference'::text AS source
  FROM (
    SELECT table_name, column_name FROM user_fk_columns
    UNION ALL
    SELECT table_name, column_name FROM user_reference_columns
  ) refs
  UNION
  SELECT DISTINCT table_name, column_name, 'pii_column'::text AS source
  FROM personal_columns
  ORDER BY table_name, column_name, source
`;

function groupCatalogRows(rows: CatalogRow[]) {
  const grouped = new Map<string, string[]>();
  for (const row of rows) {
    const columns = grouped.get(row.table_name) ?? [];
    columns.push(`${row.column_name} (${row.source})`);
    grouped.set(row.table_name, columns);
  }
  return grouped;
}

function functionHandlesTable(definition: string, tableName: string): boolean {
  return new RegExp(
    `\\b${tableName.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\b`,
    'i',
  ).test(definition);
}

function tablesReferencedBySql(sql: string): string[] {
  const tables = new Set<string>();
  const tablePattern =
    /\b(?:from|join)\s+(?:public\.)?["']?([a-z_][a-z0-9_]*)/gi;
  for (const match of sql.matchAll(tablePattern)) {
    if (match[1]) {
      tables.add(match[1].toLowerCase());
    }
  }
  return [...tables];
}

describeE2E('LGPD — cobertura catalogada de eliminação e portabilidade', () => {
  let testApp: TestApp;
  let candidates: Map<string, string[]>;
  let erasureFunction: string;
  let exportTables: Set<string>;

  beforeAll(async () => {
    testApp = await TestApp.create();

    const catalogRows = await testApp.setupQuery<CatalogRow[]>(CATALOG_SQL);
    candidates = groupCatalogRows(catalogRows);

    const functionRows = await testApp.setupQuery<FunctionRow[]>(`
      SELECT CASE
        WHEN to_regprocedure('public.gdpr_delete_user_data(uuid)') IS NULL
          THEN NULL
        ELSE pg_get_functiondef(
          to_regprocedure('public.gdpr_delete_user_data(uuid)')
        )
      END AS definition
    `);
    erasureFunction = functionRows[0]?.definition ?? '';

    const usersService = testApp.app.get(UsersService) as unknown as {
      buildDataPortabilityCountQueries: (
        userId: string,
        companyId: string,
      ) => Array<ExportQuery>;
    };
    const countQueries = usersService.buildDataPortabilityCountQueries(
      '00000000-0000-0000-0000-000000000000',
      '00000000-0000-0000-0000-000000000000',
    );
    const exportSql = [
      ...EXPORT_RECORD_QUERIES,
      ...countQueries,
      // `exportMyData()` loads these through TypeORM relations rather than raw SQL.
      { sql: 'FROM users JOIN profiles ON profiles.id = users.profile_id' },
      { sql: 'FROM sites JOIN users ON users.site_id = sites.id' },
      {
        sql: 'FROM user_consents JOIN consent_versions ON consent_versions.id = user_consents.version_id',
      },
    ];
    exportTables = new Set(
      exportSql.flatMap(({ sql }) => tablesReferencedBySql(sql)),
    );
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('exige que toda referência pessoal tenha cobertura de eliminação', () => {
    expect(erasureFunction).not.toBe('');
    for (const [tableName, reason] of Object.entries(
      ERASURE_LEGAL_EXCEPTIONS,
    )) {
      expect(reason.trim()).not.toBe('');
      expect(typeof tableName).toBe('string');
    }

    const uncovered = [...candidates.entries()]
      .filter(
        ([tableName]) =>
          !functionHandlesTable(erasureFunction, tableName) &&
          !ERASURE_LEGAL_EXCEPTIONS[tableName],
      )
      .map(([tableName, columns]) => ({ tableName, columns }));

    expect(uncovered).toEqual([]);
  });

  it('mantém a exportação com a mesma cobertura, ou uma exceção documentada', () => {
    for (const [tableName, reason] of Object.entries(EXPORT_LEGAL_EXCEPTIONS)) {
      expect(reason.trim()).not.toBe('');
      expect(typeof tableName).toBe('string');
    }

    const uncovered = [...candidates.entries()]
      .filter(
        ([tableName]) =>
          !exportTables.has(tableName) && !EXPORT_LEGAL_EXCEPTIONS[tableName],
      )
      .map(([tableName, columns]) => ({ tableName, columns }));

    expect(uncovered).toEqual([]);
  });
});
