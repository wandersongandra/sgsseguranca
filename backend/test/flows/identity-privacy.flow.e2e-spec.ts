import { Role } from '../../src/modules/auth/enums/roles.enum';
import { generateTotpCode } from '../../src/modules/auth/utils/totp.util';
import {
  actorFromToken,
  describeFlows,
  rawLogin,
  syntheticCnpj,
  syntheticCpf,
  useFlowKit,
  type FlowActor,
} from './flow-kit';

type IdBody = { id: string; status?: string | boolean };
type ProfileBody = { id: string; nome: string };

const INITIAL_PASSWORD = 'Inicio#Fluxo7Kq2';
const NEW_PASSWORD = 'Fluxo#Sintetico2026';

describeFlows('Fluxos — identidade, sessão, MFA e LGPD', () => {
  const kit = useFlowKit('identidade-lgpd');

  // This suite proves many denials on purpose (wrong passwords, forbidden
  // roles, reused tokens). From a single test IP that trips the IP-level
  // protections (forbidden spike, brute force), so counters restart per step.
  beforeEach(async () => {
    await kit.resetSecurityCounters();
  });

  let newUserId: string;
  const newUserCpf = syntheticCpf(4_127_331);
  let newUser: FlowActor;
  let mfaSecret: string;
  let usedCode: string;
  let lastTotpStep = 0;

  /**
   * A fresh TOTP code: a newer 30 s step than the last one used, still inside
   * the accepted window. Each code is accepted only once.
   */
  const nextTotpCode = (): string => {
    const step = Math.max(Math.floor(Date.now() / 30_000), lastTotpStep + 1);
    lastTotpStep = step;
    return generateTotpCode({
      secret: mfaSecret,
      time: new Date(step * 30_000),
    });
  };

  describe('Empresa, obra e usuário', () => {
    it('cria empresa como administrador da plataforma', async () => {
      const company = await kit.actors.superAdmin.post<IdBody>('/companies', {
        expect: 201,
        kind: 'issue',
        document: 'Empresa',
        body: {
          razao_social: 'Empresa Sintética de Fluxos LTDA',
          cnpj: syntheticCnpj(7_350_118),
          endereco: 'Rua Sintética, 100',
          responsavel: 'Responsável Sintético',
        },
      });
      expect(company.body.id).toBeTruthy();
      // The same CNPJ cannot be registered twice, whatever tenant holds it.
      await kit.actors.superAdmin.post('/companies', {
        expect: 409,
        kind: 'deny',
        body: {
          razao_social: 'Duplicada',
          cnpj: syntheticCnpj(7_350_118),
          endereco: 'Rua Sintética, 200',
          responsavel: 'Outro Responsável',
        },
      });
      for (const actor of [kit.actors.adminGeral, kit.actors.admin]) {
        await actor.post('/companies', {
          expect: 403,
          kind: 'deny',
          body: {
            razao_social: 'Tentativa sem permissão',
            cnpj: syntheticCnpj(7_350_119),
            endereco: 'Rua X',
            responsavel: 'X',
          },
        });
      }
    });

    it('provisiona empresa por convite e o administrador novo cria a obra', async () => {
      const adminEmail = 'admin-onboarding@e2e.test';
      const invite = await kit.actors.superAdmin.post<{
        onboarding_url: string;
      }>('/tenant-lifecycle/invites', {
        expect: 201,
        kind: 'issue',
        document: 'Convite de onboarding',
        body: {
          email: adminEmail,
          intended_company_name: 'Construtora Sintética',
        },
      });
      const token =
        new URL(invite.body.onboarding_url).pathname
          .split('/')
          .filter(Boolean)
          .pop() ?? '';
      expect(token).toBeTruthy();
      await kit.actors.anonymous.get(`/tenant-lifecycle/onboarding/${token}`, {
        expect: 200,
      });
      const adminCpf = syntheticCpf(5_204_861);
      const onboarding = {
        razao_social: 'Construtora Sintética LTDA',
        cnpj: syntheticCnpj(8_140_552),
        endereco: 'Avenida Sintética, 500',
        responsavel: 'Diretora Sintética',
        email_contato: 'contato-onboarding@e2e.test',
        admin_nome: 'Administradora Sintética',
        admin_cpf: adminCpf,
        admin_email: adminEmail,
        admin_password: INITIAL_PASSWORD,
        termsAccepted: true,
      };
      const completed = await kit.actors.anonymous.post<{
        company_id: string;
        user_id: string;
      }>(`/tenant-lifecycle/onboarding/${token}/complete`, {
        expect: [200, 201],
        kind: 'issue',
        document: 'Empresa (onboarding)',
        body: onboarding,
      });
      await kit.actors.anonymous.post(
        `/tenant-lifecycle/onboarding/${token}/complete`,
        {
          expect: [400, 404, 409, 410],
          kind: 'deny',
          body: { ...onboarding, cnpj: syntheticCnpj(8_140_553) },
        },
      );
      const login = await rawLogin(kit, {
        cpf: adminCpf,
        password: INITIAL_PASSWORD,
        expect: [200, 201],
      });
      const onboardedAdmin = actorFromToken(kit, 'admin-onboarding', {
        accessToken: login.accessToken,
        userId: completed.body.user_id,
        companyId: completed.body.company_id,
        role: Role.ADMIN_EMPRESA,
      });
      await onboardedAdmin.post('/sites', {
        expect: 201,
        kind: 'issue',
        document: 'Obra',
        body: {
          nome: 'Obra sintética 2',
          cidade: 'Belo Horizonte',
          estado: 'MG',
        },
      });
      // The new tenant does not see the seeded tenant's data.
      await onboardedAdmin.get(`/users/${kit.user(Role.TST).id}`, {
        expect: [403, 404],
        kind: 'deny',
      });
    });

    it('cadastra um técnico na empresa e o novo usuário entra', async () => {
      const profiles = await kit.actors.admin.get<
        ProfileBody[] | { data: ProfileBody[] }
      >('/profiles', { expect: 200 });
      const list = Array.isArray(profiles.body)
        ? profiles.body
        : profiles.body.data;
      const tstProfile = list.find(
        (profile) => profile.nome === String(Role.TST),
      );
      expect(tstProfile).toBeTruthy();
      const created = await kit.actors.admin.post<IdBody>('/users', {
        expect: 201,
        kind: 'issue',
        document: 'Usuário',
        body: {
          nome: 'Técnica Sintética Nova',
          cpf: newUserCpf,
          email: 'tecnica-nova@e2e.test',
          password: INITIAL_PASSWORD,
          funcao: 'Técnica de Segurança do Trabalho',
          profile_id: tstProfile!.id,
          site_id: kit.tenant().siteId,
        },
      });
      newUserId = created.body.id;
      const login = await rawLogin(kit, {
        cpf: newUserCpf,
        password: INITIAL_PASSWORD,
        expect: [200, 201],
      });
      newUser = actorFromToken(kit, 'tecnica-nova', {
        accessToken: login.accessToken,
        userId: newUserId,
        companyId: kit.tenant().companyId,
        role: Role.TST,
      });
      await newUser.get('/auth/me', { expect: 200 });
      await kit.actors.adminB.get(`/users/${newUserId}`, {
        expect: [403, 404],
        kind: 'deny',
      });
    });
  });

  describe('Sessão e senha', () => {
    it('troca a senha e só a nova senha entra', async () => {
      await newUser.post('/auth/change-password', {
        expect: [200, 201],
        kind: 'transition',
        body: { currentPassword: INITIAL_PASSWORD, newPassword: NEW_PASSWORD },
      });
      await rawLogin(kit, {
        cpf: newUserCpf,
        password: INITIAL_PASSWORD,
        expect: [401],
        kind: 'deny',
      });
      const login = await rawLogin(kit, {
        cpf: newUserCpf,
        password: NEW_PASSWORD,
        expect: [200, 201],
      });
      newUser = actorFromToken(kit, 'tecnica-nova', {
        accessToken: login.accessToken,
        userId: newUserId,
        companyId: kit.tenant().companyId,
        role: Role.TST,
      });
    });

    it('renova a sessão, recusa reuso do refresh antigo e encerra com logout', async () => {
      await kit.resetSecurityCounters();
      const login = await rawLogin(kit, {
        cpf: newUserCpf,
        password: NEW_PASSWORD,
        expect: [200, 201],
      });
      expect(login.refreshToken).toBeTruthy();
      const refreshHeaders = (refreshToken: string) => ({
        Cookie: `refresh_token=${refreshToken}; refresh_csrf=${login.refreshCsrf}`,
        'x-refresh-csrf': login.refreshCsrf,
      });
      const refreshed = await kit.actors.anonymous.post<{
        accessToken?: string;
      }>('/auth/refresh', {
        expect: [200, 201],
        kind: 'transition',
        headers: refreshHeaders(login.refreshToken),
        body: {},
      });
      expect(refreshed.body.accessToken).toBeTruthy();
      await kit.actors.anonymous.post('/auth/refresh', {
        expect: [401, 403],
        kind: 'deny',
        headers: refreshHeaders(login.refreshToken),
        body: {},
      });
      const session = actorFromToken(kit, 'tecnica-nova-sessao', {
        accessToken: String(refreshed.body.accessToken),
        userId: newUserId,
        companyId: kit.tenant().companyId,
        role: Role.TST,
      });
      await session.post('/auth/logout', {
        expect: [200, 201, 204],
        kind: 'transition',
        body: {},
      });
      await session.get('/auth/me', { expect: 401, kind: 'deny' });
    });

    it('bloqueia a conta após tentativas erradas seguidas', async () => {
      await kit.resetSecurityCounters();
      const threshold = Number(
        process.env.LOGIN_FAIL_ACCOUNT_MAX || process.env.LOGIN_FAIL_MAX || 10,
      );
      for (let attempt = 0; attempt < threshold; attempt += 1) {
        await rawLogin(kit, {
          cpf: newUserCpf,
          password: 'Senha#Errada0',
          expect: [401, 429],
          kind: 'deny',
        });
      }
      // Past the threshold even the right password is refused for a while.
      await rawLogin(kit, {
        cpf: newUserCpf,
        password: NEW_PASSWORD,
        expect: [429],
        kind: 'deny',
      });
      await kit.resetSecurityCounters();
      await rawLogin(kit, {
        cpf: newUserCpf,
        password: NEW_PASSWORD,
        expect: [200, 201],
      });
    });
  });

  describe('MFA e ação sensível', () => {
    it('ativa MFA, confirma com step-up e altera o acesso a módulos', async () => {
      const enrollment = await kit.actors.admin.post<{
        manualEntryKey?: string;
      }>('/auth/mfa/enroll', { expect: [200, 201], kind: 'setup', body: {} });
      mfaSecret = String(enrollment.body.manualEntryKey ?? '');
      expect(mfaSecret).toBeTruthy();
      await kit.actors.admin.post('/auth/mfa/activate', {
        expect: [200, 201],
        kind: 'transition',
        body: { code: nextTotpCode() },
      });
      await kit.actors.admin.patch(
        `/users/${kit.user(Role.TRABALHADOR).id}/module-access`,
        {
          expect: 403,
          kind: 'deny',
          body: { module_keys: ['dds'] },
        },
      );
      const code = nextTotpCode();
      const stepUp = await kit.actors.admin.post<{ stepUpToken?: string }>(
        '/auth/step-up/verify',
        {
          expect: [200, 201],
          kind: 'transition',
          body: { reason: 'user_module_access_change', code },
        },
      );
      usedCode = code;
      const headers = {
        'x-step-up-token': String(stepUp.body.stepUpToken ?? ''),
      };
      await kit.actors.admin.patch(
        `/users/${kit.user(Role.TRABALHADOR).id}/module-access`,
        {
          expect: 200,
          kind: 'transition',
          headers,
          body: { module_keys: ['dds'] },
        },
      );
      // The step-up token is single use.
      await kit.actors.admin.patch(
        `/users/${kit.user(Role.TRABALHADOR).id}/module-access`,
        {
          expect: 403,
          kind: 'deny',
          headers,
          body: { module_keys: ['dds', 'aprs'] },
        },
      );
    });

    // RFC 6238 (5.2): um código aceito não vale uma segunda vez, mesmo
    // dentro da janela de ±3 passos de 30 s.
    it('recusa o reuso de um código TOTP já aceito', async () => {
      const replay = await kit.actors.admin.post<{ message?: string }>(
        '/auth/step-up/verify',
        {
          expect: 401,
          kind: 'deny',
          body: { reason: 'user_module_access_change', code: usedCode },
        },
      );
      expect(String(replay.body.message)).toMatch(/já utilizado/);
    });
  });

  describe('LGPD', () => {
    it('registra e revoga o consentimento de IA do trabalhador', async () => {
      await kit.seedConsentVersion();
      await kit.actors.worker.post('/users/me/consents', {
        expect: 201,
        kind: 'issue',
        document: 'Consentimento LGPD',
        body: { type: 'ai_processing' },
      });
      await kit.actors.worker.get('/users/me/consents', { expect: 200 });
      await kit.actors.worker.delete('/users/me/consents/ai_processing', {
        expect: 200,
        kind: 'transition',
      });
    });

    it('conduz a requisição do titular até atendida', async () => {
      const request = await kit.actors.worker.post<IdBody>(
        '/privacy-requests',
        {
          expect: 201,
          kind: 'issue',
          document: 'Requisição LGPD',
          body: {
            type: 'access',
            description: 'Quero saber quais dados meus são tratados',
          },
        },
      );
      await kit.actors.adminB.get(`/privacy-requests/${request.body.id}`, {
        expect: [403, 404],
        kind: 'deny',
      });
      for (const status of ['in_review', 'fulfilled']) {
        await kit.actors.admin.patch(`/privacy-requests/${request.body.id}`, {
          expect: 200,
          kind: 'transition',
          body: {
            status,
            response_summary: 'Relatório de dados entregue ao titular',
          },
        });
      }
      await kit.actors.worker.get(
        `/privacy-requests/${request.body.id}/events`,
        {
          expect: 200,
        },
      );
    });

    it('anonimiza o usuário criado com step-up e ele não entra mais', async () => {
      const code = nextTotpCode();
      const stepUp = await kit.actors.admin.post<{ stepUpToken?: string }>(
        '/auth/step-up/verify',
        {
          expect: [200, 201],
          kind: 'transition',
          body: { reason: 'user_gdpr_erasure', code },
        },
      );
      await kit.actors.admin.patch(`/users/${newUserId}/gdpr-erasure`, {
        expect: [200, 204],
        kind: 'transition',
        document: 'Anonimização LGPD',
        headers: { 'x-step-up-token': String(stepUp.body.stepUpToken ?? '') },
      });
      await kit.resetSecurityCounters();
      await rawLogin(kit, {
        cpf: newUserCpf,
        password: NEW_PASSWORD,
        expect: [401, 403],
        kind: 'deny',
      });
    });
  });

  it('não registra erro de banco durante os fluxos', () => {
    kit.expectNoQueryErrors();
  });
});
