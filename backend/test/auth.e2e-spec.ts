import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { E2EHelper } from './helpers/e2e.helper';

// Pula toda a suite quando Postgres ou Redis não estão disponíveis
const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

const readSetCookies = (value: string | string[] | undefined): string[] => {
  if (Array.isArray(value)) {
    return value;
  }

  return typeof value === 'string' ? [value] : [];
};

const getCsrfHeaders = async (
  server: Parameters<typeof request>[0],
): Promise<Record<string, string>> => {
  const response = await request(server).get('/auth/csrf');
  const csrfBody = response.body as { csrfToken?: unknown };
  const csrfToken =
    typeof csrfBody.csrfToken === 'string' ? csrfBody.csrfToken.trim() : '';
  const csrfCookie = readSetCookies(response.headers['set-cookie'])
    .map((cookie) => cookie.split(';', 1)[0].trim())
    .find((cookie) => cookie.startsWith('csrf-token='));

  if (!csrfToken || !csrfCookie) {
    throw new Error(
      'Unable to establish the CSRF handshake for the E2E request',
    );
  }

  return { 'x-csrf-token': csrfToken, Cookie: csrfCookie };
};

describeE2E('Authentication (e2e)', () => {
  let app: INestApplication;
  const getHttpServer = (): Parameters<typeof request>[0] =>
    app.getHttpServer() as Parameters<typeof request>[0];

  beforeAll(async () => {
    app = await E2EHelper.createTestApp();
    await E2EHelper.seedDatabase(app);
  });

  afterAll(async () => {
    await E2EHelper.cleanDatabase(app);
    await app.close();
  });

  describe('/auth/login (POST)', () => {
    it('should login with valid credentials', async () => {
      return request(getHttpServer())
        .post('/auth/login')
        .set(await getCsrfHeaders(getHttpServer()))
        .send({ cpf: '12345678900', password: 'password123' })
        .expect(200)
        .expect((res) => {
          const body = res.body as { user?: unknown };
          expect(body.user).toBeDefined();
          expect(res.headers['set-cookie']).toBeDefined();
          expect(res.headers['set-cookie'][0]).toContain('access_token');
        });
    });

    it('should reject invalid credentials', async () => {
      return request(getHttpServer())
        .post('/auth/login')
        .set(await getCsrfHeaders(getHttpServer()))
        .send({ cpf: '12345678900', password: 'wrongpassword' })
        .expect(401)
        .expect((res) => {
          const body = res.body as { message?: string };
          expect(body.message).toBeDefined();
        });
    });

    it('should validate input format', async () => {
      return request(getHttpServer())
        .post('/auth/login')
        .set(await getCsrfHeaders(getHttpServer()))
        .send({ cpf: 'invalid', password: '' })
        .expect(400);
    });

    it('should apply rate limiting', async () => {
      const promises = Array.from({ length: 10 }, () =>
        request(getHttpServer())
          .post('/auth/login')
          .set(await getCsrfHeaders(getHttpServer()))
          .send({ cpf: '12345678900', password: 'wrong' }),
      );
      await Promise.all(promises);

      return request(getHttpServer())
        .post('/auth/login')
        .set(await getCsrfHeaders(getHttpServer()))
        .send({ cpf: '12345678900', password: 'wrong' })
        .expect(429);
    });
  });

  describe('/auth/refresh (POST)', () => {
    it('should refresh access token', async () => {
      const loginRes = await request(getHttpServer())
        .post('/auth/login')
        .set(await getCsrfHeaders(getHttpServer()))
        .send({ cpf: '12345678900', password: 'password123' });

      const loginCookies = readSetCookies(loginRes.headers['set-cookie'])
        .map((cookie) => cookie.split(';', 1)[0].trim())
        .filter(Boolean);
      const csrf = await getCsrfHeaders(getHttpServer());
      const refreshCsrfToken = loginCookies
        .find((cookie) => cookie.startsWith('refresh_csrf='))
        ?.slice('refresh_csrf='.length);
      if (!refreshCsrfToken) {
        throw new Error(
          'Login did not issue the refresh CSRF cookie required by the endpoint',
        );
      }
      const requestCookies = [...loginCookies, csrf.Cookie].join('; ');

      return request(getHttpServer())
        .post('/auth/refresh')
        .set({
          ...csrf,
          Cookie: requestCookies,
          'x-refresh-csrf': refreshCsrfToken,
        })
        .expect(200)
        .expect((res) => {
          expect(res.headers['set-cookie']).toBeDefined();
        });
    });
  });

  describe('/auth/change-password (POST)', () => {
    it('should change password when authenticated', async () => {
      const loginRes = await request(getHttpServer())
        .post('/auth/login')
        .set(await getCsrfHeaders(getHttpServer()))
        .send({ cpf: '12345678900', password: 'password123' });

      const loginBody = loginRes.body as {
        accessToken?: unknown;
        access_token?: unknown;
      };
      const accessTokenCandidate =
        loginBody.accessToken ?? loginBody.access_token;
      const accessToken =
        typeof accessTokenCandidate === 'string'
          ? accessTokenCandidate.trim()
          : '';
      const csrf = await getCsrfHeaders(getHttpServer());
      if (!accessToken) {
        throw new Error(
          'Login did not return an access token for the authenticated E2E request',
        );
      }

      return request(getHttpServer())
        .post('/auth/change-password')
        .set({
          ...csrf,
          Authorization: `Bearer ${accessToken}`,
        })
        .send({ currentPassword: 'password123', newPassword: 'newpassword123' })
        .expect(200);
    });

    it('should reject unauthenticated request', async () => {
      return request(getHttpServer())
        .post('/auth/change-password')
        .set(await getCsrfHeaders(getHttpServer()))
        .send({ currentPassword: 'password123', newPassword: 'newpassword123' })
        .expect(401);
    });
  });
});
