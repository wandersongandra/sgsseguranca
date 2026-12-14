import { randomUUID } from 'node:crypto';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { generateTotpCode } from '../../src/modules/auth/utils/totp.util';
import { TestApp, type LoginSession } from '../helpers/test-app';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

type ExportItem = {
  recordId: string;
  relation: string;
  title: string | null;
  reference: string | null;
  status: string | null;
  occurredAt: string | null;
  expiresAt: string | null;
};

type ExportBody = {
  profile: { id: string };
  processingSummary: Array<{ area: string; count: number }>;
  records: Array<{
    area: string;
    sensitivity: string;
    truncated: boolean;
    items: ExportItem[];
  }>;
  recordsPerAreaLimit: number;
  limitations: Array<{ area: string }>;
};

// Marker values seeded into columns that the export must never return.
const CLINICAL_RESULT = 'synthetic-clinical-result-marker';
const FILE_KEY = 'synthetic/storage/key/marker.pdf';
const MAIL_RECIPIENT = 'synthetic-recipient-marker@example.test';

describeE2E('Data portability export (real database)', () => {
  let testApp: TestApp;
  let adminSession: LoginSession;
  let adminId: string;
  let companyId: string;
  let otherCompanyId: string;
  let otherTenantUserId: string;
  let stepUpToken: string;

  beforeAll(async () => {
    testApp = await TestApp.create();
    await testApp.resetDatabase();
    adminSession = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantA');
    adminId = testApp.getUser('tenantA', Role.ADMIN_EMPRESA).id;
    companyId = testApp.getTenant('tenantA').companyId;
    otherCompanyId = testApp.getTenant('tenantB').companyId;
    otherTenantUserId = testApp.getUser('tenantB', Role.ADMIN_EMPRESA).id;

    await testApp.setupQuery(
      `INSERT INTO trainings (nome, nr_codigo, data_conclusao, data_vencimento, user_id, company_id)
       VALUES ('Trabalho em altura', 'NR-35', now(), now() + interval '1 year', $1, $2)`,
      [adminId, companyId],
    );
    await testApp.setupQuery(
      `INSERT INTO medical_exams (tipo_exame, resultado, data_realizacao, user_id, company_id)
       VALUES ('Audiometria', $3, current_date, $1, $2)`,
      [adminId, companyId, CLINICAL_RESULT],
    );
    await testApp.setupQuery(
      `INSERT INTO document_registry (company_id, module, entity_id, title, iso_year, iso_week, file_key, created_by)
       VALUES ($1, 'dds', $3, 'Documento sintético', 2026, 10, $4, $2)`,
      [companyId, adminId, randomUUID(), FILE_KEY],
    );
    await testApp.setupQuery(
      `INSERT INTO mail_logs (company_id, user_id, "to", subject, filename, status)
       VALUES ($1, $2, $3, 'Assunto sintético', 'file.pdf', 'sent')`,
      [companyId, adminId, MAIL_RECIPIENT],
    );
    // Same kind of records in another tenant: must never be listed.
    await testApp.setupQuery(
      `INSERT INTO trainings (nome, nr_codigo, data_conclusao, data_vencimento, user_id, company_id)
       VALUES ('Treinamento de outra empresa', 'NR-10', now(), now() + interval '1 year', $1, $2)`,
      [otherTenantUserId, otherCompanyId],
    );

    // Step-up for the sensitive action guarding the export.
    const enrollment = await testApp
      .request()
      .post('/auth/mfa/enroll')
      .set(testApp.authHeaders(adminSession))
      .set(await testApp.csrfHeaders());
    expect(enrollment.status).toBe(201);
    const manualEntryKey = (enrollment.body as { manualEntryKey?: unknown })
      .manualEntryKey;
    if (typeof manualEntryKey !== 'string' || manualEntryKey.length === 0) {
      throw new Error('MFA enrollment response is missing its TOTP key');
    }
    const code = generateTotpCode({ secret: manualEntryKey });
    const activation = await testApp
      .request()
      .post('/auth/mfa/activate')
      .set(testApp.authHeaders(adminSession))
      .set(await testApp.csrfHeaders())
      .send({ code });
    expect(activation.status).toBe(201);
    const stepUp = await testApp
      .request()
      .post('/auth/step-up/verify')
      .set(testApp.authHeaders(adminSession))
      .set(await testApp.csrfHeaders())
      // Each TOTP code is accepted once: the step-up uses the next 30 s step.
      .send({
        reason: 'user_data_export',
        code: generateTotpCode({
          secret: manualEntryKey,
          time: new Date(Date.now() + 30_000),
        }),
      });
    expect([200, 201]).toContain(stepUp.status);
    const token = (stepUp.body as { stepUpToken?: string }).stepUpToken;
    if (typeof token !== 'string' || token.length === 0) {
      throw new Error('Step-up response is missing its token');
    }
    stepUpToken = token;
  });

  afterAll(async () => {
    if (testApp) {
      await testApp.close();
    }
  });

  it('requires the step-up confirmation', async () => {
    const response = await testApp
      .request()
      .get('/users/me/export')
      .set(testApp.authHeaders(adminSession));

    expect(response.status).toBe(403);
  });

  describe('with step-up', () => {
    let body: ExportBody;
    let rawBody: string;

    beforeAll(async () => {
      const response = await testApp
        .request()
        .get('/users/me/export')
        .set(testApp.authHeaders(adminSession))
        .set('x-step-up-token', stepUpToken);

      expect(response.status).toBe(200);
      body = response.body as ExportBody;
      rawBody = response.text;
    });

    it('runs every statement of the inventory and of the record listing', () => {
      expect(body.profile.id).toBe(adminId);
      expect(body.processingSummary.length).toBeGreaterThan(0);
      expect(body.records.length).toBeGreaterThan(0);
      expect(body.recordsPerAreaLimit).toBeGreaterThan(0);
    });

    it('lists the subject records of each area with their relation', () => {
      const area = (name: string) =>
        body.records.find((entry) => entry.area === name);

      expect(area('trainings')?.items).toEqual([
        expect.objectContaining({
          relation: 'titular',
          title: 'Trabalho em altura',
          reference: 'NR-35',
        }),
      ]);
      expect(area('medical_exams')?.items).toEqual([
        expect.objectContaining({ relation: 'titular', title: 'Audiometria' }),
      ]);
      expect(area('document_registry')?.items).toEqual([
        expect.objectContaining({
          relation: 'autor',
          title: 'Documento sintético',
        }),
      ]);
      expect(area('mail_logs')?.items).toEqual([
        expect.objectContaining({
          relation: 'destinatario',
          title: 'Assunto sintético',
        }),
      ]);
    });

    it('marks health data as sensitive and keeps the inventory in agreement', () => {
      const exams = body.records.find(
        (entry) => entry.area === 'medical_exams',
      );
      const inventory = body.processingSummary.find(
        (entry) => entry.area === 'medical_exams',
      );

      expect(exams?.sensitivity).toBe('sensivel_saude_ocupacional');
      expect(inventory?.count).toBe(1);
      for (const entry of body.records) {
        expect(entry.truncated).toBe(false);
      }
    });

    it('never returns clinical content, storage keys, recipients or other tenants', () => {
      expect(rawBody).not.toContain(CLINICAL_RESULT);
      expect(rawBody).not.toContain(FILE_KEY);
      expect(rawBody).not.toContain(MAIL_RECIPIENT);
      expect(rawBody).not.toContain('Treinamento de outra empresa');
      expect(rawBody).not.toContain(otherTenantUserId);
    });

    it('declares the limits of the export', () => {
      const areas = body.limitations.map((entry) => entry.area);

      expect(areas).toEqual(
        expect.arrayContaining([
          'documentos_sst',
          'saude_ocupacional',
          'terceiros',
          'logs_de_seguranca',
        ]),
      );
    });
  });
});
