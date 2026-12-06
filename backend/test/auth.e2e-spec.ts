import { randomUUID } from 'node:crypto';
import { Role } from '../src/modules/auth/enums/roles.enum';
import { TestApp } from './helpers/test-app';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

describeE2E('Authentication E2E', () => {
  let testApp: TestApp;
  let adminCpf: string;

  beforeAll(async () => {
    testApp = await TestApp.create();
    await testApp.resetDatabase();
    adminCpf = testApp.getUser('tenantA', Role.ADMIN_EMPRESA).cpf;
  });

  afterEach(async () => {
    if (testApp) {
      await testApp.resetRateLimitState();
    }
  });

  afterAll(async () => {
    if (testApp) {
      await testApp.close();
    }
  });

  describe('login', () => {
    it('should login with valid credentials', async () => {
      const session = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantA');

      expect(session.accessToken).toBeTruthy();
      expect(session.refreshCookie).toBeTruthy();
    });

    it('should reject invalid credentials', async () => {
      const response = await testApp
        .request()
        .post('/auth/login')
        .set(await testApp.csrfHeaders())
        .send({ cpf: adminCpf, password: 'invalid-e2e-password' });

      expect(response.status).toBe(401);
      expect((response.body as { message?: string }).message).toBeDefined();
    });

    it('should validate input format', async () => {
      const response = await testApp
        .request()
        .post('/auth/login')
        .set(await testApp.csrfHeaders())
        .send({ cpf: 'invalid-cpf', password: 'x' });

      expect(response.status).toBe(400);
    });
  });

  describe('token refresh', () => {
    it('should refresh access token', async () => {
      const session = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantA');
      const csrfHeaders = await testApp.csrfHeaders();
      const response = await testApp
        .request()
        .post('/auth/refresh')
        .set(
          'Cookie',
          [
            session.refreshCookie,
            session.refreshCsrfCookie,
            csrfHeaders.Cookie,
          ].join('; '),
        )
        .set('x-refresh-csrf', session.refreshCsrfToken)
        .set('x-csrf-token', csrfHeaders['x-csrf-token']);

      expect(response.status).toBe(201);
      const body = response.body as {
        accessToken?: unknown;
        access_token?: unknown;
      };
      const accessToken = body.accessToken ?? body.access_token;
      expect(typeof accessToken).toBe('string');
      expect(String(accessToken).length).toBeGreaterThan(20);
    });
  });

  describe('password change', () => {
    it('should change password when authenticated', async () => {
      const session = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantA');
      const response = await testApp
        .request()
        .post('/auth/change-password')
        .set(testApp.authHeaders(session))
        .set(await testApp.csrfHeaders())
        .send({
          currentPassword: TestApp.defaultPassword,
          newPassword: 'E2E-Changed-' + randomUUID() + '!9',
        });

      expect(response.status).toBe(201);
    });

    it('should reject unauthenticated request', async () => {
      const response = await testApp
        .request()
        .post('/auth/change-password')
        .set(await testApp.csrfHeaders())
        .send({
          currentPassword: TestApp.defaultPassword,
          newPassword: 'E2E-Unauthenticated-' + randomUUID() + '!9',
        });

      expect(response.status).toBe(401);
    });
  });

  describe('rate limiting', () => {
    it('should apply rate limiting', async () => {
      const csrfHeaders = await testApp.csrfHeaders();
      const attempts = Array.from({ length: 10 }, () =>
        testApp
          .request()
          .post('/auth/login')
          .set(csrfHeaders)
          .send({ cpf: adminCpf, password: 'invalid-e2e-password' }),
      );

      await Promise.all(attempts);

      const limitedResponse = await testApp
        .request()
        .post('/auth/login')
        .set(csrfHeaders)
        .send({ cpf: adminCpf, password: 'invalid-e2e-password' });

      expect(limitedResponse.status).toBe(429);
    });
  });
});
