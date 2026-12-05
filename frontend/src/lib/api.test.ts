import api, { buildRefreshRequestHeaders, type TenantAwareAxiosRequestConfig } from './api';
import { sessionStore } from './sessionStore';
import { tokenStore } from './tokenStore';
import { selectedTenantStore } from './selectedTenantStore';
import { AxiosError } from 'axios';
import { OfflineCapabilityError } from './offline-capabilities';

describe('api client', () => {
  const originalStorageOrigins = process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES;

  beforeAll(() => {
    process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES =
      'https://bucket.s3.us-east-005.backblazeb2.com';
  });

  beforeEach(() => {
    tokenStore.clear();
    sessionStore.clear();
    selectedTenantStore.clear();
    window.history.replaceState({}, '', '/');
    Object.defineProperty(global.navigator, 'onLine', {
      value: true,
      configurable: true,
    });
  });

  afterAll(() => {
    process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES = originalStorageOrigins;
  });

  describe('destino da requisição', () => {
    const loginSession = () => {
      tokenStore.set('access-token');
      selectedTenantStore.set({
        companyId: '11111111-1111-4111-8111-111111111111',
        companyName: 'Empresa',
      });
    };

    it.each([
      ['URL absoluta de fora', { url: 'https://externo.example/coletar' }],
      ['URL sem protocolo', { url: '//externo.example/coletar' }],
      ['baseURL trocada', { url: '/users', baseURL: 'https://externo.example' }],
    ])('recusa %s antes de enviar qualquer coisa', async (_label, request) => {
      loginSession();
      const adapter = jest.fn();

      await expect(api.request({ ...request, adapter })).rejects.toMatchObject({
        code: 'ERR_UNTRUSTED_API_TARGET',
      });
      expect(adapter).not.toHaveBeenCalled();
    });

    it('exige o cliente isolado para destinos de armazenamento', async () => {
      loginSession();
      const adapter = jest.fn(async (config) => ({
        data: 'conteudo',
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }));

      await expect(
        api.get('https://bucket.s3.us-east-005.backblazeb2.com/a.pdf', {
          adapter,
          headers: { Authorization: 'Bearer antigo', 'x-company-id': 'x' },
        }),
      ).rejects.toMatchObject({ code: 'ERR_STORAGE_REQUIRES_ISOLATED_CLIENT' });
      expect(adapter).not.toHaveBeenCalled();
    });

    it('recusa sufixo de provedor que não esteja configurado exatamente', async () => {
      loginSession();
      await expect(api.get('https://forged.r2.cloudflarestorage.com/a.pdf')).rejects.toMatchObject({
        code: 'ERR_UNTRUSTED_API_TARGET',
      });
    });

    it('mantém headers de sessão para a própria API', async () => {
      loginSession();
      sessionStore.set({
        userId: 'user-1',
        companyId: 'company-1',
        user: { id: 'user-1', companyId: 'company-1', isAdminGeral: false },
      });
      const response = await api.get('/users', {
        adapter: async (config) => ({
          data: {
            authorization: config.headers.Authorization,
            companyId: config.headers['x-company-id'],
          },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }),
      });
      expect(response.data).toEqual({
        authorization: 'Bearer access-token',
        companyId: 'company-1',
      });
    });
  });

  describe('barreira central de mutações offline', () => {
    const setOfflineRoute = (pathname: string) => {
      window.history.replaceState({}, '', pathname);
      Object.defineProperty(global.navigator, 'onLine', {
        value: false,
        configurable: true,
      });
    };

    it.each([
      ['/dashboard/relatorios/rdos', 'patch', 'online-required'],
      ['/dashboard/medical-exams', 'delete', 'online-required'],
      ['/dashboard/arrs', 'post', 'read-only'],
      ['/dashboard/unknown', 'put', 'unsupported'],
    ])(
      'bloqueia %s %s antes do adapter quando a capacidade é %s',
      async (pathname, method, capability) => {
        setOfflineRoute(pathname);
        const adapter = jest.fn();

        await expect(api.request({ url: '/resource', method, adapter })).rejects.toMatchObject({
          name: 'OfflineCapabilityError',
          code: 'ERR_OFFLINE_CAPABILITY',
          pathname,
          method: method.toUpperCase(),
          capability,
        });
        expect(adapter).not.toHaveBeenCalled();
      },
    );

    it.each(['/dashboard/aprs', '/dashboard/pts', '/dashboard/checklists'])(
      'não aplica a barreira offline a mutações read-write em %s',
      async (pathname) => {
        setOfflineRoute(pathname);

        await expect(api.post('/resource', {})).rejects.not.toBeInstanceOf(OfflineCapabilityError);
      },
    );

    it('bloqueia mutação offline em /dashboard/nonconformities (online-required)', async () => {
      setOfflineRoute('/dashboard/nonconformities');

      await expect(api.post('/resource', {})).rejects.toBeInstanceOf(OfflineCapabilityError);
    });

    it.each(['get', 'head', 'options'])(
      'não aplica a barreira offline ao método de leitura %s',
      async (method) => {
        setOfflineRoute('/dashboard/medical-exams');

        await expect(api.request({ url: '/medical-exams', method })).rejects.not.toBeInstanceOf(
          OfflineCapabilityError,
        );
      },
    );

    it('não bloqueia mutação online em módulo online-required', async () => {
      window.history.replaceState({}, '', '/dashboard/medical-exams');

      await expect(api.delete('/medical-exams/exam-1')).rejects.not.toBeInstanceOf(
        OfflineCapabilityError,
      );
    });
  });

  it('bloqueia rota protegida sem access token em memória', async () => {
    await expect(
      api.get('/users', {
        adapter: async (config) => ({
          data: {},
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }),
      }),
    ).rejects.toMatchObject({
      code: 'ERR_AUTH_REQUIRED',
      response: { status: 401 },
    });
  });

  it('não repete upload marcado quando a API responde 401', async () => {
    tokenStore.set('access-token');
    sessionStore.set({
      userId: 'user-1',
      companyId: 'company-1',
      user: {
        id: 'user-1',
        companyId: 'company-1',
        isAdminGeral: false,
      },
    });
    let calls = 0;

    await expect(
      api.post(
        'https://api.sgsseguranca.com.br/dds/dds-1/videos',
        new FormData(),
        {
          skipAutomaticRetry: true,
          adapter: async (config) => {
            calls += 1;
            throw new AxiosError(
              'Unauthorized',
              'ERR_BAD_REQUEST',
              config,
              {},
              {
                data: {},
                status: 401,
                statusText: 'Unauthorized',
                headers: {},
                config,
              },
            );
          },
        } as TenantAwareAxiosRequestConfig,
      ),
    ).rejects.toMatchObject({ response: { status: 401 } });

    expect(calls).toBe(1);
  });

  it('não trata endpoint protegido com falso prefixo como público', async () => {
    await expect(
      api.get('/auth/login-evil', {
        adapter: async (config) => ({
          data: {},
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }),
      }),
    ).rejects.toMatchObject({
      code: 'ERR_AUTH_REQUIRED',
      response: { status: 401 },
    });
  });

  it('anexa Bearer token, x-company-id e limita paginação no request global', async () => {
    tokenStore.set('access-token');
    sessionStore.set({
      userId: 'user-1',
      companyId: 'company-1',
      user: {
        id: 'user-1',
        companyId: 'company-1',
        isAdminGeral: false,
      },
    });

    const response = await api.get('/users', {
      params: { page: 1, limit: 200 },
      adapter: async (config) => ({
        data: {
          authorization: config.headers.Authorization,
          companyId: config.headers['x-company-id'],
          limit: (config.params as { limit?: number }).limit,
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }),
    });

    expect(response.data).toEqual({
      authorization: 'Bearer access-token',
      companyId: 'company-1',
      limit: 100,
    });
  });

  it('ignora tentativa de trocar empresa via x-company-id para usuario comum', async () => {
    tokenStore.set('access-token');
    sessionStore.set({
      userId: 'user-1',
      companyId: 'company-1',
      user: {
        id: 'user-1',
        companyId: 'company-1',
        isAdminGeral: false,
      },
    });

    const response = await api.get('/users', {
      headers: { 'x-company-id': 'company-999' },
      adapter: async (config) => ({
        data: {
          authorization: config.headers.Authorization,
          companyId: config.headers['x-company-id'],
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }),
    });

    expect(response.data).toEqual({
      authorization: 'Bearer access-token',
      companyId: 'company-1',
    });
  });

  it('não usa a empresa da sessão como tenant implícito para admin geral sem seleção explícita', async () => {
    tokenStore.set('access-token');
    sessionStore.set({
      userId: 'admin-1',
      companyId: 'company-admin',
      user: {
        id: 'admin-1',
        companyId: 'company-admin',
        isAdminGeral: true,
      },
    });

    const response = await api.get('/companies', {
      adapter: async (config) => ({
        data: {
          authorization: config.headers.Authorization,
          companyId: config.headers['x-company-id'],
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }),
    });

    expect(response.data).toEqual({
      authorization: 'Bearer access-token',
      companyId: undefined,
    });
  });

  it('usa somente a empresa selecionada como tenant explícito para admin geral', async () => {
    tokenStore.set('access-token');
    sessionStore.set({
      userId: 'admin-1',
      companyId: 'company-admin',
      user: {
        id: 'admin-1',
        companyId: 'company-admin',
        isAdminGeral: true,
      },
    });
    selectedTenantStore.set({
      companyId: 'company-tenant-2',
      companyName: 'Tenant 2',
    });

    const response = await api.get('/dashboard/summary', {
      adapter: async (config) => ({
        data: {
          authorization: config.headers.Authorization,
          companyId: config.headers['x-company-id'],
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }),
    });

    expect(response.data).toEqual({
      authorization: 'Bearer access-token',
      companyId: 'company-tenant-2',
    });
  });

  it('permite chamada global sem x-company-id mesmo quando admin geral tem empresa selecionada', async () => {
    tokenStore.set('access-token');
    sessionStore.set({
      userId: 'admin-1',
      companyId: 'company-admin',
      user: {
        id: 'admin-1',
        companyId: 'company-admin',
        isAdminGeral: true,
      },
    });
    selectedTenantStore.set({
      companyId: 'company-tenant-2',
      companyName: 'Tenant 2',
    });

    const requestConfig: TenantAwareAxiosRequestConfig = {
      skipTenantHeader: true,
      adapter: async (config) => ({
        data: {
          authorization: config.headers.Authorization,
          companyId: config.headers['x-company-id'],
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }),
    };

    const response = await api.get('/companies', requestConfig);

    expect(response.data).toEqual({
      authorization: 'Bearer access-token',
      companyId: undefined,
    });
  });

  it('não anexa Bearer token em endpoint público de CSRF', async () => {
    tokenStore.set('access-token');
    sessionStore.set({
      userId: 'admin-1',
      companyId: 'company-admin',
      user: {
        id: 'admin-1',
        companyId: 'company-admin',
        isAdminGeral: true,
      },
    });

    const response = await api.get('/auth/csrf', {
      adapter: async (config) => ({
        data: {
          authorization: config.headers.Authorization,
          companyId: config.headers['x-company-id'],
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }),
    });

    expect(response.data).toEqual({
      authorization: undefined,
      companyId: undefined,
    });
  });

  it('limpa tenant selecionado stale em erro de contexto sem cair no tenant da sessão do admin geral', async () => {
    tokenStore.set('access-token');
    sessionStore.set({
      userId: 'admin-1',
      companyId: 'company-admin',
      user: {
        id: 'admin-1',
        companyId: 'company-admin',
        isAdminGeral: true,
      },
    });
    selectedTenantStore.set({
      companyId: 'deleted-company',
      companyName: 'Empresa removida',
    });

    let calls = 0;

    const response = await api.get('/dds', {
      adapter: async (config) => {
        calls += 1;

        if (calls === 1) {
          throw new AxiosError(
            'tenant inválido',
            'ERR_BAD_REQUEST',
            config,
            {},
            {
              data: {
                message:
                  'Contexto de empresa inválido. Faça login novamente ou selecione uma empresa válida.',
              },
              status: 400,
              statusText: 'Bad Request',
              headers: {},
              config,
            },
          );
        }

        return {
          data: {
            calls,
            companyId: config.headers['x-company-id'],
          },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      },
    });

    expect(response.data).toEqual({
      calls: 2,
      companyId: undefined,
    });
    expect(selectedTenantStore.get()).toBeNull();
  });

  it('monta headers de refresh com x-csrf-token e x-refresh-csrf', () => {
    expect(buildRefreshRequestHeaders('csrf-token', 'refresh-csrf-token')).toEqual({
      'x-csrf-token': 'csrf-token',
      'x-refresh-csrf': 'refresh-csrf-token',
    });
  });
});
