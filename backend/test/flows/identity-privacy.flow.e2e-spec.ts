import { DataSource } from 'typeorm';
import { GDPRDeletionService } from '../../src/modules/admin/services/gdpr-deletion.service';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { generateTotpCode } from '../../src/modules/auth/utils/totp.util';
import { EpiAssignment } from '../../src/modules/epi-assignments/entities/epi-assignment.entity';
import {
  PT_CHECKLIST_CATALOG,
  PT_CHECKLIST_FIELDS,
  type PtChecklistFieldName,
  type PtChecklistItemLike,
} from '../../src/modules/pts/pt-checklist-rules';
import { User } from '../../src/modules/users/entities/user.entity';
import {
  actorFromToken,
  attachFinalPdfAndValidate,
  describeFlows,
  isoIn,
  lastRenderedPdfHtml,
  publicValidationCall,
  rawLogin,
  SIGNATURE_DATA_URL,
  syntheticCnpj,
  syntheticCpf,
  today,
  useFlowKit,
  type FlowActor,
  type PublicDocumentShape,
} from './flow-kit';

type IdBody = { id: string; status?: string | boolean };
type ProfileBody = { id: string; nome: string };

const NEW_USER_NAME = 'Técnica Sintética Nova';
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
  const deliveryIds: string[] = [];
  let lgpdDdsId: string;
  let lgpdPtId: string;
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
          nome: NEW_USER_NAME,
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

  // Deixa registro de auditoria e entrega de EPI no nome de quem, mais abaixo,
  // pede a exclusão pela LGPD.
  it('o novo técnico registra as entregas do próprio EPI', async () => {
    for (const nome of ['Capacete sintético', 'Luva sintética']) {
      const epi = await kit.actors.admin.post<IdBody>('/epis', {
        expect: 201,
        kind: 'issue',
        document: 'EPI (catálogo)',
        body: { nome, ca: '54321' },
      });
      const delivery = await newUser.post<IdBody>('/epi-assignments', {
        expect: 201,
        kind: 'issue',
        document: 'Ficha de EPI',
        body: {
          epi_id: epi.body.id,
          user_id: newUserId,
          site_id: kit.tenant().siteId,
          quantidade: 1,
          assinatura_entrega: {
            signature_data: SIGNATURE_DATA_URL,
            signature_type: 'drawn',
          },
        },
      });
      deliveryIds.push(delivery.body.id);
    }

    const inviteToken = (result: {
      invites?: Array<{ token?: string; signingPath?: string | null }>;
      links?: Array<{ token?: string; signingPath?: string | null }>;
    }) => {
      const link = (result.invites ?? result.links ?? [])[0];
      if (!link) throw new Error('DDS: nenhum convite emitido');
      if (link.token) return link.token;
      return decodeURIComponent(
        (link.signingPath ?? '')
          .split('/')
          .filter(Boolean)
          .pop()
          ?.split('?')[0] ?? '',
      );
    };

    const createdDds = await newUser.post<{ id: string }>('/dds', {
      expect: 201,
      kind: 'issue',
      document: 'DDS (titular pré-exclusão LGPD)',
      body: {
        tema: 'DDS Pré-Exclusão LGPD',
        conteudo: 'Verificação prévia à anonimização',
        data: today(),
        site_id: kit.tenant().siteId,
        facilitador_id: newUserId,
        participants: [kit.user(Role.TRABALHADOR).id],
      },
    });
    lgpdDdsId = createdDds.body.id;
    await newUser.patch(`/dds/${lgpdDdsId}/status`, {
      expect: 200,
      kind: 'transition',
      body: { status: 'publicado' },
    });
    const issuedInvite = await newUser.post<{
      invites?: Array<{ token?: string; signingPath?: string | null }>;
      links?: Array<{ token?: string; signingPath?: string | null }>;
    }>(`/dds/${lgpdDdsId}/signature-invites`, {
      expect: [200, 201],
      kind: 'issue',
      document: 'Convite DDS (LGPD)',
      body: { participant_user_ids: [kit.user(Role.TRABALHADOR).id] },
    });
    await kit.actors.anonymous.post(
      `/public/dds/signature/${inviteToken(issuedInvite.body)}`,
      {
        expect: [200, 201],
        kind: 'transition',
        document: 'Assinatura pública DDS (LGPD)',
        body: { accepted_terms: true, signature_data: SIGNATURE_DATA_URL },
      },
    );
    await newUser.post('/auth/signature-pin', {
      expect: [200, 201],
      kind: 'setup',
      body: { pin: '4826', current_password: INITIAL_PASSWORD },
    });
    const ddsFlow = await newUser.post<{
      currentStep: { pending_record_id: string | null } | null;
    }>(`/dds/${lgpdDdsId}/approvals/initialize`, {
      expect: [200, 201],
      kind: 'transition',
      body: {
        steps: [{ title: 'Conferência técnica SST', approver_role: Role.TST }],
      },
    });
    await newUser.post(
      `/dds/${lgpdDdsId}/approvals/${ddsFlow.body.currentStep?.pending_record_id}/approve`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: { pin: '4826', reason: 'Aprovado antes da exclusão LGPD' },
      },
    );
    await attachFinalPdfAndValidate(kit, kit.actors.tst, {
      base: '/dds',
      id: lgpdDdsId,
      document: 'DDS (LGPD)',
      mode: 'generate',
    });

    const validChecklists = Object.fromEntries(
      PT_CHECKLIST_FIELDS.map((field: PtChecklistFieldName) => [
        field,
        PT_CHECKLIST_CATALOG[field].map((def): PtChecklistItemLike => ({
          id: def.id,
          pergunta: def.pergunta,
          ...(def.section ? { section: def.section } : {}),
          ...(def.secao ? { secao: def.secao } : {}),
          resposta:
            field === 'recomendacoes_gerais_checklist'
              ? 'Ciente'
              : def.kind === 'hazard' || def.requiresCategoryOnYes
                ? 'Não'
                : def.dependsOn
                  ? 'Não aplicável'
                  : 'Sim',
        })),
      ]),
    );

    const createdPt = await newUser.post<{ id: string }>('/pts', {
      expect: 201,
      kind: 'issue',
      document: 'PT (titular pré-exclusão LGPD)',
      body: {
        numero: 'PT-LGPD-001',
        titulo: 'PT Retenção Nominal LGPD',
        data_hora_inicio: isoIn(0),
        data_hora_fim: isoIn(1),
        site_id: kit.tenant().siteId,
        responsavel_id: newUserId,
        executantes: [kit.user(Role.TRABALHADOR).id],
        trabalho_altura: true,
        probability: 1,
        severity: 1,
        exposure: 1,
        residual_risk: 'LOW',
        ...validChecklists,
      },
    });
    lgpdPtId = createdPt.body.id;
    await newUser.put(`/pts/${lgpdPtId}/signatures`, {
      expect: [200, 201],
      kind: 'transition',
      body: {
        signatures: [
          {
            user_id: kit.user(Role.TRABALHADOR).id,
            signature_data: SIGNATURE_DATA_URL,
            type: 'drawn',
          },
        ],
      },
    });
    await kit.actors.admin.post(`/pts/${lgpdPtId}/approve`, {
      expect: [200, 201],
      kind: 'transition',
      body: {},
    });
    await attachFinalPdfAndValidate(kit, kit.actors.tst, {
      base: '/pts',
      id: lgpdPtId,
      document: 'PT (LGPD)',
      mode: 'generate',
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

    const inTenant = <T>(callback: () => Promise<T>) =>
      kit.runInTenant(kit.tenant().companyId, callback, undefined, {
        siteScope: 'all',
      });
    const deliveries = () =>
      kit.getService(DataSource).getRepository(EpiAssignment);
    const readDeliveries = () =>
      inTenant(() =>
        deliveries().find({ where: { user_id: newUserId }, withDeleted: true }),
      );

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
      const erased = await inTenant(() =>
        kit
          .getService(DataSource)
          .getRepository(User)
          .findOneOrFail({
            select: ['id', 'nome', 'cpf_hash', 'cpf_ciphertext', 'deletedAt'],
            where: { id: newUserId },
            withDeleted: true,
          }),
      );
      expect(erased.nome).not.toContain(NEW_USER_NAME);
      expect(erased.cpf_hash).toBeNull();
      expect(erased.cpf_ciphertext).toBeNull();
      expect(erased.deletedAt).not.toBeNull();
    });

    // Decisão do responsável: a ficha de EPI é prova exigida por 20 anos, então
    // a exclusão guarda a entrega com nome e assinatura (LGPD, art. 16, I).
    it('guarda as entregas de EPI do titular excluído e ainda emite a ficha', async () => {
      const listed = await kit.actors.tst.get<{
        data: Array<{
          id: string;
          user?: { nome?: string };
          assinatura_entrega: { signature_data: string };
        }>;
      }>(`/epi-assignments?page=1&limit=20&user_id=${newUserId}`, {
        expect: 200,
      });
      expect(listed.body.data.map((item) => item.id).sort()).toEqual(
        [...deliveryIds].sort(),
      );
      for (const delivery of listed.body.data) {
        expect(delivery).toMatchObject({
          user: { nome: NEW_USER_NAME },
          assinatura_entrega: { signature_data: SIGNATURE_DATA_URL },
        });
      }

      await kit.actors.tst.post(
        `/epi-assignments/${deliveryIds[0]}/generate-final-pdf`,
        {
          expect: [200, 201],
          kind: 'issue',
          document: 'Ficha de EPI (titular excluído)',
          body: {},
        },
      );
      expect(lastRenderedPdfHtml()).toContain(NEW_USER_NAME);

      const ddsCtx = await kit.actors.tst.get<{
        documentCode: string;
        token: string;
      }>(`/dds/${lgpdDdsId}/validation-context`, { expect: 200 });
      await kit.resetSecurityCounters();
      const ddsPublic = await publicValidationCall<{
        valid: boolean;
        document: PublicDocumentShape;
      }>(kit, {
        path: '/public/documents/validate',
        query: { code: ddsCtx.body.documentCode, token: ddsCtx.body.token },
        expect: [200],
        kind: 'validate',
        document: 'DDS após exclusão LGPD',
      });
      expect(ddsPublic.body.valid).toBe(true);
      expect(ddsPublic.body.document.details).toContainEqual({
        label: 'Facilitador',
        value: 'Titular excluído (LGPD)',
      });

      const ptCtx = await kit.actors.tst.get<{
        documentCode: string;
        token: string;
      }>(`/pts/${lgpdPtId}/validation-context`, { expect: 200 });
      await kit.resetSecurityCounters();
      const ptPublic = await publicValidationCall<{
        valid: boolean;
        document: PublicDocumentShape;
      }>(kit, {
        path: '/public/documents/validate',
        query: { code: ptCtx.body.documentCode, token: ptCtx.body.token },
        expect: [200],
        kind: 'validate',
        document: 'PT após exclusão LGPD',
      });
      expect(ptPublic.body.valid).toBe(true);
      expect(ptPublic.body.document.details).toContainEqual({
        label: 'Responsável',
        value: NEW_USER_NAME,
      });
    });

    it('apaga o nome e a assinatura das entregas quando vencem os 20 anos', async () => {
      const deliveredTooLongAgo = new Date();
      deliveredTooLongAgo.setFullYear(deliveredTooLongAgo.getFullYear() - 20);
      deliveredTooLongAgo.setDate(deliveredTooLongAgo.getDate() - 1);
      const erasedByCleanup = async () => {
        const run = await kit
          .getService(GDPRDeletionService)
          .deleteExpiredData();
        return run.tables_cleaned.find(
          (item) => item.table === 'epi_assignments',
        )?.rows_deleted;
      };

      await expect(erasedByCleanup()).resolves.toBe(0);
      for (const delivery of await readDeliveries()) {
        expect(delivery.nome_trabalhador).toBe(NEW_USER_NAME);
      }

      await inTenant(async () => {
        await deliveries().update(
          { user_id: newUserId },
          { entregue_em: deliveredTooLongAgo },
        );
        // O encerramento da empresa marca a entrega como removida antes do prazo.
        await deliveries().softDelete({ id: deliveryIds[1] });
      });
      await expect(erasedByCleanup()).resolves.toBe(2);
      await expect(erasedByCleanup()).resolves.toBe(0);

      const erased = await readDeliveries();
      expect(erased).toHaveLength(2);
      for (const delivery of erased) {
        expect(JSON.stringify(delivery)).not.toContain(NEW_USER_NAME);
        expect(JSON.stringify(delivery)).not.toContain(SIGNATURE_DATA_URL);
        expect(delivery.deleted_at).not.toBeNull();
      }
    });
  });

  it('não registra erro de banco durante os fluxos', () => {
    kit.expectNoQueryErrors();
  });
});
