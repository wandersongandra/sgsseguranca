import { Client } from 'pg';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

const HOST = process.env.E2E_DATABASE_HOST ?? '127.0.0.1';
const PORT = Number(process.env.E2E_DATABASE_PORT ?? 5433);
const DATABASE = process.env.E2E_DATABASE_NAME ?? 'sst_test';

const APPEND_ONLY_TABLES = [
  'pt_acessos',
  'apr_logs',
  'apr_approval_records',
  'dds_approval_records',
  'forensic_trail_events',
  'rdo_audit_events',
  'document_registry_versions',
  'privacy_request_events',
  'risk_history',
  'user_consents',
  'pt_prorrogacoes',
] as const;

const INSERTABLE_EVIDENCE_TABLES = [
  ...APPEND_ONLY_TABLES,
  'pdf_integrity_records',
  'signatures',
  'audit_logs',
  'document_registry',
] as const;

const READ_ONLY_EVIDENCE_TABLES = ['consent_versions'] as const;
const EVIDENCE_TABLES = new Set<string>([
  ...INSERTABLE_EVIDENCE_TABLES,
  ...READ_ONLY_EVIDENCE_TABLES,
]);

// Exceções explícitas: têm sufixo de registro/log, mas contratos próprios.
const SUFFIX_EXCEPTIONS = new Set([
  'idempotency_durable_records',
  'mail_logs',
]);

function connection(user: string, password: string): Client {
  return new Client({
    host: HOST,
    port: PORT,
    database: DATABASE,
    user,
    password,
  });
}

describeE2E('runtime evidence privileges (PostgreSQL real)', () => {
  let owner: Client;
  let app: Client;

  beforeAll(async () => {
    owner = connection(
      process.env.E2E_OWNER_USER ?? 'neondb_owner',
      process.env.E2E_OWNER_PASSWORD ?? 'neondb_owner_e2e',
    );
    app = connection(
      'sgs_app',
      process.env.E2E_SGS_APP_PASSWORD ?? 'sgs_app_e2e',
    );
    await owner.connect();
    await app.connect();
  }, 60_000);

  afterAll(async () => {
    await app?.end();
    await owner?.end();
  });

  async function writableColumn(table: string): Promise<string> {
    const result = await owner.query<{ column_name: string }>(
      `SELECT column_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = $1
          AND is_generated = 'NEVER'
          AND is_identity = 'NO'
        ORDER BY ordinal_position
        LIMIT 1`,
      [table],
    );
    const column = result.rows[0]?.column_name;
    if (!column) throw new Error(`No writable column found for ${table}`);
    return column;
  }

  async function expectPermissionDenied(query: string): Promise<void> {
    await expect(app.query(query)).rejects.toMatchObject({ code: '42501' });
  }

  it.each(APPEND_ONLY_TABLES)(
    '%s rejects UPDATE and DELETE for sgs_app with SQLSTATE 42501',
    async (table) => {
      const column = await writableColumn(table);
      await expectPermissionDenied(
        `UPDATE public."${table}" SET "${column}" = "${column}" WHERE false`,
      );
      await expectPermissionDenied(
        `DELETE FROM public."${table}" WHERE false`,
      );
    },
  );

  it.each(['signatures', 'audit_logs'])(
    '%s rejects DELETE for sgs_app with SQLSTATE 42501',
    async (table) => {
      await expectPermissionDenied(
        `DELETE FROM public."${table}" WHERE false`,
      );
    },
  );

  it.each([...INSERTABLE_EVIDENCE_TABLES])(
    '%s keeps INSERT available without creating a row',
    async (table) => {
      const column = await writableColumn(table);
      await expect(
        app.query(
          `INSERT INTO public."${table}" ("${column}")
           SELECT "${column}" FROM public."${table}" WHERE false`,
        ),
      ).resolves.toMatchObject({ rowCount: 0 });
    },
  );

  it('keeps the suffix catalog explicit when a new evidence-like table appears', async () => {
    const result = await owner.query<{ relname: string }>(
      `SELECT c.relname
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
          AND c.relname ~ '(_logs|_events|_history|_records|_versions|_acessos|_prorrogacoes)$'
        ORDER BY c.relname`,
    );
    const catalog = result.rows.map((row) => row.relname);
    const unclassified = catalog.filter(
      (table) => !EVIDENCE_TABLES.has(table) && !SUFFIX_EXCEPTIONS.has(table),
    );
    expect(unclassified).toEqual([]);
  });
});
