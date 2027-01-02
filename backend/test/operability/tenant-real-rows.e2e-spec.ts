/**
 * Company B against the real rows of company A.
 *
 * Seeds one row of company A in every business table, with a marker in the
 * free-text columns, and calls every protected route as the administrator of
 * company B, using the real ids of those rows. It proves that:
 *
 * - no answer to company B carries the marker or an id of company A;
 * - no row of company A changes, whatever company B sends;
 * - an id of company A gets the same answer as an id that does not exist, so
 *   the API does not even tell company B that the record is there;
 * - company B's token with company A's header is refused on every read;
 * - the sweep has teeth: company A reads its own rows on the same routes.
 *
 * A route answering 200 with an empty body is not a leak: the comparison with
 * an unknown id decides, not the status code.
 *
 * Inside company A, the technician of one site reads every route the same way
 * against rows of another site, its people and its documents.
 */
import type { Type } from '@nestjs/common';
import { getMetadataStorage } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { syntheticCpf } from '../flows/synthetic-identifiers';
import { TestApp, type LoginSession } from '../helpers/test-app';
import {
  discoverEndpoints,
  type DiscoveredEndpoint,
  type HttpMethod,
} from './route-discovery';

/** Mail is off in the tests: the route answers 503 before it reads anything. */
const SERVICE_OFF = new Set(['POST /mail/send-stored-document']);

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

const COMPANY_MARKER = 'LINHA-DA-EMPRESA-A';
const SITE_MARKER = 'LINHA-DA-OBRA-2';
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_BODY_ATTEMPTS = 15;
/** Reads in which the owner must see the marker, or the sweep is blind. */
const MIN_READS_WITH_MARKER = 80;
const MIN_READS_WITH_SITE_MARKER = 60;

/** Global catalogs and rows that TestApp already creates for each company. */
const NOT_SEEDED = new Set([
  'companies',
  'migrations',
  'permissions',
  'profiles',
  'role_permissions',
  'roles',
  'sites',
  'user_roles',
  'user_sites',
  'users',
]);

/** Table behind the `:id` of a route; the longest matching prefix wins. */
const TABLE_BY_PATH: Record<string, string> = {
  '/admin/gdpr': 'gdpr_deletion_requests',
  '/admin/tenants': 'companies',
  '/ai/analyze-apr': 'aprs',
  '/ai/analyze-checklist': 'checklists',
  '/ai/analyze-pt': 'pts',
  '/ai/sst/history': 'ai_interactions',
  '/dashboard': 'aprs',
  '/documents/import': 'document_imports',
  '/expenses/reports': 'expense_reports',
  '/sessions': 'user_sessions',
  '/tenant-lifecycle': 'tenant_onboarding_invites',
};

/** Table behind the other path parameters, as `first segment:parameter`. */
const TABLE_BY_PARAM: Record<string, string> = {
  'admin:requestId': 'gdpr_deletion_requests',
  'aprs:riskItemId': 'apr_risk_items',
  'aprs:targetId': 'aprs',
  'cats:attachmentId': 'document_video_attachments',
  'checklists:modelId': 'checklists',
  'checklists:templateId': 'checklists',
  'dds:approvalId': 'dds_approval_records',
  'dds:attachmentId': 'document_video_attachments',
  'dds:inviteId': 'dds_signature_invites',
  'dossiers:contractId': 'contracts',
  'expenses:itemId': 'expense_items',
  'mail:jobId': 'mail_logs',
  'photographic-reports:dayId': 'photographic_report_days',
  'photographic-reports:exportId': 'photographic_report_exports',
  'photographic-reports:imageId': 'photographic_report_images',
  'rdos:attachmentId': 'document_video_attachments',
  'reports:jobId': 'reports',
  'signatures:document_id': 'aprs',
};

/** Path parameters that are not ids. */
const LITERAL_PARAMS: Record<string, string> = {
  activityIndex: '0',
  attachmentIndex: '0',
  checklistField: 'trabalho_altura_checklist',
  hash: 'a'.repeat(64),
  index: '0',
  itemIndex: '0',
  photoIndex: '0',
  tipoAtividade: 'altura',
  type: 'apr',
  week: '1',
  year: '2027',
};

/** Parameters without a tenant row behind them; anything else must be mapped. */
const PARAMS_WITHOUT_ROW = new Set([
  'admin:jobId',
  'admin:otherCompanyId',
  'admin:userCompanyId',
  'profiles:id',
  'push:encodedEndpoint',
]);

/** Routes that end the caller's own session. */
const SESSION_ENDING = new Set(['POST /auth/logout', 'DELETE /sessions']);

type Column = {
  table: string;
  name: string;
  type: string;
  kind: string;
  nullable: boolean;
  has_default: boolean;
  max_length: number | null;
  labels: string[] | null;
};
type ForeignKey = {
  table: string;
  target: string;
  columns: string[];
  targets: string[];
};
type Check = { table: string; definition: string };
type Body = Record<string, unknown>;
type Answer = { status: number; text: string };

const routeName = (endpoint: DiscoveredEndpoint) =>
  `${endpoint.method} ${endpoint.path}`;

describeE2E('Empresa B contra as linhas reais da empresa A', () => {
  let testApp: TestApp;
  let database: Client;
  let csrf: Record<string, string>;
  let sessionA: LoginSession;
  let sessionB: LoginSession;
  let companyA: { companyId: string; siteId: string };
  let personA: string;
  let marker = COMPANY_MARKER;
  let endpoints: DiscoveredEndpoint[];
  const rows = new Map<string, string>();
  const tenantTables = new Set<string>();
  const unmapped = new Set<string>();
  const bodies = new Map<string, Body>();

  // ---- seed -----------------------------------------------------------------

  async function readCatalog() {
    const columns = await database.query<Column>(`
      SELECT c.relname AS "table", a.attname AS name, t.typname AS type,
             t.typtype AS kind, NOT a.attnotnull AS nullable,
             d.oid IS NOT NULL AS has_default,
             CASE WHEN a.atttypid IN (1042, 1043) AND a.atttypmod > 0
                  THEN a.atttypmod - 4 END AS max_length,
             (SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder)
              FROM pg_enum e WHERE e.enumtypid = t.oid) AS labels
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0
      JOIN pg_type t ON t.oid = a.atttypid
      LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        AND NOT c.relispartition AND NOT a.attisdropped
        AND a.attgenerated = '' AND a.attidentity = ''
      ORDER BY c.relname, a.attnum`);
    const foreignKeys = await database.query<ForeignKey>(`
      SELECT fk.conrelid::regclass::text AS "table",
             fk.confrelid::regclass::text AS target,
             (SELECT array_agg(a.attname::text ORDER BY k.position)
              FROM unnest(fk.conkey) WITH ORDINALITY k(number, position)
              JOIN pg_attribute a
                ON a.attrelid = fk.conrelid AND a.attnum = k.number) AS columns,
             (SELECT array_agg(a.attname::text ORDER BY k.position)
              FROM unnest(fk.confkey) WITH ORDINALITY k(number, position)
              JOIN pg_attribute a
                ON a.attrelid = fk.confrelid AND a.attnum = k.number) AS targets
      FROM pg_constraint fk WHERE fk.contype = 'f'`);
    const checks = await database.query<Check>(`
      SELECT conrelid::regclass::text AS "table",
             pg_get_constraintdef(oid) AS definition
      FROM pg_constraint WHERE contype = 'c'`);
    return {
      columns: columns.rows,
      foreignKeys: foreignKeys.rows,
      checks: checks.rows,
    };
  }

  /** Values a CHECK constraint demands and the column type does not reveal. */
  function fixedValues(): Record<string, unknown> {
    const now = Date.now();
    const inHours = (hours: number) => new Date(now + hours * 3_600_000);
    return {
      'document_registry.entity_id': rows.get('aprs'),
      'document_registry.module': 'apr',
      'document_video_attachments.document_id': rows.get('dds'),
      'document_video_attachments.document_type': 'dds',
      'idempotency_durable_records.idempotency_key_hash': 'b'.repeat(64),
      'idempotency_durable_records.request_hash': 'c'.repeat(64),
      'idempotency_durable_records.scope_hash': 'a'.repeat(64),
      'idempotency_durable_records.status': 'processing',
      'photographic_reports.end_time': '17:00',
      'photographic_reports.start_time': '08:00',
      'pt_acessos.executante_id': personA,
      'pt_acessos.motivo': undefined,
      'pt_acessos.referencia_acesso_id': undefined,
      'pt_acessos.tipo': 'entrada',
      'pt_prorrogacoes.data_hora_fim_anterior': inHours(0),
      'pt_prorrogacoes.nova_data_hora_fim': inHours(4),
      'pts.data_hora_fim': inHours(8),
      'pts.data_hora_inicio': inHours(0),
      'signatures.document_id': rows.get('aprs'),
      'signatures.document_type': 'APR',
    };
  }

  /** Columns that would hide or end the row if they had a value. */
  const ENDS_THE_ROW =
    /^(deleted|revoked|cancel|archived|erased|anonym|superseded|closed|expired|encerr|finaliz)/;
  const STRUCTURED_TEXT = /status|tipo|type|cpf|ciphertext|hash|scope|escopo/;

  function uuidValue(column: Column, target: string | undefined): unknown {
    if (column.name === 'id') {
      return rows.get(column.table);
    }
    if (target === 'users') return personA;
    if (target === 'sites') return companyA.siteId;
    if (target === 'companies') return companyA.companyId;
    if (target) return rows.get(target);
    if (/site/.test(column.name)) return companyA.siteId;
    if (/user|_by$|por_id|respons|autor|actor/.test(column.name)) {
      return personA;
    }
    if (/entity|document|apr/.test(column.name)) return rows.get('aprs');
    return column.nullable ? undefined : randomUUID();
  }

  function textValue(column: Column, checks: Check[]): unknown {
    const literal = checks
      .filter((check) => check.table === column.table)
      .map((check) =>
        new RegExp(`\\b${column.name}\\b[^']{0,60}'([^']+)'`).exec(
          check.definition,
        ),
      )
      .find((match) => match !== null)?.[1];
    if (literal) {
      return column.has_default ? undefined : literal;
    }
    if (column.has_default) return undefined;
    if (STRUCTURED_TEXT.test(column.name) && column.nullable) return undefined;
    const text = `${marker}-${column.table}-${column.name}`;
    return column.max_length ? text.slice(0, column.max_length) : text;
  }

  function seedValue(
    column: Column,
    foreignKeys: ForeignKey[],
    checks: Check[],
    fixed: Record<string, unknown>,
  ): unknown {
    const key = `${column.table}.${column.name}`;
    if (key in fixed) return fixed[key];
    if (column.name === 'company_id') return companyA.companyId;
    const target = foreignKeys.find((fk) => {
      const position = fk.columns.indexOf(column.name);
      return (
        fk.table === column.table &&
        position >= 0 &&
        fk.targets[position] === 'id'
      );
    })?.target;
    if (ENDS_THE_ROW.test(column.name) && column.nullable) return undefined;
    if (column.type === 'uuid') return uuidValue(column, target);
    if (column.kind === 'e') {
      return column.has_default ? undefined : column.labels?.[0];
    }
    if (['text', 'varchar', 'bpchar'].includes(column.type)) {
      return target ? uuidValue(column, target) : textValue(column, checks);
    }
    if (column.has_default) return undefined;
    if (['timestamp', 'timestamptz', 'date'].includes(column.type)) {
      return new Date();
    }
    if (column.nullable) return undefined;
    const required: Record<string, unknown> = {
      bool: false,
      bytea: Buffer.from([0]),
      inet: '127.0.0.1',
      json: '[]',
      jsonb: '[]',
      time: '08:00',
    };
    if (column.type in required) return required[column.type];
    return column.type.startsWith('_') ? '{}' : 1;
  }

  /** Tables whose rows follow a site: by column, by person or by parent. */
  function tablesOfASite(columns: Column[], foreignKeys: ForeignKey[]) {
    const tables = new Set(
      columns
        .filter(({ name }) => name === 'site_id' || name === 'user_id')
        .map(({ table }) => table),
    );
    for (let size = 0; size !== tables.size;) {
      size = tables.size;
      foreignKeys
        .filter(({ target }) => tables.has(target) && !NOT_SEEDED.has(target))
        .forEach(({ table }) => tables.add(table));
    }
    return tables;
  }

  async function seedRows(onlyOfASite = false): Promise<string[]> {
    const { columns, foreignKeys, checks } = await readCatalog();
    const ofASite = tablesOfASite(columns, foreignKeys);
    const tables = [...new Set(columns.map((column) => column.table))].filter(
      (table) => !NOT_SEEDED.has(table) && (!onlyOfASite || ofASite.has(table)),
    );
    tables.forEach((table) => rows.set(table, randomUUID()));
    const fixed = fixedValues();
    const failures: string[] = [];
    for (const table of tables) {
      const own = columns.filter((column) => column.table === table);
      if (own.some((column) => column.name === 'company_id')) {
        tenantTables.add(table);
      }
      const insert = async (chosen: Column[]) => {
        const values = chosen
          .map((column) => ({
            name: column.name,
            value: seedValue(column, foreignKeys, checks, fixed),
          }))
          .filter((entry) => entry.value !== undefined);
        const names = values.map((entry) => `"${entry.name}"`).join(', ');
        const slots = values.map((_, index) => `$${index + 1}`).join(', ');
        await database.query(
          `INSERT INTO "${table}" (${names}) VALUES (${slots})`,
          values.map((entry) => entry.value),
        );
      };
      try {
        await insert(own);
      } catch {
        // Some optional columns exclude each other; the required ones remain.
        try {
          await insert(
            own.filter(
              (column) =>
                !column.nullable ||
                /^(company_id|site_id)$|user_id$/.test(column.name),
            ),
          );
        } catch (error) {
          rows.delete(table);
          failures.push(`${table}: ${(error as Error).message}`);
        }
      }
    }
    return failures;
  }

  // ---- requests -------------------------------------------------------------

  function paramValue(endpoint: DiscoveredEndpoint, name: string): string {
    const first = endpoint.path.split('/')[1] ?? '';
    if (name in LITERAL_PARAMS) return LITERAL_PARAMS[name];
    if (name === 'userId' || name === 'workerId') return personA;
    if (name === 'siteId') return companyA.siteId;
    if (name === 'companyId') return companyA.companyId;
    const prefix = Object.keys(TABLE_BY_PATH)
      .filter((path) => endpoint.path.startsWith(path))
      .sort((a, b) => b.length - a.length)[0];
    const table =
      name === 'id'
        ? prefix
          ? TABLE_BY_PATH[prefix]
          : first.replace(/-/g, '_')
        : TABLE_BY_PARAM[`${first}:${name}`];
    if (table === 'users') return personA;
    if (table === 'sites') return companyA.siteId;
    if (table === 'companies') return companyA.companyId;
    const id = table ? rows.get(table) : undefined;
    if (!id && !PARAMS_WITHOUT_ROW.has(`${first}:${name}`)) {
      unmapped.add(`${first}:${name}`);
    }
    return id ?? randomUUID();
  }

  /** The route with company A's ids, or with ids that do not exist. */
  function urlFor(endpoint: DiscoveredEndpoint, known: boolean): string {
    return endpoint.path
      .split('/')
      .map((segment) => {
        if (!segment.startsWith(':')) return segment;
        const name = segment.slice(1).replace(/\?$/, '');
        const value = paramValue(endpoint, name);
        return !known && !(name in LITERAL_PARAMS) ? randomUUID() : value;
      })
      .join('/');
  }

  async function send(
    method: HttpMethod,
    url: string,
    session: LoginSession,
    options: { body?: Body; companyId?: string } = {},
  ): Promise<Answer> {
    const verb = method.toLowerCase() as Lowercase<HttpMethod>;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const call = testApp
        .request()
        [verb](url)
        .set({
          ...testApp.authHeaders(session, {
            companyIdOverride: options.companyId,
          }),
          ...(method === 'GET' ? {} : csrf),
        })
        .timeout(REQUEST_TIMEOUT_MS);
      const response = await (method === 'GET'
        ? call
        : call.send(options.body ?? {}));
      if (response.status !== 429) {
        const body = response.body as unknown;
        return {
          status: response.status,
          text: Buffer.isBuffer(body)
            ? body.toString('latin1')
            : (response.text ?? JSON.stringify(body)),
        };
      }
      await testApp.resetRateLimitState();
    }
    return { status: 429, text: '' };
  }

  /** Top-level body fields that the validation refused. */
  function refusedFields(text: string): string[] {
    try {
      const { error } = JSON.parse(text) as {
        error?: { details?: Array<{ field: string }> };
      };
      return (error?.details ?? []).map(({ field }) => field.split(/[.[]/)[0]);
    } catch {
      return [];
    }
  }

  /** An id of company A that fits the name of a body field. */
  function referenceFor(field: string): string {
    const table = (
      [
        [/apr/, 'aprs'],
        [/checklist/, 'checklists'],
        [/contract/, 'contracts'],
        [/epi/, 'epis'],
        [/machine|maquina/, 'machines'],
        [/risk|risco/, 'risks'],
        [/tool|ferramenta/, 'tools'],
        [/activit|atividade/, 'activities'],
      ] as Array<[RegExp, string]>
    ).find(([pattern]) => pattern.test(field))?.[1];
    if (/site/.test(field)) return companyA.siteId;
    return (table && rows.get(table)) || personA;
  }

  /** A value that satisfies the rules the body class sets for the field. */
  function valueFor(type: Type<object>, field: string): unknown {
    const rules = getMetadataStorage()
      .getTargetValidationMetadatas(type, '', false, false)
      .filter((rule) => rule.propertyName === field);
    const rule = (...names: string[]) =>
      rules.find(({ name }) => names.includes(name ?? ''));
    const each = rules.some((item) => item.each);
    const list = (value: unknown) => (each ? [value] : value);
    const choices = rule('isIn', 'isEnum')?.constraints?.[0] as object;
    const length = rule('minLength', 'isLength')?.constraints?.[0] as number;
    if (rule('isUuid')) return list(referenceFor(field));
    if (choices) return list(Object.values(choices)[0]);
    if (rule('isDateString', 'isIso8601')) return '2027-01-10';
    if (rule('isArray')) return [referenceFor(field)];
    if (rule('isBoolean')) return true;
    if (rule('isInt', 'isNumber')) return 1;
    if (rule('isEmail')) return 'empresa-b@example.com';
    if (length) return 'x'.repeat(length);
    return rule('isString', 'isNotEmpty', 'isDefined') ? 'texto' : undefined;
  }

  /**
   * Builds the body from the fields that the validation refuses, pointing
   * every reference at company A, until the route looks at the record.
   */
  async function sendWithLearnedBody(
    endpoint: DiscoveredEndpoint,
    url: string,
  ): Promise<Answer> {
    const body: Body = {};
    let answer: Answer = { status: 0, text: '' };
    for (let attempt = 0; attempt < MAX_BODY_ATTEMPTS; attempt += 1) {
      answer = await send(endpoint.method, url, sessionB, { body });
      if (answer.status !== 400) break;
      let changed = false;
      for (const field of refusedFields(answer.text)) {
        const value = endpoint.bodyType && valueFor(endpoint.bodyType, field);
        if (
          value != null &&
          JSON.stringify(body[field]) !== JSON.stringify(value)
        ) {
          body[field] = value;
          changed = true;
        }
      }
      if (!changed) break;
    }
    bodies.set(routeName(endpoint), body);
    return answer;
  }

  /** Marker or ids of company A in an answer, except the ids just sent. */
  function leakedFrom(text: string, sent: string): string[] {
    const ids: Array<[string, string]> = [
      ...rows,
      ['users', personA],
      ['sites', companyA.siteId],
      ['companies', companyA.companyId],
    ];
    return [
      ...(text.includes(marker) ? ['marker'] : []),
      ...ids
        .filter(([, id]) => text.includes(id) && !sent.includes(id))
        .map(([table]) => `id of ${table}`),
    ];
  }

  /** One hash per table over the rows of company A. */
  async function fingerprint(): Promise<Map<string, string>> {
    const hash = `md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), ''))`;
    const parts = [...rows.keys(), 'users', 'sites'].map((table) =>
      tenantTables.has(table) || table === 'users' || table === 'sites'
        ? `SELECT '${table}' AS name, ${hash} AS hash FROM "${table}" t
           WHERE t.company_id = '${companyA.companyId}'`
        : `SELECT '${table}' AS name, ${hash} AS hash FROM "${table}" t
           WHERE to_jsonb(t) ->> 'id' = '${rows.get(table)}'`,
    );
    const result = await database.query<{ name: string; hash: string }>(
      parts.join(' UNION ALL '),
    );
    return new Map(result.rows.map((row) => [row.name, row.hash]));
  }

  const comparable = (text: string) =>
    text
      .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<id>')
      .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<instant>')
      .replace(/"(requestId|traceId|correlationId)":"[^"]*"/g, '');

  // ---- suite ----------------------------------------------------------------

  beforeAll(async () => {
    testApp = await TestApp.create();
    await testApp.resetDatabase();
    companyA = testApp.getTenant('tenantA');
    personA = testApp.getUser('tenantA', Role.TRABALHADOR).id;
    sessionA = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantA');
    sessionB = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantB');
    csrf = await testApp.csrfHeaders();
    endpoints = discoverEndpoints(testApp.app).filter(
      (endpoint) => !endpoint.isPublic,
    );
    database = new Client({
      connectionString: process.env.DATABASE_MIGRATION_URL,
    });
    await database.connect();
    // The seed writes one row per table in any order, without triggers.
    await database.query('SET session_replication_role = replica');
  });

  afterAll(async () => {
    await database?.end();
    await testApp?.close();
  });

  it('semeia uma linha da empresa A em cada tabela de negócio', async () => {
    // A new table with a new CHECK needs its value in fixedValues().
    expect(await seedRows()).toEqual([]);
  });

  it('a empresa A lê as próprias linhas pelas mesmas rotas', async () => {
    let withMarker = 0;
    for (const endpoint of endpoints.filter((e) => e.method === 'GET')) {
      const { text } = await send('GET', urlFor(endpoint, true), sessionA);
      withMarker += text.includes(marker) ? 1 : 0;
    }
    expect(withMarker).toBeGreaterThanOrEqual(MIN_READS_WITH_MARKER);
    // A new `:param` needs its table in TABLE_BY_PATH or TABLE_BY_PARAM.
    expect([...unmapped]).toEqual([]);
  });

  it('nenhuma rota entrega ou altera dado da empresa A para a empresa B', async () => {
    const leaks: string[] = [];
    const changes: string[] = [];
    const failures: string[] = [];
    let before = await fingerprint();
    for (const endpoint of endpoints) {
      if (SESSION_ENDING.has(routeName(endpoint))) continue;
      const url = urlFor(endpoint, true);
      const answer =
        endpoint.method === 'GET'
          ? await send('GET', url, sessionB)
          : await sendWithLearnedBody(endpoint, url);
      const sent = url + JSON.stringify(bodies.get(routeName(endpoint)) ?? {});
      const leaked = leakedFrom(answer.text, sent);
      if (leaked.length > 0) {
        leaks.push(`${routeName(endpoint)}: ${leaked.join(', ')}`);
      }
      const expectedOff =
        answer.status === 503 && SERVICE_OFF.has(routeName(endpoint));
      if (answer.status >= 500 && !expectedOff) {
        failures.push(`${routeName(endpoint)}: ${answer.status}`);
      }
      if (endpoint.method !== 'GET') {
        const after = await fingerprint();
        for (const [table, hash] of after) {
          if (before.get(table) !== hash) {
            changes.push(`${routeName(endpoint)}: ${table}`);
          }
        }
        before = after;
      }
    }
    expect({ leaks, changes, failures }).toEqual({
      leaks: [],
      changes: [],
      failures: [],
    });
  });

  it('um id da empresa A responde igual a um id que não existe', async () => {
    const different: string[] = [];
    for (const endpoint of endpoints.filter((e) => e.params.length > 0)) {
      if (SESSION_ENDING.has(routeName(endpoint))) continue;
      const body = bodies.get(routeName(endpoint));
      const [real, unknown] = [
        await send(endpoint.method, urlFor(endpoint, true), sessionB, { body }),
        await send(endpoint.method, urlFor(endpoint, false), sessionB, {
          body,
        }),
      ];
      if (
        real.status !== unknown.status ||
        comparable(real.text) !== comparable(unknown.text)
      ) {
        different.push(
          `${routeName(endpoint)}: ${real.status} x ${unknown.status}`,
        );
      }
    }
    expect(different).toEqual([]);
  });

  it('recusa o token da empresa B com o cabeçalho da empresa A', async () => {
    const accepted: string[] = [];
    for (const endpoint of endpoints.filter((e) => e.method === 'GET')) {
      const { status } = await send('GET', urlFor(endpoint, true), sessionB, {
        companyId: companyA.companyId,
      });
      if (status !== 401 && status !== 403) {
        accepted.push(`${routeName(endpoint)}: ${status}`);
      }
    }
    expect(accepted).toEqual([]);
  });

  it('o técnico da obra 1 não lê nada da obra 2 da mesma empresa', async () => {
    const technician = await testApp.loginAs(Role.TST, 'tenantA');
    const create = async (url: string, body: Body) => {
      const { text } = await send('POST', url, sessionA, { body });
      return (JSON.parse(text) as { id: string }).id;
    };
    const siteId = await create('/sites', {
      nome: `${SITE_MARKER}-sites-nome`,
      endereco: 'Rua Sintética, 2',
    });
    personA = await create('/users', {
      nome: `${SITE_MARKER}-users-nome`,
      cpf: syntheticCpf(60_270_001),
      identity_type: 'employee_signer',
      profile_id: testApp.getUser('tenantA', Role.TRABALHADOR).profileId,
      site_id: siteId,
      site_ids: [siteId],
    });
    // From here on, the sweep points at site 2.
    companyA = { ...companyA, siteId };
    marker = SITE_MARKER;
    const ofCompany = new Map(rows);
    expect(await seedRows(true)).toEqual([]);

    const leaks: string[] = [];
    let withMarker = 0;
    for (const endpoint of endpoints.filter((e) => e.method === 'GET')) {
      const url = urlFor(endpoint, true);
      const owner = await send('GET', url, sessionA);
      withMarker += owner.text.includes(marker) ? 1 : 0;
      const { text } = await send('GET', url, technician);
      const leaked = [...rows]
        .filter(([table, id]) => ofCompany.get(table) !== id)
        .filter(([, id]) => text.includes(id) && !url.includes(id))
        .map(([table]) => `id of ${table}`);
      if (text.includes(marker)) leaked.push('marker');
      if (leaked.length > 0) {
        leaks.push(`${routeName(endpoint)}: ${leaked.join(', ')}`);
      }
    }
    expect(withMarker).toBeGreaterThanOrEqual(MIN_READS_WITH_SITE_MARKER);
    expect(leaks).toEqual([]);
  });
});
