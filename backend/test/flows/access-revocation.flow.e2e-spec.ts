/**
 * Quem perde o acesso numa instância da API deixa de entrar também na outra.
 * As duas sobem aqui, dividindo o banco e o Redis, cada uma com a sua memória.
 *
 * A memória de permissão dura 1 s neste teste. O teto de produção é 60 s, e os
 * testes unitários provam que nenhuma variável de ambiente passa dele. A de
 * empresa válida tem tempo fixo, e o teste espera por ela.
 */
import type { Redis } from 'ioredis';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { SENSITIVE_PATH_PREFIXES } from '../../src/modules/auth/strategies/jwt.strategy';
import { UsersService } from '../../src/modules/users/users.service';
import { REDIS_CLIENT_AUTH } from '../../src/shared/redis/redis.constants';
import { TestApp, type TenantKey } from '../helpers/test-app';
import { discoverEndpoints } from '../operability/route-discovery';
import { describeFlows, rawLogin, today, useFlowKit } from './flow-kit';

const SHORT_MEMORY: Record<string, string> = {
  AUTH_PRINCIPAL_BRIDGE_CACHE_TTL_SECONDS: '1',
  RBAC_ACCESS_LOCAL_CACHE_TTL_SECONDS: '1',
};
const CHANGED_PASSWORD = 'Troca#Sintetica2027';
const PASSWORD_SET_BY_ADMIN = 'Ajuste#Sintetica2027';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** O `iat` do token tem precisão de segundos: a ação vem num segundo seguinte. */
const nextSecond = () => wait(1_050);
const memoryToExpire = () => wait(1_200);
const companyMemoryToExpire = () => wait(31_000);

type Session = Awaited<ReturnType<typeof rawLogin>> & { companyId: string };

describeFlows('Fluxos — revogação de acesso em duas instâncias', () => {
  const previousEnv = new Map(
    Object.keys(SHORT_MEMORY).map((name) => [name, process.env[name]]),
  );
  Object.assign(process.env, SHORT_MEMORY);
  const kit = useFlowKit('revogacao-de-acesso');
  let other: TestApp;

  beforeAll(async () => {
    other = await TestApp.create();
  });

  afterAll(async () => {
    await other?.close();
    for (const [name, value] of previousEnv) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  beforeEach(() => kit.resetSecurityCounters());

  const signIn = async (
    role: Role,
    key: TenantKey,
    password = TestApp.defaultPassword,
  ): Promise<Session> => ({
    ...(await rawLogin(kit, {
      cpf: kit.user(role, key).cpf,
      password,
      expect: [200, 201],
    })),
    companyId: kit.tenant(key).companyId,
  });

  const statusOn = async (
    instance: TestApp,
    session: Session,
    path = '/auth/me',
  ): Promise<number> => {
    const response = await instance
      .request()
      .get(path)
      .set({
        Authorization: `Bearer ${session.accessToken}`,
        'x-company-id': session.companyId,
      });
    return response.status;
  };

  const statusOnBoth = async (session: Session, path?: string) => [
    await statusOn(kit.testApp, session, path),
    await statusOn(other, session, path),
  ];

  const refreshOn = async (instance: TestApp, session: Session) => {
    const response = await instance
      .request()
      .post('/auth/refresh')
      .set({
        ...(await kit.csrfHeaders()),
        Cookie: `${(await kit.csrfHeaders()).Cookie}; refresh_token=${session.refreshToken}; refresh_csrf=${session.refreshCsrf}`,
        'x-refresh-csrf': session.refreshCsrf,
      })
      .send({});
    return {
      status: response.status,
      accessToken: String(
        (response.body as { accessToken?: string })?.accessToken ?? '',
      ),
    };
  };

  const callAs = async (
    session: Session,
    method: 'post' | 'delete',
    path: string,
    body: object = {},
  ) => {
    const csrf = await kit.csrfHeaders();
    const response = await kit
      .http()
      [method](path)
      .set({
        ...csrf,
        Cookie: `${csrf.Cookie}; refresh_token=${session.refreshToken}`,
        Authorization: `Bearer ${session.accessToken}`,
        'x-company-id': session.companyId,
      })
      .send(body);
    expect([200, 201, 204]).toContain(response.status);
  };

  it('logout: o token para de valer na hora nas duas', async () => {
    const session = await signIn(Role.TST, 'tenantB');
    expect(await statusOnBoth(session)).toEqual([200, 200]);

    await callAs(session, 'post', '/auth/logout');

    expect(await statusOnBoth(session)).toEqual([401, 401]);
    expect((await refreshOn(other, session)).status).toBe(401);
  });

  it('sessão encerrada na lista: só ela cai, a atual renova e segue', async () => {
    const lost = await signIn(Role.TST, 'tenantB');
    const listed = await sessionIds(lost);
    await nextSecond();
    const current = await signIn(Role.TST, 'tenantB');
    await nextSecond();

    await callAs(current, 'delete', `/sessions/${listed[0]}`);

    expect(await statusOnBoth(lost)).toEqual([401, 401]);
    expect((await refreshOn(other, lost)).status).toBe(401);
    const renewed = await refreshOn(other, current);
    expect([200, 201]).toContain(renewed.status);
    expect(await statusOnBoth({ ...current, ...renewed })).toEqual([200, 200]);
  });

  it('encerrar as outras sessões: todas caem, menos a atual', async () => {
    const lost = [
      await signIn(Role.TST, 'tenantB'),
      await signIn(Role.TST, 'tenantB'),
    ];
    const current = await signIn(Role.TST, 'tenantB');
    await nextSecond();

    await callAs(current, 'delete', '/sessions');

    for (const session of lost) {
      expect(await statusOnBoth(session)).toEqual([401, 401]);
      expect((await refreshOn(other, session)).status).toBe(401);
    }
    expect([200, 201]).toContain((await refreshOn(other, current)).status);
  });

  it('refresh token reutilizado: derruba também quem já tinha renovado', async () => {
    const stolen = await signIn(Role.TST, 'tenantB');
    const renewed = await refreshOn(kit.testApp, stolen);
    expect([200, 201]).toContain(renewed.status);
    await nextSecond();

    expect((await refreshOn(other, stolen)).status).toBe(401);

    expect(
      await statusOnBoth({ ...stolen, accessToken: renewed.accessToken }),
    ).toEqual([401, 401]);
  });

  it('troca de senha: todos os aparelhos caem na hora', async () => {
    const phone = await signIn(Role.TST, 'tenantB');
    const computer = await signIn(Role.TST, 'tenantB');
    expect(await statusOnBoth(phone)).toEqual([200, 200]);
    await nextSecond();

    await callAs(computer, 'post', '/auth/change-password', {
      currentPassword: TestApp.defaultPassword,
      newPassword: CHANGED_PASSWORD,
    });

    for (const session of [phone, computer]) {
      expect(await statusOnBoth(session)).toEqual([401, 401]);
      expect((await refreshOn(other, session)).status).toBe(401);
    }
    const again = await signIn(Role.TST, 'tenantB', CHANGED_PASSWORD);
    expect(await statusOnBoth(again)).toEqual([200, 200]);
  });

  it('senha trocada pelo administrador: quem usava a antiga cai na hora', async () => {
    const session = await signIn(Role.TST, 'tenantB', CHANGED_PASSWORD);
    await nextSecond();

    await kit.actors.adminB.patch(
      `/users/${kit.user(Role.TST, 'tenantB').id}`,
      { expect: 200, body: { password: PASSWORD_SET_BY_ADMIN } },
    );

    expect(await statusOnBoth(session)).toEqual([401, 401]);
    expect((await refreshOn(other, session)).status).toBe(401);
  });

  it('obra retirada: os documentos dela somem assim que a memória vence', async () => {
    const site = await kit.actors.admin.post<{ id: string }>('/sites', {
      expect: 201,
      body: { nome: 'Obra retirada', endereco: 'Rua Sintética, 1' },
    });
    const tst = kit.user(Role.TST);
    const ownSite = kit.tenant().siteId;
    await kit.actors.admin.patch(`/users/${tst.id}`, {
      expect: 200,
      body: { site_ids: [ownSite, site.body.id] },
    });
    const dds = await kit.actors.admin.post<{ id: string }>('/dds', {
      expect: 201,
      body: {
        tema: 'Documento da obra retirada',
        data: today(),
        site_id: site.body.id,
        facilitador_id: tst.id,
        participants: [tst.id],
      },
    });
    const session = await signIn(Role.TST, 'tenantA');
    const path = `/dds/${dds.body.id}`;
    await memoryToExpire();
    expect(await statusOnBoth(session, path)).toEqual([200, 200]);

    await kit.actors.admin.patch(`/users/${tst.id}`, {
      expect: 200,
      body: { site_ids: [ownSite] },
    });

    await memoryToExpire();
    expect(await statusOnBoth(session, path)).toEqual([404, 404]);
  });

  it('perfil rebaixado: a permissão antiga acaba quando a memória vence', async () => {
    const session = await signIn(Role.ADMIN_EMPRESA, 'tenantB');
    expect(await statusOnBoth(session, '/users')).toEqual([200, 200]);

    await changeProfile(
      kit.user(Role.ADMIN_EMPRESA, 'tenantB').id,
      kit.user(Role.TRABALHADOR, 'tenantB').profileId,
    );

    await memoryToExpire();
    expect(await statusOnBoth(session, '/users')).toEqual([403, 403]);
  });

  it('pessoa desativada: o token para de valer quando a memória vence', async () => {
    const session = await signIn(Role.TRABALHADOR, 'tenantA');
    expect(await statusOnBoth(session)).toEqual([200, 200]);

    await kit.actors.admin.patch(`/users/${kit.user(Role.TRABALHADOR).id}`, {
      expect: 200,
      body: { status: false },
    });

    await memoryToExpire();
    expect(await statusOnBoth(session)).toEqual([401, 401]);
    expect((await refreshOn(other, session)).status).toBe(401);
  });

  it('Redis de sessões fora do ar: a rotina segue, rota sensível e administrador recebem 503', async () => {
    const tst = await signIn(Role.TST, 'tenantA');
    const admin = await signIn(Role.ADMIN_EMPRESA, 'tenantA');
    const down = jest
      .spyOn(other.app.get<Redis>(REDIS_CLIENT_AUTH), 'get')
      .mockRejectedValue(new Error('ECONNREFUSED'));
    try {
      expect(await statusOn(other, tst, '/dds')).toBe(200);
      expect(await statusOn(other, tst, '/medical-exams')).toBe(503);
      expect(await statusOn(other, admin, '/dds')).toBe(503);
    } finally {
      down.mockRestore();
    }
  });

  it('empresa suspensa: ninguém dela continua quando a memória vence', async () => {
    const session = await signIn(Role.ADMIN_GERAL, 'tenantB');
    expect(await statusOnBoth(session, '/sites')).toEqual([200, 200]);

    const { companyId } = kit.tenant('tenantB');
    await kit.actors.superAdmin.patch(`/companies/${companyId}`, {
      expect: 200,
      companyId,
      body: { status: false },
    });

    await companyMemoryToExpire();
    expect(await statusOnBoth(session, '/sites')).toEqual([401, 401]);
  });

  it('cada prefixo sensível corresponde a uma rota que existe', () => {
    const paths = discoverEndpoints(kit.testApp.app).map(({ path }) => path);

    const unknown = SENSITIVE_PATH_PREFIXES.filter(
      (prefix) =>
        !paths.some((path) => path === prefix || path.startsWith(`${prefix}/`)),
    );

    expect(unknown).toEqual([]);
  });

  async function sessionIds(session: Session): Promise<string[]> {
    const response = await kit
      .http()
      .get('/sessions')
      .set({
        Authorization: `Bearer ${session.accessToken}`,
        'x-company-id': session.companyId,
      });
    return (response.body as Array<{ id: string }>).map(({ id }) => id);
  }

  /** O rebaixamento exige step-up, que é provado no fluxo de identidade. */
  async function changeProfile(userId: string, profileId: string) {
    await kit.runInTenant(
      kit.tenant('tenantB').companyId,
      () =>
        kit.getService(UsersService).update(userId, { profile_id: profileId }),
      undefined,
      { siteScope: 'all' },
    );
  }
});
