import { randomUUID } from 'node:crypto';
import { Role } from '../src/modules/auth/enums/roles.enum';
import { generateTotpCode } from '../src/modules/auth/utils/totp.util';
import { TestApp, type LoginSession } from './helpers/test-app';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

function checkDigit(digits: number[], firstWeight: number): number {
  const sum = digits.reduce(
    (total, digit, index) => total + digit * (firstWeight - index),
    0,
  );
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

/**
 * Random password that always meets the policy: runs of 3+ equal characters
 * in the UUID are collapsed (4 in a row is refused, ~0.4% of raw UUIDs).
 */
function syntheticPassword(prefix: string): string {
  const random = randomUUID()
    .replace(/-/g, '')
    .replace(/(.)\1{2,}/g, '$1$1');
  return `${prefix}-${random}!9`;
}

function createValidCpf(): string {
  const source = (Date.now().toString() + randomUUID().replace(/\D/g, ''))
    .slice(-9)
    .padEnd(9, '0');
  const base = source.split('').map(Number);
  if (new Set(base).size === 1) {
    base[0] = (base[0] + 1) % 10;
  }

  const first = checkDigit(base, 10);
  const second = checkDigit([...base, first], 11);
  return [...base, first, second].join('');
}

describeE2E('Users E2E Tests', () => {
  let testApp: TestApp;
  let adminSession: LoginSession;
  let companyId: string;
  let profileId: string;
  let createdUserId: string;
  let deletionUserId: string;
  let createdCpf: string;
  let createdName: string;

  beforeAll(async () => {
    testApp = await TestApp.create();
    await testApp.resetDatabase();
    adminSession = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantA');
    companyId = testApp.getTenant('tenantA').companyId;
    profileId = testApp.getUser('tenantA', Role.TST).profileId;
  });

  afterAll(async () => {
    if (testApp) {
      await testApp.close();
    }
  });

  it('should create user with tenant profile assignment under the runtime role', async () => {
    const createPassword = syntheticPassword('E2E-User');
    createdCpf = createValidCpf();
    createdName = 'E2E User ' + randomUUID();
    const email = 'e2e-' + randomUUID() + '@example.test';
    const response = await testApp
      .request()
      .post('/users')
      .set(testApp.authHeaders(adminSession))
      .set(await testApp.csrfHeaders())
      .send({
        nome: createdName,
        cpf: createdCpf,
        email,
        profile_id: profileId,
        password: createPassword,
        company_id: companyId,
      });

    expect(response.status).toBe(201);
    const body = response.body as { id?: unknown; nome?: unknown };
    expect(typeof body.id).toBe('string');
    expect(body.nome).toBe(createdName);
    createdUserId = String(body.id);

    const persisted = await testApp.setupQuery<
      Array<{ company_id: string; profile_id: string }>
    >('SELECT company_id, profile_id FROM users WHERE id = $1', [
      createdUserId,
    ]);
    expect(persisted).toHaveLength(1);
    expect(persisted[0].company_id).toBe(companyId);
    expect(persisted[0].profile_id).toBe(profileId);
  });

  it('should reject duplicate CPF', async () => {
    const response = await testApp
      .request()
      .post('/users')
      .set(testApp.authHeaders(adminSession))
      .set(await testApp.csrfHeaders())
      .send({
        nome: 'Duplicate E2E User',
        cpf: createdCpf,
        email: 'duplicate-' + randomUUID() + '@example.test',
        profile_id: profileId,
        password: TestApp.defaultPassword,
        company_id: companyId,
      });

    expect(response.status).toBe(409);
    expect((response.body as { statusCode?: number }).statusCode).toBe(409);
  });

  it('should validate required fields', async () => {
    const response = await testApp
      .request()
      .post('/users')
      .set(testApp.authHeaders(adminSession))
      .set(await testApp.csrfHeaders())
      .send({ nome: 'Incomplete E2E User' });

    expect(response.status).toBe(400);
  });

  it('should return list of users', async () => {
    const response = await testApp
      .request()
      .get('/users')
      .set(testApp.authHeaders(adminSession));

    expect(response.status).toBe(200);
    const data = (response.body as { data?: unknown }).data;
    expect(Array.isArray(data)).toBe(true);
    expect((data as unknown[]).length).toBeGreaterThan(0);
  });

  it('should return a single user', async () => {
    const response = await testApp
      .request()
      .get('/users/' + createdUserId)
      .set(testApp.authHeaders(adminSession));

    expect(response.status).toBe(200);
    const body = response.body as { id?: string; nome?: string };
    expect(body.id).toBe(createdUserId);
    expect(body.nome).toBe(createdName);
  });

  it('should return 404 for non-existent user', async () => {
    const response = await testApp
      .request()
      .get('/users/' + randomUUID())
      .set(testApp.authHeaders(adminSession));

    expect(response.status).toBe(404);
  });

  it('should update user', async () => {
    const updatedName = 'Updated E2E User';
    const response = await testApp
      .request()
      .patch('/users/' + createdUserId)
      .set(testApp.authHeaders(adminSession))
      .set(await testApp.csrfHeaders())
      .send({ nome: updatedName });

    expect(response.status).toBe(200);
    expect((response.body as { nome?: string }).nome).toBe(updatedName);
    createdName = updatedName;
  });

  it('should delete user', async () => {
    const deletionProfile = testApp.getUser('tenantA', Role.TRABALHADOR);
    const deletionProfileId = deletionProfile.profileId;
    const deletionCreateResponse = await testApp
      .request()
      .post('/users')
      .set(testApp.authHeaders(adminSession))
      .set(await testApp.csrfHeaders())
      .send({
        nome: 'E2E Deletion Target ' + randomUUID(),
        cpf: createValidCpf(),
        email: 'e2e-delete-' + randomUUID() + '@example.test',
        profile_id: deletionProfileId,
        password: syntheticPassword('E2E-Delete'),
        company_id: companyId,
      });
    expect(deletionCreateResponse.status).toBe(201);
    const deletionCreateBody = deletionCreateResponse.body as {
      id?: unknown;
    };
    expect(typeof deletionCreateBody.id).toBe('string');
    deletionUserId = String(deletionCreateBody.id);

    const enrollmentResponse = await testApp
      .request()
      .post('/auth/mfa/enroll')
      .set(testApp.authHeaders(adminSession))
      .set(await testApp.csrfHeaders());
    expect(enrollmentResponse.status).toBe(201);

    const enrollmentBody = enrollmentResponse.body as {
      manualEntryKey?: unknown;
    };
    const manualEntryKey = enrollmentBody.manualEntryKey;
    if (typeof manualEntryKey !== 'string' || manualEntryKey.length === 0) {
      throw new Error('MFA enrollment response is missing its TOTP key');
    }
    const totpCode = generateTotpCode({ secret: manualEntryKey });

    const activationResponse = await testApp
      .request()
      .post('/auth/mfa/activate')
      .set(testApp.authHeaders(adminSession))
      .set(await testApp.csrfHeaders())
      .send({ code: totpCode });
    expect(activationResponse.status).toBe(201);

    const stepUpResponse = await testApp
      .request()
      .post('/auth/step-up/verify')
      .set(testApp.authHeaders(adminSession))
      .set(await testApp.csrfHeaders())
      // Each TOTP code is accepted once: the step-up uses the next 30 s step.
      .send({
        reason: 'user_delete',
        code: generateTotpCode({
          secret: manualEntryKey,
          time: new Date(Date.now() + 30_000),
        }),
      });
    expect([200, 201]).toContain(stepUpResponse.status);
    const stepUpBody = stepUpResponse.body as { stepUpToken?: string };
    const stepUpToken = stepUpBody.stepUpToken;
    if (typeof stepUpToken !== 'string' || stepUpToken.length === 0) {
      throw new Error('Step-up response is missing its token');
    }

    const response = await testApp
      .request()
      .delete('/users/' + deletionUserId)
      .set(testApp.authHeaders(adminSession))
      .set('x-step-up-token', stepUpToken)
      .set(await testApp.csrfHeaders());

    expect(response.status).toBe(200);
  });

  it('should return 404 when getting deleted user', async () => {
    const response = await testApp
      .request()
      .get('/users/' + deletionUserId)
      .set(testApp.authHeaders(adminSession));

    expect(response.status).toBe(404);
  });
});
