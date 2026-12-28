/**
 * Flow kit: drives business flows through the public HTTP contract of the
 * Nest application (booted in-process by TestApp, against PostgreSQL with RLS
 * and Redis) and keeps a ledger of every step: issue, transition, validation
 * and expected denial.
 *
 * PDF rendering: lightweight mock by default; real Chromium when
 * FLOWS_PDF_RENDERER=chromium (see jest-e2e-flows.config.cjs). Storage: local
 * filesystem by default; S3 when AWS_BUCKET_NAME is set (presigned URLs are
 * then downloaded from the bucket).
 *
 * The ledger stores route templates and status codes only: no payloads, no
 * identifiers, no tokens. Synthetic data only.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import * as jwt from 'jsonwebtoken';
import { PDFParse } from 'pdf-parse';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { computeConsentBodyHash } from '../../src/modules/consents/consents.service';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { DocumentRegistryEntry } from '../../src/modules/document-registry/entities/document-registry.entity';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT_RATE_LIMIT } from '../../src/shared/redis/redis.constants';
import type { Type } from '@nestjs/common';
import { PublicValidationGrant } from '../../src/shared/entities/public-validation-grant.entity';
import {
  extractCompanyIdFromShortValidationToken,
  hashPublicValidationToken,
  isShortValidationTokenShape,
} from '../../src/shared/security/validation-token.util';
import { RedisService } from '../../src/shared/redis/redis.service';
import { TenantService } from '../../src/shared/tenant/tenant.service';
import { TestApp, type LoginSession } from '../helpers/test-app';
export { syntheticCnpj, syntheticCpf } from './synthetic-identifiers';
import { SYNTHETIC_SIGNATURE_DATA_URL } from './synthetic-signature';

// Public validation tokens need a signing secret. A synthetic one is used when
// the environment does not provide it (read at call time by the server).
process.env.VALIDATION_TOKEN_SECRET ||= randomBytes(32).toString('hex');
process.env.NEXT_PUBLIC_APP_URL ||= 'https://app.sgsseguranca.invalid';

export type StepKind =
  'issue' | 'transition' | 'validate' | 'read' | 'deny' | 'setup';

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export type LedgerEntry = {
  suite: string;
  flow: string;
  kind: StepKind;
  method: HttpMethod;
  path: string;
  status: number;
  expected: number[];
  ok: boolean;
  ms: number;
  document?: string;
};

export type Attachment = {
  field: string;
  buffer: Buffer;
  filename: string;
  contentType: string;
};

export type CallOptions = {
  expect: number | number[];
  kind?: StepKind;
  /** Document type issued or validated by this step (e.g. "PT", "DDS"). */
  document?: string;
  body?: unknown;
  query?: Record<string, string | number | boolean>;
  headers?: Record<string, string>;
  attach?: Attachment[];
  fields?: Record<string, string>;
  /** Send without the actor's credentials (public or anonymous call). */
  anonymous?: boolean;
  /** Override the tenant header (cross-tenant checks). */
  companyId?: string;
  /** Read the response body as raw bytes (spreadsheets, PDFs, archives). */
  binary?: boolean;
};

export type CallResult<T> = {
  status: number;
  body: T;
  headers: Record<string, string | string[] | undefined>;
};

const UUID_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

const JWT_SEGMENT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/**
 * Route template for the ledger and error messages: identifiers, numbers and
 * tokens are replaced, so nothing that grants access ends up in CI logs.
 */
export function routeTemplate(path: string): string {
  return path
    .split('?')[0]
    .split('/')
    .map((segment) => {
      if (JWT_SEGMENT.test(segment) || segment.length >= 40) {
        return ':token';
      }
      return segment;
    })
    .join('/')
    .replace(UUID_PATTERN, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:n');
}

function reportDir(): string | null {
  const dir = process.env.FLOWS_REPORT_DIR;
  if (!dir) {
    return null;
  }
  mkdirSync(dir, { recursive: true });
  return dir;
}

function currentFlowName(): string {
  try {
    return expect.getState().currentTestName ?? 'setup';
  } catch {
    return 'setup';
  }
}

function errorSummary(body: unknown): string {
  if (!body || typeof body !== 'object') {
    return '';
  }
  const record = body as Record<string, unknown>;
  const message = record.message ?? record.error ?? record.errors;
  const text = typeof message === 'string' ? message : JSON.stringify(message);
  return (text ?? '').slice(0, 600);
}

export class FlowLedger {
  readonly entries: LedgerEntry[] = [];

  constructor(readonly suite: string) {
    const dir = reportDir();
    if (dir) {
      // How this round ran, so the summary reports what the tests really used.
      writeFileSync(
        join(dir, 'flows-run.json'),
        `${JSON.stringify({
          renderer:
            process.env.FLOWS_PDF_RENDERER === 'chromium' ? 'chromium' : 'mock',
          storage: process.env.AWS_BUCKET_NAME ? 's3' : 'local',
        })}\n`,
      );
    }
  }

  record(entry: Omit<LedgerEntry, 'suite' | 'flow'>): void {
    const full: LedgerEntry = {
      suite: this.suite,
      flow: currentFlowName(),
      ...entry,
    };
    this.entries.push(full);
    const dir = reportDir();
    if (dir) {
      appendFileSync(
        join(dir, 'flows-ledger.jsonl'),
        `${JSON.stringify(full)}\n`,
      );
    }
  }
}

export class FlowActor {
  constructor(
    private readonly kit: FlowKit,
    readonly label: string,
    readonly session: LoginSession | null,
  ) {}

  get userId(): string {
    if (!this.session) {
      throw new Error(`${this.label} has no session`);
    }
    return this.session.userId;
  }

  get companyId(): string {
    if (!this.session) {
      throw new Error(`${this.label} has no session`);
    }
    return this.session.companyId;
  }

  get<T = Record<string, unknown>>(path: string, options: CallOptions) {
    return this.call<T>('GET', path, { kind: 'read', ...options });
  }

  post<T = Record<string, unknown>>(path: string, options: CallOptions) {
    return this.call<T>('POST', path, options);
  }

  patch<T = Record<string, unknown>>(path: string, options: CallOptions) {
    return this.call<T>('PATCH', path, options);
  }

  put<T = Record<string, unknown>>(path: string, options: CallOptions) {
    return this.call<T>('PUT', path, options);
  }

  delete<T = Record<string, unknown>>(path: string, options: CallOptions) {
    return this.call<T>('DELETE', path, options);
  }

  async call<T>(
    method: HttpMethod,
    path: string,
    options: CallOptions,
  ): Promise<CallResult<T>> {
    const expected = Array.isArray(options.expect)
      ? options.expect
      : [options.expect];
    const verb = method.toLowerCase() as Lowercase<HttpMethod>;
    const request = this.kit
      .http()
      [verb](path)
      .set(await this.headersFor(method, options));

    const started = Date.now();
    const response = await withPayload(request, options);
    const ms = Date.now() - started;
    const ok = expected.includes(response.status);

    this.kit.ledger.record({
      kind: options.kind ?? (method === 'GET' ? 'read' : 'transition'),
      method,
      path: routeTemplate(path),
      status: response.status,
      expected,
      ok,
      ms,
      ...(options.document ? { document: options.document } : {}),
    });

    if (!ok) {
      throw new Error(
        `${this.label}: ${method} ${routeTemplate(path)} -> ${response.status} ` +
          `(esperado ${expected.join('/')}) ${errorSummary(response.body)}`,
      );
    }

    return {
      status: response.status,
      body: response.body as T,
      headers: response.headers,
    };
  }

  private async headersFor(
    method: HttpMethod,
    options: CallOptions,
  ): Promise<Record<string, string>> {
    const csrf = method === 'GET' ? {} : await this.kit.csrfHeaders();
    const auth =
      this.session && !options.anonymous
        ? {
            Authorization: `Bearer ${this.session.accessToken}`,
            'x-company-id': options.companyId ?? this.session.companyId,
          }
        : {};
    const headers: Record<string, string> = {
      ...csrf,
      ...auth,
      ...(options.headers ?? {}),
    };
    // Extra cookies (e.g. the refresh pair) are added to the CSRF cookie,
    // never replace it: the CSRF middleware needs both on every mutation.
    const extraCookie = options.headers?.Cookie;
    if (extraCookie && 'Cookie' in csrf) {
      headers.Cookie = `${csrf.Cookie}; ${extraCookie}`;
    }
    return headers;
  }
}

type PendingRequest = ReturnType<ReturnType<FlowKit['http']>['get']>;

/** Query, multipart files and fields or JSON body, and binary parsing. */
function withPayload(
  request: PendingRequest,
  options: CallOptions,
): PendingRequest {
  let pending = options.query ? request.query(options.query) : request;
  if (options.attach?.length) {
    for (const [name, value] of Object.entries(options.fields ?? {})) {
      pending = pending.field(name, value);
    }
    for (const file of options.attach) {
      pending = pending.attach(file.field, file.buffer, {
        filename: file.filename,
        contentType: file.contentType,
      });
    }
  } else if (options.body !== undefined) {
    pending = pending.send(options.body as object);
  }
  if (!options.binary) {
    return pending;
  }
  return pending.buffer(true).parse((res, callback) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
  });
}

export type FlowActors = {
  superAdmin: FlowActor;
  adminGeral: FlowActor;
  admin: FlowActor;
  tst: FlowActor;
  worker: FlowActor;
  adminB: FlowActor;
  anonymous: FlowActor;
};

export class FlowKit {
  testApp!: TestApp;
  actors!: FlowActors;
  readonly ledger: FlowLedger;
  private queryErrorSpy?: jest.SpyInstance;
  private csrf?: Record<string, string>;

  constructor(readonly suite: string) {
    this.ledger = new FlowLedger(suite);
  }

  http() {
    return this.testApp.request();
  }

  async csrfHeaders(): Promise<Record<string, string>> {
    if (!this.csrf) {
      const response = await this.http().get('/auth/csrf');
      const token = String(
        (response.body as { csrfToken?: string })?.csrfToken ?? '',
      ).trim();
      if (!token) {
        throw new Error(`CSRF bootstrap failed: status=${response.status}`);
      }
      this.csrf = { 'x-csrf-token': token, Cookie: `csrf-token=${token}` };
    }
    return this.csrf;
  }

  tenant(key: 'tenantA' | 'tenantB' = 'tenantA') {
    return this.testApp.getTenant(key);
  }

  user(role: Role, key: 'tenantA' | 'tenantB' = 'tenantA') {
    return this.testApp.getUser(key, role);
  }

  /** Database statements that failed while the suite ran. */
  queryErrors(): number {
    return this.queryErrorSpy?.mock.calls.length ?? 0;
  }

  /** Error message and statement head of each failed query (no parameters). */
  queryErrorDetails(): string[] {
    return (this.queryErrorSpy?.mock.calls ?? []).map((call: unknown[]) => {
      const [error, query] = call;
      const message =
        error instanceof Error
          ? error.message
          : typeof error === 'string'
            ? error
            : 'erro sem mensagem';
      const statement = (typeof query === 'string' ? query : '')
        .replace(/\s+/g, ' ')
        .slice(0, 220);
      return `${message} :: ${statement}`;
    });
  }

  /**
   * Fails with the failed statements, so the cause shows in the CI log.
   * `allow` lists errors a step provokes on purpose (e.g. a unique index that
   * refuses a duplicate in a race test).
   */
  expectNoQueryErrors(allow: RegExp[] = []): void {
    const details = this.queryErrorDetails().filter(
      (detail) => !allow.some((pattern) => pattern.test(detail)),
    );
    if (details.length > 0) {
      throw new Error(
        `Erros de banco durante a suíte (${details.length}):\n- ${details.join('\n- ')}`,
      );
    }
  }

  login(role: Role, key: 'tenantA' | 'tenantB' = 'tenantA') {
    return this.testApp.loginAs(role, key);
  }

  async seedConsentVersion(): Promise<void> {
    const consentBody = 'Synthetic consent text used only by the flows suite.';
    const privileged = new Client({
      connectionString:
        process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_ADMIN_URL,
    });
    await privileged.connect();
    try {
      await privileged.query(
        `INSERT INTO consent_versions
           (id, type, version_label, body_md, body_hash, summary, effective_at)
         VALUES ($1, 'ai_processing', $2, $3, $4, NULL, NOW())`,
        [
          randomUUID(),
          `flows-${this.suite}`,
          consentBody,
          computeConsentBodyHash(consentBody),
        ],
      );
    } finally {
      await privileged.end();
    }
  }

  /**
   * Holds a FOR KEY SHARE lock on a document row, as the FK check of a
   * concurrent child insert does (a log, an evidence, a linked document),
   * until release(). A workflow transition must not fail because of it.
   */
  async holdKeyShareLock(
    table: string,
    id: string,
    companyId: string,
  ): Promise<{ release: () => Promise<void> }> {
    if (!/^[a-z_]+$/.test(table)) {
      throw new Error(`tabela inválida: ${table}`);
    }
    const client = new Client({
      connectionString:
        process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_ADMIN_URL,
    });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.current_company_id', $1, true)`,
        [companyId],
      );
      const locked = await client.query(
        `SELECT 1 FROM "${table}" WHERE "id" = $1 FOR KEY SHARE`,
        [id],
      );
      if (locked.rowCount !== 1) {
        throw new Error(`${table}: linha não encontrada para travar`);
      }
    } catch (error) {
      await client.end();
      throw error;
    }
    return {
      release: async () => {
        try {
          await client.query('COMMIT');
        } finally {
          await client.end();
        }
      },
    };
  }

  /**
   * Clears rate-limit, brute-force and forbidden-spike counters, so a step
   * that proves a lockout (or a run of expected denials from the single test
   * IP) does not lock the next steps out. Each protection is proved by its
   * own step before the reset.
   */
  async resetSecurityCounters(): Promise<void> {
    await this.testApp.resetRateLimitState();
    const clients = new Set<Redis>([
      this.testApp.app.get(RedisService).getClient(),
      this.testApp.app.get<Redis>(REDIS_CLIENT_RATE_LIMIT),
    ]);
    for (const client of clients) {
      for (const pattern of [
        'auth:bf:*',
        'security:forbidden_spike:*',
        'ratelimit:*',
        'user_rl:*',
      ]) {
        let cursor = '0';
        do {
          const [next, keys] = await client.scan(
            cursor,
            'MATCH',
            pattern,
            'COUNT',
            250,
          );
          cursor = next;
          if (keys.length > 0) {
            await client.del(...keys);
          }
        } while (cursor !== '0');
      }
    }
  }

  getService<T>(token: Type<T> | string | symbol): T {
    return this.testApp.app.get(token);
  }

  runInTenant<T>(
    companyId: string,
    callback: () => Promise<T>,
    userId?: string,
    siteScope?: {
      siteId?: string;
      siteIds?: string[];
      siteScope?: 'single' | 'all';
    },
  ): Promise<T> {
    return this.testApp.app
      .get(TenantService)
      .run(
        { companyId, isSuperAdmin: false, userId, ...(siteScope ?? {}) },
        callback,
      );
  }

  async setUp(): Promise<void> {
    this.testApp = await TestApp.create();
    await this.testApp.resetDatabase();
    await this.resetSecurityCounters();
    const actor = async (
      label: string,
      role: Role,
      key: 'tenantA' | 'tenantB' = 'tenantA',
    ) => new FlowActor(this, label, await this.login(role, key));
    this.actors = {
      superAdmin: await actor('super-admin', Role.SUPER_ADMIN),
      adminGeral: await actor('admin-geral', Role.ADMIN_GERAL),
      admin: await actor('admin-empresa', Role.ADMIN_EMPRESA),
      tst: await actor('tst', Role.TST),
      worker: await actor('trabalhador', Role.TRABALHADOR),
      adminB: await actor('admin-empresa-b', Role.ADMIN_EMPRESA, 'tenantB'),
      anonymous: new FlowActor(this, 'anonimo', null),
    };
    this.queryErrorSpy = jest.spyOn(
      this.testApp.dataSource.logger,
      'logQueryError',
    );
    await this.configureGalleryCompanyLogo();
  }

  private async configureGalleryCompanyLogo(): Promise<void> {
    const logoPath = process.env.FLOWS_SYNTHETIC_LOGO_PATH;
    if (!logoPath) {
      if (process.env.FLOWS_PDF_GALLERY_DIR) {
        throw new Error('a logo sintética da galeria não foi preparada');
      }
      return;
    }
    const logoDataUrl = `data:image/png;base64,${readFileSync(logoPath).toString('base64')}`;
    await this.actors.superAdmin.patch(
      `/companies/${this.tenant('tenantA').companyId}`,
      {
        expect: 200,
        body: { logo_url: logoDataUrl },
      },
    );
  }

  async tearDown(): Promise<void> {
    this.queryErrorSpy?.mockRestore();
    await this.testApp?.close();
  }
}

/**
 * Registers the suite hooks and returns the kit. Scenarios read kit.actors
 * inside their tests, after beforeAll has run.
 */
export function useFlowKit(suite: string): FlowKit {
  const kit = new FlowKit(suite);
  beforeAll(async () => {
    await kit.setUp();
  });
  afterAll(async () => {
    await kit.tearDown();
  });
  return kit;
}

export const describeFlows =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

export const today = () => new Date().toISOString().slice(0, 10);
export const isoIn = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString();
export const dateIn = (days: number) => isoIn(days).slice(0, 10);

/** Minimal valid PNG (1x1) for upload steps. */
export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export function galleryPhotoFixture(): Buffer {
  const photoPath = process.env.FLOWS_SYNTHETIC_PHOTO_PATH;
  if (!photoPath) {
    if (process.env.FLOWS_PDF_GALLERY_DIR) {
      throw new Error('a foto sintética da galeria não foi preparada');
    }
    return PNG_1X1;
  }
  return readFileSync(photoPath);
}

/** Small valid PDF for attachment steps. */
export const PDF_MINIMAL = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n' +
    'trailer<</Root 1 0 R>>\n%%EOF\n',
  'latin1',
);

/** Drawn, fictional signature used by integration flows and PDF previews. */
export const SIGNATURE_DATA_URL = SYNTHETIC_SIGNATURE_DATA_URL;

/** A small valid PDF with a unique marker, so each issued file has its own hash. */
export function uniquePdf(label: string): Buffer {
  return Buffer.concat([
    PDF_MINIMAL,
    Buffer.from(`% flows ${label} ${randomUUID()}\n`, 'latin1'),
  ]);
}

export function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

type ValidationContext = {
  documentCode?: string;
  code?: string;
  token?: string | null;
  finalPdfHash?: string | null;
};

export type PublicDocumentShape = {
  type_label?: string;
  title?: string;
  code?: string;
  company_name?: string | null;
  site_name?: string | null;
  document_date?: string | null;
  emitted_at?: string | null;
  valid_until?: string | null;
  status_label?: string | null;
  superseded_by?: string | null;
  cancelled?: boolean;
  file_hash?: string | null;
  details?: Array<{ label: string; value: string }>;
  approvals?: Array<{ title: string; name: string; at: string }>;
  module?: string;
};

type PublicValidation = {
  valid?: boolean;
  code?: string;
  document?: PublicDocumentShape | null;
  final_document?: { has_final_pdf?: boolean; file_hash?: string | null };
  validation_security?: unknown;
  approval_timeline?: unknown;
};

/**
 * Attaches a governed final PDF to a document and proves that the public
 * validation portal recognises it: the code and token from the validation
 * context must validate, the registered hash must match the uploaded bytes,
 * and a forged token must be refused.
 */
export async function attachFinalPdfAndValidate(
  kit: FlowKit,
  actor: FlowActor,
  input: {
    base: string;
    id: string;
    document: string;
    /** upload: the client sends the PDF; generate: the server renders it. */
    mode?: 'upload' | 'generate';
    uploadPath?: string;
    generatePath?: string;
    /** Route that hands out the final PDF, when it is not `<base>/<id>/pdf`. */
    accessPath?: string;
    gallery?: { filename: string; endpoint: string };
  },
): Promise<{ code: string; hash: string | null }> {
  // The public portal allows a few calls per minute; its limit is proved once
  // by the public portal suite. Here the counters start clean, so each
  // document is validated without waiting out the window.
  await kit.resetSecurityCounters();
  let hash: string | null = null;
  let emissionMs = 0;
  let printed: { code: string; token: string } | undefined;
  if (input.mode === 'generate') {
    const emissionStartedAt = Date.now();
    await actor.post(
      input.generatePath ?? `${input.base}/${input.id}/generate-final-pdf`,
      {
        expect: [200, 201],
        kind: 'issue',
        document: `${input.document} (PDF final)`,
        body: {},
      },
    );
    emissionMs = Date.now() - emissionStartedAt;
  } else {
    // The client draws the PDF before sending it, so what gets printed is the
    // code and token known at this point, not the ones read after emission.
    printed = await readValidationContext(actor, input);
    const pdf = uniquePdf(input.document);
    hash = sha256(pdf);
    await actor.post(input.uploadPath ?? `${input.base}/${input.id}/file`, {
      expect: [200, 201],
      kind: 'issue',
      document: `${input.document} (PDF final)`,
      attach: [
        {
          field: 'file',
          buffer: pdf,
          filename: `${input.document.toLowerCase()}-final.pdf`,
          contentType: 'application/pdf',
        },
      ],
    });
  }

  return validateFinalDocument(kit, actor, {
    base: input.base,
    id: input.id,
    document: input.document,
    accessPath: input.accessPath,
    uploadedHash: hash,
    printed,
    rendered: input.mode === 'generate',
    gallery: input.gallery
      ? { ...input.gallery, elapsedMs: emissionMs }
      : undefined,
  });
}

/**
 * Proves that an issued final PDF is recognised by the public portal: the code
 * and token from the validation context validate, the registered hash matches
 * the issued bytes, the downloaded bytes match the registered hash, and a
 * forged token is refused.
 */
export async function validateFinalDocument(
  kit: FlowKit,
  actor: FlowActor,
  input: {
    base: string;
    id: string;
    document: string;
    accessPath?: string;
    /** Hash of the bytes the client uploaded (null when the server rendered). */
    uploadedHash?: string | null;
    /** Code and token the client had printed on the PDF before the upload. */
    printed?: { code: string; token: string };
    /** The server rendered the PDF: check it is a real document. */
    rendered?: boolean;
    gallery?: { filename: string; endpoint: string; elapsedMs: number };
  },
): Promise<{ code: string; hash: string | null }> {
  await kit.resetSecurityCounters();
  const hash = input.uploadedHash ?? null;
  const context = await readValidationContext(actor, input);
  if (input.printed && input.printed.code !== context.code) {
    throw new Error(
      `${input.document}: the code printed on the PDF (${input.printed.code}) is not the registered one (${context.code})`,
    );
  }
  const { code, token } = input.printed ?? context;

  const validation = await validatePublicCode(kit, {
    code,
    token,
    document: input.document,
  });
  if (validation.valid !== true) {
    throw new Error(`${input.document}: public validation answered invalid`);
  }
  await assertPublicDocumentIntegrity(kit, validation, {
    code,
    token,
    document: input.document,
  });
  const registeredHash =
    validation.document?.file_hash ?? validation.final_document?.file_hash;
  const expectedHash = hash ?? context.finalPdfHash;
  expectSameHash(
    registeredHash,
    expectedHash,
    `${input.document}: registered hash differs from issued PDF`,
  );

  // The bytes a user downloads must be the bytes the portal vouches for.
  const downloaded = await downloadFinalPdf(kit, actor, {
    accessPath: input.accessPath ?? `${input.base}/${input.id}/pdf`,
    document: input.document,
    gallery: input.gallery,
  });
  if (input.rendered) {
    await expectRenderedPdf(downloaded);
    await expectPrintedValidationUrlValid(kit, downloaded, {
      document: input.document,
    });
  } else {
    await expectQrOutlivesItsToken(kit, {
      code,
      token,
      document: input.document,
    });
  }
  expectSameHash(
    sha256(downloaded),
    registeredHash ?? expectedHash,
    `${input.document}: downloaded PDF differs from registered hash`,
  );

  await expectForgedTokenRefused(kit, {
    code,
    token,
    document: input.document,
  });
  return { code, hash };
}

async function readValidationContext(
  actor: FlowActor,
  input: { base: string; id: string; document: string },
): Promise<{ code: string; token: string; finalPdfHash: string | null }> {
  const context = await actor.get<ValidationContext>(
    `${input.base}/${input.id}/validation-context`,
    { expect: 200, kind: 'read' },
  );
  const code = String(context.body.documentCode ?? context.body.code ?? '');
  const token = String(context.body.token ?? '');
  if (!code || !token) {
    throw new Error(
      `${input.document}: validation context without code or token`,
    );
  }
  return { code, token, finalPdfHash: context.body.finalPdfHash ?? null };
}

/** Both hashes known and different: the document does not match. */
function expectSameHash(
  actual: string | null | undefined,
  expected: string | null | undefined,
  message: string,
): void {
  if (actual && expected && actual !== expected) {
    throw new Error(message);
  }
}

/**
 * A forged token must not validate: the portal answers an error or a 200
 * with valid=false (it does not reveal why).
 */
async function expectForgedTokenRefused(
  kit: FlowKit,
  input: { code: string; token: string; document: string },
): Promise<void> {
  const forged = `${input.token.slice(0, -4)}AAAA`;
  const result = await publicValidationCall<PublicValidation>(kit, {
    query: { code: input.code, token: forged },
    expect: [200, 400, 401, 403, 404],
    kind: 'deny',
    document: input.document,
  });
  if (result.status === 200 && result.body.valid !== false) {
    throw new Error(`${input.document}: forged token was accepted`);
  }
}

/**
 * The daily routine deletes the stored PDF at `expires_at`, so the deadline must
 * be exactly the promised number of calendar years after the document date.
 */
export async function expectStoredForYears(
  kit: FlowKit,
  input: { module: string; entityId: string; years: number },
): Promise<DocumentRegistryEntry> {
  const entry = await kit.runInTenant(
    kit.tenant().companyId,
    () =>
      kit
        .getService(DataSource)
        .getRepository(DocumentRegistryEntry)
        .findOneByOrFail({ module: input.module, entity_id: input.entityId }),
    undefined,
    { siteScope: 'all' },
  );
  const deadline = new Date(entry.document_date ?? NaN);
  deadline.setFullYear(deadline.getFullYear() + input.years);
  if (entry.expires_at?.getTime() !== deadline.getTime()) {
    throw new Error(
      `${input.module}: stored until ${entry.expires_at?.toISOString() ?? 'no deadline'}, expected ${input.years} years from ${String(entry.document_date)}`,
    );
  }
  return entry;
}

/**
 * Ages a printed token: its own deadline and the deadline of its grant are now
 * in the past, as on a document printed long ago.
 */
export async function agePrintedToken(
  kit: FlowKit,
  token: string,
): Promise<string> {
  const deadline = new Date(Date.now() - 24 * 60 * 60 * 1000);
  if (isShortValidationTokenShape(token)) {
    const companyId = extractCompanyIdFromShortValidationToken(token);
    const tokenHash = hashPublicValidationToken(token);
    const updated = await kit.runInTenant(companyId, () =>
      kit
        .getService(DataSource)
        .getRepository(PublicValidationGrant)
        .update({ token_hash: tokenHash }, { expires_at: deadline }),
    );
    if (updated.affected !== 1) {
      throw new Error('the printed token has no grant');
    }
    return token;
  }

  const { jti, code, companyId, portal } = jwt.decode(token) as {
    jti: string;
    code: string;
    companyId: string;
    portal: string;
  };
  const updated = await kit.runInTenant(companyId, () =>
    kit
      .getService(DataSource)
      .getRepository(PublicValidationGrant)
      .update({ id: jti }, { expires_at: deadline }),
  );
  if (updated.affected !== 1) {
    throw new Error('the printed token has no grant');
  }
  return jwt.sign(
    {
      jti,
      code,
      companyId,
      portal,
      exp: Math.floor(deadline.getTime() / 1000),
    },
    process.env.VALIDATION_TOKEN_SECRET as string,
    { algorithm: 'HS256' },
  );
}

/**
 * The QR is printed once and cannot be replaced: it must answer for as long as
 * the official document is stored, well past the deadline of the token.
 */
async function expectQrOutlivesItsToken(
  kit: FlowKit,
  input: { path?: string; code: string; token: string; document: string },
): Promise<void> {
  const token = await agePrintedToken(kit, input.token);
  await kit.resetSecurityCounters();
  const response = await publicValidationCall<PublicValidation>(kit, {
    path: input.path,
    query: { code: input.code, token },
    expect: [200],
    kind: 'validate',
    document: `${input.document} (QR antigo)`,
  });
  if (response.body.valid !== true) {
    throw new Error(
      `${input.document}: the printed QR stopped working while the document is still stored`,
    );
  }
}

export async function validatePublicCode(
  kit: FlowKit,
  input: { code: string; token: string; document: string },
): Promise<PublicValidation> {
  const response = await publicValidationCall<PublicValidation>(kit, {
    query: { code: input.code, token: input.token },
    expect: [200],
    kind: 'validate',
    document: input.document,
  });
  return response.body;
}

/**
 * The public portal is throttled (a few calls per minute per client). A 429
 * is waited out with the server's Retry-After and the call is repeated, so the
 * ledger records the real answer of the portal.
 */
export async function publicValidationCall<T = Record<string, unknown>>(
  kit: FlowKit,
  input: {
    query: Record<string, string>;
    expect: number[];
    kind: StepKind;
    document: string;
    path?: string;
  },
): Promise<CallResult<T>> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await kit.actors.anonymous.get<T>(
      input.path ?? '/public/documents/validate',
      {
        expect: [...input.expect, 429],
        kind: input.kind,
        document: input.document,
        query: input.query,
      },
    );
    if (response.status !== 429) {
      return response;
    }
    const retryAfter = Number(response.headers['retry-after']);
    const waitMs =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter, 65) * 1000
        : 20_000;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  throw new Error(`${input.document}: public portal kept rate limiting`);
}

type PdfAccess = {
  availability?: string;
  url?: string | null;
  hasFinalPdf?: boolean;
};

/**
 * Reads the governed PDF through its access endpoint and downloads it: from
 * the API (local storage, single-use link) or from object storage (presigned
 * URL in the real stack). Returns the bytes and checks the PDF header.
 */
export async function downloadFinalPdf(
  kit: FlowKit,
  actor: FlowActor,
  input: {
    accessPath: string;
    document: string;
    gallery?: { filename: string; endpoint: string; elapsedMs: number };
  },
): Promise<Buffer> {
  const access = await actor.get<PdfAccess>(input.accessPath, {
    expect: 200,
    kind: 'read',
  });
  const url = access.body.url ?? '';
  if (access.body.availability !== 'ready' || !url) {
    throw new Error(
      `${input.document}: final PDF not downloadable (availability=${String(access.body.availability)})`,
    );
  }

  const isObjectStorage =
    /^https?:\/\//.test(url) && Boolean(process.env.AWS_BUCKET_NAME);
  let buffer: Buffer;
  if (isObjectStorage) {
    const started = Date.now();
    const response = await fetch(url);
    buffer = Buffer.from(await response.arrayBuffer());
    kit.ledger.record({
      kind: 'validate',
      method: 'GET',
      path: '(armazenamento de objetos: URL assinada)',
      status: response.status,
      expected: [200],
      ok: response.status === 200,
      ms: Date.now() - started,
      document: `${input.document} (download)`,
    });
    if (response.status !== 200) {
      throw new Error(
        `${input.document}: object storage answered ${response.status}`,
      );
    }
  } else {
    const path = /^https?:\/\//.test(url)
      ? (() => {
          const parsed = new URL(url);
          return `${parsed.pathname}${parsed.search}`;
        })()
      : url;
    const response = await actor.get<Buffer>(path, {
      expect: 200,
      kind: 'validate',
      document: `${input.document} (download)`,
    });
    buffer = Buffer.isBuffer(response.body)
      ? response.body
      : Buffer.from(String(response.body ?? ''), 'latin1');
  }

  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new Error(`${input.document}: downloaded file is not a PDF`);
  }
  if (input.gallery) {
    capturePdfGalleryArtifact(buffer, {
      document: input.document,
      endpoint: input.gallery.endpoint,
      filename: input.gallery.filename,
      elapsedMs: input.gallery.elapsedMs,
    });
  }
  return buffer;
}

export function capturePdfGalleryArtifact(
  buffer: Buffer,
  input: {
    document: string;
    endpoint: string;
    filename: string;
    elapsedMs: number;
  },
): void {
  const dir = process.env.FLOWS_PDF_GALLERY_DIR;
  if (!dir) {
    return;
  }
  if (
    basename(input.filename) !== input.filename ||
    !/^[a-z0-9][a-z0-9-]*\.pdf$/.test(input.filename) ||
    buffer.subarray(0, 5).toString('latin1') !== '%PDF-'
  ) {
    throw new Error('artefato PDF inválido para a galeria');
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, input.filename), buffer);
  appendFileSync(
    join(dir, 'gallery-records.jsonl'),
    `${JSON.stringify({ ...input, contentType: 'application/pdf', status: 'OK' })}\n`,
  );
}

export function captureGallerySupplement(
  buffer: Buffer,
  input: {
    document: string;
    endpoint: string;
    filename: string;
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    elapsedMs: number;
  },
): void {
  const dir = process.env.FLOWS_PDF_GALLERY_DIR;
  if (!dir) {
    return;
  }
  if (
    basename(input.filename) !== input.filename ||
    !/^[a-z0-9][a-z0-9-]*\.docx$/.test(input.filename) ||
    buffer.subarray(0, 2).toString('ascii') !== 'PK'
  ) {
    throw new Error('arquivo Word inválido para a galeria');
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, input.filename), buffer);
  appendFileSync(
    join(dir, 'gallery-records.jsonl'),
    `${JSON.stringify({ ...input, status: 'OK' })}\n`,
  );
}

/**
 * A PDF rendered by the server. With real Chromium, require extractable text
 * so the flow proves a usable document rather than only a PDF-shaped response.
 */
export async function expectRenderedPdf(pdf: Buffer): Promise<void> {
  if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new Error('rendered file is not a PDF');
  }
  if (process.env.FLOWS_PDF_RENDERER === 'chromium' && pdf.length < 2_048) {
    throw new Error(
      `rendered PDF is too small for a real document (${pdf.length} bytes)`,
    );
  }
  if (process.env.FLOWS_PDF_RENDERER !== 'chromium') return;

  const parser = new PDFParse({ data: pdf });
  try {
    const result = await parser.getText();
    if (!result.text.replace(/\s+/g, ' ').trim()) {
      throw new Error('rendered PDF has no extractable text');
    }
  } finally {
    await parser.destroy();
  }
}

function assertPublicDocumentShape(
  validation: PublicValidation,
  documentLabel: string,
): NonNullable<PublicValidation['document']> {
  const doc = validation.document;
  if (!doc) {
    throw new Error(
      `${documentLabel}: /public/documents/validate não retornou o objeto document`,
    );
  }
  if (!doc.type_label?.trim() || !doc.title?.trim() || !doc.code?.trim()) {
    throw new Error(
      `${documentLabel}: document sem type_label, title ou code (${JSON.stringify(doc)})`,
    );
  }
  if (!doc.company_name?.trim() || !doc.document_date?.trim()) {
    throw new Error(
      `${documentLabel}: document sem company_name ou document_date (${JSON.stringify(doc)})`,
    );
  }
  for (const forbidden of [
    'id',
    'module',
    'original_name',
    'updated_at',
  ] as const) {
    if (forbidden in doc) {
      throw new Error(
        `${documentLabel}: campo interno "${forbidden}" exposto no payload público`,
      );
    }
  }
  if (
    'validation_security' in validation ||
    'approval_timeline' in validation ||
    'final_document' in validation
  ) {
    throw new Error(
      `${documentLabel}: metadados internos/telemetria expostos em /public/documents/validate`,
    );
  }
  return doc;
}

function resolveValidationCompanyId(kit: FlowKit, token: string): string {
  const fallback = kit.tenant().companyId;
  if (isShortValidationTokenShape(token)) {
    return extractCompanyIdFromShortValidationToken(token) ?? fallback;
  }
  const decoded = jwt.decode(token) as { companyId?: string } | null;
  return decoded?.companyId ?? fallback;
}

async function assertPublicDocumentIntegrity(
  kit: FlowKit,
  validation: PublicValidation,
  input: { code: string; token: string; document: string },
): Promise<void> {
  const doc = assertPublicDocumentShape(validation, input.document);
  const companyId = resolveValidationCompanyId(kit, input.token);
  const normalizedCode = input.code.trim().toUpperCase();

  const [entry, company] = await kit.runInTenant(
    companyId,
    async () => {
      const ds = kit.getService(DataSource);
      const foundEntry = await ds
        .getRepository(DocumentRegistryEntry)
        .createQueryBuilder('entry')
        .where('UPPER(entry.document_code) = :code', { code: normalizedCode })
        .andWhere('entry.company_id = :companyId', { companyId })
        .getOne();
      const foundCompany = await ds
        .getRepository(Company)
        .findOne({ where: { id: companyId } });
      return [foundEntry, foundCompany] as const;
    },
    undefined,
    { siteScope: 'all' },
  );

  if (company?.razao_social && doc.company_name !== company.razao_social) {
    throw new Error(
      `${input.document}: company_name divergente ("${doc.company_name}" vs "${company.razao_social}")`,
    );
  }
  if (entry) {
    const titleMatches =
      doc.title === entry.title ||
      entry.title.includes(doc.title) ||
      doc.title.includes(entry.title);
    if (!titleMatches) {
      throw new Error(
        `${input.document}: title divergente ("${doc.title}" vs "${entry.title}")`,
      );
    }
    if (Number.isNaN(Date.parse(doc.document_date))) {
      throw new Error(
        `${input.document}: document_date inválido ("${doc.document_date}")`,
      );
    }
  }
}

function resolvePublicEndpointForCode(_code: string): string {
  return '/public/documents/validate';
}

function extractUrlContinuationFragment(
  line: string,
  hasQueryStarted: boolean,
): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  // In 2-column PDFs (e.g. signatures on the left, verification block on the right),
  // PDFParse may emit both columns on the same line separated by 2+ spaces or a tab.
  const columns = trimmed.split(/(?:\t|\s{2,})/);
  const fragment = (columns[columns.length - 1] ?? '').trim();
  if (!fragment || fragment.includes('://')) return null;
  if (/^\d+\/\d+$/.test(fragment)) return null;
  if (/^[0-9a-f]{32,64}$/i.test(fragment)) return null;
  if (
    /^(?:Validar\b(?!\/)|C[oó]digo\b|Emitido\b|Este\b|Tenant\b|P[aá]gina\b|SGS$|Hash\b|Documento\b|Verifica[cç][aã]o\b|Status:)/i.test(
      fragment,
    )
  ) {
    return null;
  }
  const allowedPattern = hasQueryStarted
    ? /^[A-Za-z0-9._~?&=%-]+$/
    : /^[A-Za-z0-9._~:/?&=%-]+$/;
  return allowedPattern.test(fragment) ? fragment : null;
}

function parsePrintedValidationCandidate(
  candidate: string,
): { path: string; code: string; token: string } | null {
  const parseable = /^https?:\/\//i.test(candidate)
    ? candidate
    : `https://app.sgsseguranca.invalid${candidate}`;
  let parsed: URL;
  try {
    parsed = new URL(parseable);
  } catch {
    // Ignore malformed candidate and keep scanning
    return null;
  }
  const token = parsed.searchParams.get('token')?.trim() ?? '';
  const queryCode = parsed.searchParams.get('code')?.trim() ?? '';
  // A printed URL only counts when it carries the token: the public
  // validation endpoint rejects a code without one.
  const isComplete = (code: string) => Boolean(code) && Boolean(token);

  if (parsed.pathname === '/public/aprs/verify') {
    return isComplete(queryCode)
      ? { path: '/public/aprs/verify', code: queryCode, token }
      : null;
  }
  const validarMatch = /^\/validar\/([^/]+)/i.exec(parsed.pathname);
  if (validarMatch) {
    const code = decodeURIComponent(validarMatch[1]).trim();
    return isComplete(code)
      ? { path: resolvePublicEndpointForCode(code), code, token }
      : null;
  }
  if (parsed.pathname === '/verify' && isComplete(queryCode)) {
    return {
      path: resolvePublicEndpointForCode(queryCode),
      code: queryCode,
      token,
    };
  }
  return null;
}

function rejoinWrappedUrl(
  lines: string[],
  startIndex: number,
  start: string,
): string {
  let candidate = start;
  let continuation = '';
  // Rejoin wrapped URL continuation lines (up to 20 lines for narrow columns)
  for (
    let j = startIndex + 1;
    j < Math.min(lines.length, startIndex + 20);
    j += 1
  ) {
    const fragment = extractUrlContinuationFragment(
      lines[j],
      candidate.includes('?'),
    );
    if (!fragment) break;
    candidate += fragment;
    continuation += fragment;
  }
  // Only the continuation: the caller already has the start of the URL.
  return continuation;
}

export function extractPrintedValidationTarget(
  rawText: string,
): { path: string; code: string; token: string } | null {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/&amp;/g, '&');
  const lines = normalized.split('\n');

  for (let i = 0; i < lines.length; i += 1) {
    const startMatch =
      /(?:https?:\/\/[^\s"'<>]*|\/(?:validar\/|public\/aprs\/verify|verify)[^\s"'<>]*)/i.exec(
        lines[i],
      );
    if (!startMatch) continue;
    const candidate = (
      startMatch[0] + rejoinWrappedUrl(lines, i, startMatch[0])
    ).replace(/[.,;)]+$/, '');
    const target = parsePrintedValidationCandidate(candidate);
    if (target) return target;
  }
  return null;
}

/**
 * Extracts the validation URL printed inside an emitted PDF, routes it the
 * exact way /validar does, calls the public validation endpoint, and asserts
 * valid === true.
 */
export async function expectPrintedValidationUrlValid(
  kit: FlowKit,
  pdf: Buffer,
  input: { document: string },
): Promise<{ path: string; code: string }> {
  const parser = new PDFParse({ data: pdf });
  let text: string;
  try {
    const result = await parser.getText();
    text = result.text || '';
  } finally {
    await parser.destroy();
  }

  let target = extractPrintedValidationTarget(text);
  if (!target && process.env.FLOWS_PDF_RENDERER !== 'chromium') {
    target = extractPrintedValidationTarget(lastRenderedPdfHtml());
  }
  if (!target) {
    throw new Error(
      `${input.document}: no printed validation URL with code+token found in emitted PDF`,
    );
  }
  const token = target.token;
  if (!token) {
    throw new Error(
      `${input.document}: printed validation URL has no token (${target.path} code=${target.code})`,
    );
  }

  await kit.resetSecurityCounters();
  const response = await publicValidationCall<PublicValidation>(kit, {
    path: target.path,
    query: { code: target.code, token },
    expect: [200],
    kind: 'validate',
    document: `${input.document} (URL impressa)`,
  });
  if (response.body.valid !== true) {
    throw new Error(
      `${input.document}: printed validation URL (${target.path} code=${target.code}) answered valid=${String(response.body.valid)}`,
    );
  }
  if (target.path === '/public/documents/validate') {
    await assertPublicDocumentIntegrity(kit, response.body, {
      code: target.code,
      token,
      document: input.document,
    });
  }
  await expectQrOutlivesItsToken(kit, {
    path: target.path,
    code: target.code,
    token,
    document: input.document,
  });
  return { path: target.path, code: target.code };
}

/**
 * Asserts that every distinct word of expectedText survives in the extracted
 * PDF text (with whitespace-stripped fallback for wrapped tokens).
 */
export async function expectAllWordsInPdf(
  pdf: Buffer,
  expectedText: string,
  label: string,
): Promise<number | null> {
  if (process.env.FLOWS_PDF_RENDERER !== 'chromium') return null;
  const parser = new PDFParse({ data: pdf });
  let rawText: string;
  try {
    const result = await parser.getText();
    rawText = result.text || '';
  } finally {
    await parser.destroy();
  }
  const normalize = (value: string) =>
    value
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const normalizedPdf = normalize(rawText);
  const compactPdf = normalizedPdf.replace(/\s+/g, '');
  const words = new Set(
    normalize(expectedText).match(/[a-z0-9]+(?:[_-][a-z0-9]+)*/g) || [],
  );
  const missing: string[] = [];
  for (const word of words) {
    if (!normalizedPdf.includes(word) && !compactPdf.includes(word)) {
      missing.push(word);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `${label}: ${missing.length} words missing from extracted PDF text (sample: ${missing.slice(0, 10).join(', ')})`,
    );
  }
  return words.size;
}

/**
 * Records the outcome of a long-text completeness check next to the gallery
 * PDFs, so the gallery artifact and the comparison summary can show that every
 * word of the long fields survived in the emitted PDF.
 */
export function recordLongTextCompleteness(input: {
  filename: string;
  checkedWords: number | null;
}): void {
  const dir = process.env.FLOWS_PDF_GALLERY_DIR;
  if (!dir || input.checkedWords === null) return;
  mkdirSync(dir, { recursive: true });
  appendFileSync(
    join(dir, 'long-text-completeness.jsonl'),
    `${JSON.stringify({
      filename: input.filename,
      checkedWords: input.checkedWords,
      missingWords: 0,
      status: 'PASS',
    })}\n`,
  );
}

/** HTML the PDF renderer received last (mock or real Chromium). */
export function lastRenderedPdfHtml(): string {
  return String(
    (globalThis as { __SGS_E2E_LAST_PDF_HTML__?: string })
      .__SGS_E2E_LAST_PDF_HTML__ ?? '',
  );
}

/**
 * Finds the public verification link printed in the last rendered document,
 * from the HTML handed to the PDF renderer (mock or real Chromium).
 */
export function printedVerificationLink(
  pathPrefix: string,
): { code: string; token: string } | null {
  const html = lastRenderedPdfHtml().replace(/&amp;/g, '&');
  const escaped = pathPrefix.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const match = new RegExp(`${escaped}([^"'<>\\s?]+)?\\?([^"'<>\\s]+)`).exec(
    html,
  );
  if (!match) {
    return null;
  }
  const params = new URLSearchParams(match[2]);
  const rawCode = match[1]
    ? decodeURIComponent(match[1].replace(/\/+$/, ''))
    : (params.get('code') ?? '');
  const code = rawCode.trim();
  const token = (params.get('token') ?? '').trim();
  return code && token ? { code, token } : null;
}

export type RawLogin = {
  status: number;
  accessToken: string;
  refreshToken: string;
  refreshCsrf: string;
  mfaRequired: boolean;
  body: Record<string, unknown>;
};

function cookieValue(setCookie: string[] | undefined, name: string): string {
  const cookie = (setCookie ?? [])
    .map((value) => value.split(';')[0])
    .filter((value) => value.startsWith(`${name}=`) && value !== `${name}=`)
    .at(-1);
  return cookie ? cookie.slice(name.length + 1) : '';
}

/**
 * Logs in through the API and keeps the refresh cookies, for the session
 * scenarios (rotation, reuse, logout). Records the attempt in the ledger.
 */
export async function rawLogin(
  kit: FlowKit,
  input: { cpf: string; password: string; expect: number[]; kind?: StepKind },
): Promise<RawLogin> {
  const started = Date.now();
  const response = await kit
    .http()
    .post('/auth/login')
    .set(await kit.csrfHeaders())
    .send({ cpf: input.cpf, password: input.password });
  const ok = input.expect.includes(response.status);
  kit.ledger.record({
    kind: input.kind ?? 'transition',
    method: 'POST',
    path: '/auth/login',
    status: response.status,
    expected: input.expect,
    ok,
    ms: Date.now() - started,
  });
  if (!ok) {
    throw new Error(
      `login: POST /auth/login -> ${response.status} (esperado ${input.expect.join('/')}) ${errorSummary(response.body)}`,
    );
  }
  const setCookie = response.headers['set-cookie'] as unknown as
    string[] | undefined;
  const body = (response.body ?? {}) as Record<string, unknown>;
  return {
    status: response.status,
    accessToken: typeof body.accessToken === 'string' ? body.accessToken : '',
    refreshToken: cookieValue(setCookie, 'refresh_token'),
    refreshCsrf: cookieValue(setCookie, 'refresh_csrf'),
    mfaRequired: body.mfaRequired === true,
    body,
  };
}

/** Builds an actor from a raw access token (users created during a flow). */
export function actorFromToken(
  kit: FlowKit,
  label: string,
  input: { accessToken: string; userId: string; companyId: string; role: Role },
): FlowActor {
  return new FlowActor(kit, label, {
    accessToken: input.accessToken,
    refreshCookie: '',
    refreshCsrfCookie: '',
    refreshCsrfToken: '',
    userId: input.userId,
    role: input.role,
    companyId: input.companyId,
  });
}

/**
 * Integer setting from the environment (workflow inputs). A malformed or out
 * of range value fails the suite instead of silently running fewer steps.
 */
export function envInteger(
  name: string,
  fallback: number,
  range: { min: number; max: number },
): number {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < range.min || value > range.max) {
    throw new Error(
      `${name} deve ser um inteiro entre ${range.min} e ${range.max}`,
    );
  }
  return value;
}

/**
 * Runs `task` for indexes 0..count-1, `size` at a time (concurrency).
 * `afterBatch` runs between batches (e.g. to restart rate-limit windows).
 */
export async function inBatches<T>(
  count: number,
  size: number,
  task: (index: number) => Promise<T>,
  afterBatch?: () => Promise<void>,
): Promise<T[]> {
  const results: T[] = [];
  for (let start = 0; start < count; start += size) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(size, count - start) }, (_, offset) =>
        task(start + offset),
      ),
    );
    results.push(...batch);
    if (afterBatch) {
      await afterBatch();
    }
  }
  return results;
}
