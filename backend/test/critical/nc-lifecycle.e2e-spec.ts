import { NcStatus } from '../../src/modules/nonconformities/nonconformities.service';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { TestApp, type LoginSession } from '../helpers/test-app';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

type NonConformityResponse = {
  id?: string;
  status?: string;
  anexos?: string[];
  closed_at?: string | null;
  resolved_by?: string | null;
};

type CorrectiveActionResponse = {
  id?: string;
  source_id?: string | null;
  source_type?: string;
};

function buildNcPayload(input: { siteId: string; suffix: string }) {
  return {
    codigo_nc: `NC-E2E-${input.suffix}`,
    tipo: 'Operacional',
    data_identificacao: '2026-03-24',
    local_setor_area: 'Linha de produção A',
    atividade_envolvida: 'Inspeção de rotina',
    responsavel_area: 'Supervisor de turno',
    auditor_responsavel: 'Técnico SST',
    descricao: 'Falha de conformidade operacional detectada',
    evidencia_observada: 'Proteção física ausente em ponto de operação',
    condicao_insegura: 'Ausência de guarda de proteção',
    requisito_nr: 'NR-12',
    requisito_item: '12.38',
    risco_perigo: 'Contato com parte móvel',
    risco_associado: 'Corte e amputação',
    risco_nivel: 'Alto',
    status: NcStatus.ABERTA,
    site_id: input.siteId,
  };
}

async function transitionStatus(input: {
  testApp: TestApp;
  session: LoginSession;
  csrfHeaders: Record<string, string>;
  ncId: string;
  status: NcStatus;
}) {
  return input.testApp
    .request()
    .patch(`/nonconformities/${input.ncId}/status`)
    .set(input.testApp.authHeaders(input.session))
    .set(input.csrfHeaders)
    .send({ status: input.status });
}

describeE2E('E2E Critical - Nonconformity lifecycle', () => {
  let testApp: TestApp;
  let adminTenantA: LoginSession;
  let adminTenantB: LoginSession;
  let csrfHeaders: Record<string, string>;

  beforeAll(async () => {
    testApp = await TestApp.create();
    await testApp.resetDatabase();
    adminTenantA = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantA');
    adminTenantB = await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantB');
    csrfHeaders = await testApp.csrfHeaders();
  });

  afterAll(async () => {
    await testApp.close();
  });

  it('deve criar NC com status inicial e avançar pelo workflow permitido', async () => {
    const tenantA = testApp.getTenant('tenantA');
    const createRes = await testApp
      .request()
      .post('/nonconformities')
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders)
      .send(buildNcPayload({ siteId: tenantA.siteId, suffix: '001' }));

    const created = createRes.body as NonConformityResponse;
    expect(createRes.status).toBe(201);
    expect(created.id).toBeTruthy();
    expect(created.status).toBe(NcStatus.ABERTA);

    const ncId = String(created.id);

    const emAndamentoRes = await transitionStatus({
      testApp,
      session: adminTenantA,
      csrfHeaders,
      ncId,
      status: NcStatus.EM_ANDAMENTO,
    });
    expect(emAndamentoRes.status).toBe(200);
    expect((emAndamentoRes.body as NonConformityResponse).status).toBe(
      NcStatus.EM_ANDAMENTO,
    );

    const aguardandoRes = await transitionStatus({
      testApp,
      session: adminTenantA,
      csrfHeaders,
      ncId,
      status: NcStatus.AGUARDANDO_VALIDACAO,
    });
    expect(aguardandoRes.status).toBe(200);
    expect((aguardandoRes.body as NonConformityResponse).status).toBe(
      NcStatus.AGUARDANDO_VALIDACAO,
    );
  });

  it('persists a cleared source reference when a linked action becomes manual', async () => {
    const tenantA = testApp.getTenant('tenantA');
    const ncResponse = await testApp
      .request()
      .post('/nonconformities')
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders)
      .send(
        buildNcPayload({
          siteId: tenantA.siteId,
          suffix: `SOURCE-${Date.now()}`,
        }),
      );

    expect(ncResponse.status).toBe(201);
    const ncId = String((ncResponse.body as NonConformityResponse).id);

    const createAction = await testApp
      .request()
      .post(`/corrective-actions/from/nonconformity/${ncId}`)
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders);
    expect(createAction.status).toBe(201);
    const actionId = String((createAction.body as CorrectiveActionResponse).id);
    expect((createAction.body as CorrectiveActionResponse).source_id).toBe(
      ncId,
    );

    const update = await testApp
      .request()
      .patch(`/corrective-actions/${actionId}`)
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders)
      .send({ source_type: 'manual' });
    expect(update.status).toBe(200);

    const reloaded = await testApp
      .request()
      .get(`/corrective-actions/${actionId}`)
      .set(testApp.authHeaders(adminTenantA));
    expect(reloaded.status).toBe(200);
    expect((reloaded.body as CorrectiveActionResponse).source_type).toBe(
      'manual',
    );
    expect((reloaded.body as CorrectiveActionResponse).source_id).toBeNull();
  });

  it('deve bloquear com 422 o encerramento de NC sem os requisitos de eficácia', async () => {
    const tenantA = testApp.getTenant('tenantA');
    const createRes = await testApp
      .request()
      .post('/nonconformities')
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders)
      .send(buildNcPayload({ siteId: tenantA.siteId, suffix: '002' }));
    expect(createRes.status).toBe(201);

    const ncId = String((createRes.body as NonConformityResponse).id);

    await transitionStatus({
      testApp,
      session: adminTenantA,
      csrfHeaders,
      ncId,
      status: NcStatus.EM_ANDAMENTO,
    });
    await transitionStatus({
      testApp,
      session: adminTenantA,
      csrfHeaders,
      ncId,
      status: NcStatus.AGUARDANDO_VALIDACAO,
    });

    const closeWithoutEvidence = await transitionStatus({
      testApp,
      session: adminTenantA,
      csrfHeaders,
      ncId,
      status: NcStatus.ENCERRADA,
    });

    expect(closeWithoutEvidence.status).toBe(422);
    expect(
      String((closeWithoutEvidence.body as { message?: string }).message ?? ''),
    ).toContain('evidências da verificação de eficácia');

    const rows: Array<{ status?: string; closed_at?: string | null }> =
      await testApp.setupQuery(
        `
          SELECT status, closed_at
          FROM nonconformities
          WHERE id = $1
        `,
        [ncId],
      );
    expect(rows[0]?.status).toBe(NcStatus.AGUARDANDO_VALIDACAO);
    expect(rows[0]?.closed_at).toBeNull();
  });

  it('deve fechar NC com evidência anexada e preencher closed_at/resolved_by', async () => {
    const tenantA = testApp.getTenant('tenantA');
    const createRes = await testApp
      .request()
      .post('/nonconformities')
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders)
      .send(buildNcPayload({ siteId: tenantA.siteId, suffix: '003' }));
    expect(createRes.status).toBe(201);

    const ncId = String((createRes.body as NonConformityResponse).id);

    await transitionStatus({
      testApp,
      session: adminTenantA,
      csrfHeaders,
      ncId,
      status: NcStatus.EM_ANDAMENTO,
    });
    await transitionStatus({
      testApp,
      session: adminTenantA,
      csrfHeaders,
      ncId,
      status: NcStatus.AGUARDANDO_VALIDACAO,
    });

    const evidenceBuffer = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF',
      'utf8',
    );

    const attachRes = await testApp
      .request()
      .post(`/nonconformities/${ncId}/attachments`)
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders)
      .attach('file', evidenceBuffer, {
        filename: 'evidencia-nc.pdf',
        contentType: 'application/pdf',
      });

    expect(attachRes.status).toBe(201);
    expect(
      (attachRes.body as { attachmentCount?: number }).attachmentCount,
    ).toBeGreaterThan(0);

    // Preencher campos exigidos pelo assertReadyForClosure antes de encerrar
    const fillClosureRes = await testApp
      .request()
      .patch(`/nonconformities/${ncId}`)
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders)
      .send({
        acao_definitiva_descricao:
          'Instalação de guarda de proteção na máquina',
        acao_definitiva_responsavel: 'Técnico de Manutenção',
        acao_definitiva_prazo: '2026-04-01',
        verificacao_resultado: 'Sim',
        verificacao_evidencias: 'Guarda instalada e inspecionada visualmente',
        verificacao_data: '2026-04-02',
        verificacao_responsavel: 'Técnico SST',
        assinatura_responsavel_area: 'Supervisor de turno',
        assinatura_tecnico_auditor: 'Técnico SST',
      });
    expect(fillClosureRes.status).toBe(200);

    const closeRes = await transitionStatus({
      testApp,
      session: adminTenantA,
      csrfHeaders,
      ncId,
      status: NcStatus.ENCERRADA,
    });

    const closed = closeRes.body as NonConformityResponse;
    expect(closeRes.status).toBe(200);
    // No domínio atual, "concluído" equivale a NcStatus.ENCERRADA.
    expect(closed.status).toBe(NcStatus.ENCERRADA);
    expect(closed.closed_at).toBeTruthy();
    expect(closed.resolved_by).toBe(adminTenantA.userId);

    const rows: Array<{
      closed_at?: string | null;
      resolved_by?: string | null;
    }> = await testApp.setupQuery(
      `
        SELECT closed_at, resolved_by
        FROM nonconformities
        WHERE id = $1
      `,
      [ncId],
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.closed_at).toBeTruthy();
    expect(rows[0]?.resolved_by).toBe(adminTenantA.userId);
  });

  it('deve rejeitar transição inválida com 422', async () => {
    const tenantA = testApp.getTenant('tenantA');
    const createRes = await testApp
      .request()
      .post('/nonconformities')
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders)
      .send(buildNcPayload({ siteId: tenantA.siteId, suffix: '004' }));
    expect(createRes.status).toBe(201);

    const ncId = String((createRes.body as NonConformityResponse).id);
    const invalidTransition = await transitionStatus({
      testApp,
      session: adminTenantA,
      csrfHeaders,
      ncId,
      status: NcStatus.ENCERRADA,
    });

    expect(invalidTransition.status).toBe(422);
  });

  it('deve retornar 404 em acesso cross-tenant ao recurso de NC', async () => {
    const tenantA = testApp.getTenant('tenantA');
    const createRes = await testApp
      .request()
      .post('/nonconformities')
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders)
      .send(buildNcPayload({ siteId: tenantA.siteId, suffix: '005' }));
    expect(createRes.status).toBe(201);

    const ncId = String((createRes.body as NonConformityResponse).id);
    const crossTenant = await testApp
      .request()
      .get(`/nonconformities/${ncId}`)
      .set(testApp.authHeaders(adminTenantB));

    expect(crossTenant.status).toBe(404);
  });

  it('deve exigir a evidência da verificação de eficácia mesmo com os demais requisitos preenchidos', async () => {
    const tenantA = testApp.getTenant('tenantA');
    const createRes = await testApp
      .request()
      .post('/nonconformities')
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders)
      .send(buildNcPayload({ siteId: tenantA.siteId, suffix: '006' }));
    expect(createRes.status).toBe(201);
    const ncId = String((createRes.body as NonConformityResponse).id);

    for (const status of [
      NcStatus.EM_ANDAMENTO,
      NcStatus.AGUARDANDO_VALIDACAO,
    ]) {
      const moved = await transitionStatus({
        testApp,
        session: adminTenantA,
        csrfHeaders,
        ncId,
        status,
      });
      expect(moved.status).toBe(200);
    }

    const fillRes = await testApp
      .request()
      .patch(`/nonconformities/${ncId}`)
      .set(testApp.authHeaders(adminTenantA))
      .set(csrfHeaders)
      .send({
        acao_definitiva_descricao:
          'Instalação de guarda de proteção na máquina',
        acao_definitiva_responsavel: 'Técnico de Manutenção',
        acao_definitiva_prazo: '2026-04-01',
        verificacao_resultado: 'Sim',
        verificacao_data: '2026-04-02',
        verificacao_responsavel: 'Técnico SST',
        assinatura_responsavel_area: 'Supervisor de turno',
        assinatura_tecnico_auditor: 'Técnico SST',
      });
    expect(fillRes.status).toBe(200);

    const withoutEvidence = await transitionStatus({
      testApp,
      session: adminTenantA,
      csrfHeaders,
      ncId,
      status: NcStatus.ENCERRADA,
    });
    expect(withoutEvidence.status).toBe(422);
    expect((withoutEvidence.body as { message?: string }).message).toBe(
      'Não é possível encerrar a não conformidade. Preencha: evidências da verificação de eficácia.',
    );

    // A assinatura atesta o encerramento: com as duas assinaturas gravadas a
    // NC fica imutável, então a evidência que falta não pode mais ser
    // incluída nesta revisão. O teste 003 cobre o encerramento completo.
    const rows: Array<{ status?: string; closed_at?: string | null }> =
      await testApp.setupQuery(
        `
          SELECT status, closed_at
          FROM nonconformities
          WHERE id = $1
        `,
        [ncId],
      );
    expect(rows[0]?.status).toBe(NcStatus.AGUARDANDO_VALIDACAO);
    expect(rows[0]?.closed_at).toBeNull();
  });
});
