import { Role } from '../../src/modules/auth/enums/roles.enum';
import { Site } from '../../src/modules/sites/entities/site.entity';
import { User } from '../../src/modules/users/entities/user.entity';
import { UserSite } from '../../src/modules/users/entities/user-site.entity';
import { assertTenantOwnedUserReference } from '../../src/shared/tenant/assert-tenant-owned-user-reference';
import { TenantService } from '../../src/shared/tenant/tenant.service';
import { TestApp } from '../helpers/test-app';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

describeE2E('E2E Critical - tenant-owned user references', () => {
  let testApp: TestApp;
  let authHeaders: Record<string, string>;
  let csrfHeaders: Record<string, string>;
  let foreignChecklistId: string;

  beforeAll(async () => {
    testApp = await TestApp.create();
    await testApp.resetDatabase();
    authHeaders = testApp.authHeaders(
      await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantA'),
    );
    csrfHeaders = await testApp.csrfHeaders();
    const tenantBHeaders = testApp.authHeaders(
      await testApp.loginAs(Role.ADMIN_EMPRESA, 'tenantB'),
    );
    const tenantBCsrfHeaders = await testApp.csrfHeaders();
    const foreignInspector = testApp.getUser('tenantB', Role.TST);
    const foreignChecklist = await testApp
      .request()
      .post('/checklists')
      .set(tenantBHeaders)
      .set(tenantBCsrfHeaders)
      .send({
        titulo: 'Synthetic tenant-boundary checklist',
        descricao: 'Synthetic fixture for tenant ownership validation',
        data: '2026-12-07',
        site_id: testApp.getTenant('tenantB').siteId,
        inspetor_id: foreignInspector.id,
        itens: [
          {
            item: 'Synthetic ownership item',
            status: 'sim',
            tipo_resposta: 'sim_nao_na',
          },
        ],
      });
    expectCreated(foreignChecklist);
    foreignChecklistId = String(
      (foreignChecklist.body as { id?: string }).id ?? '',
    );
    expect(foreignChecklistId).not.toBe('');
  });

  afterAll(async () => {
    await testApp.close();
  });

  const expectReferenceRejection = (
    response: { status: number; body: unknown },
    referencedId: string,
  ) => {
    if (response.status !== 403 && response.status !== 404) {
      const body =
        typeof response.body === 'object' && response.body !== null
          ? (response.body as {
              code?: unknown;
              error?: unknown;
              message?: unknown;
            })
          : {};
      const errorParts = [body.code, body.error].filter(
        (value): value is string => typeof value === 'string',
      );
      const messageParts = Array.isArray(body.message)
        ? body.message.filter(
            (value): value is string => typeof value === 'string',
          )
        : typeof body.message === 'string'
          ? [body.message]
          : [];
      const diagnosticText = [...errorParts, ...messageParts]
        .filter((value): value is string => typeof value === 'string')
        .join(' ')
        .toLowerCase();
      const diagnostic = diagnosticText.includes('csrf')
        ? 'csrf'
        : diagnosticText.includes('uuid')
          ? 'dto-uuid-validation'
          : diagnosticText.includes('período') ||
              diagnosticText.includes('period')
            ? 'report-period'
            : diagnosticText.includes('fechada') ||
                diagnosticText.includes('cancelada')
              ? 'report-state'
              : response.status === 400
                ? 'bad-request-unclassified'
                : 'unexpected-http-status';
      throw new Error(
        `Foreign reference rejection returned HTTP ${response.status}; diagnostic=${diagnostic}`,
      );
    }
    expect(JSON.stringify(response.body ?? {})).not.toContain(referencedId);
  };

  const expectCreated = (response: { status: number }) => {
    expect([200, 201]).toContain(response.status);
  };

  const responseField = (
    response: { body: unknown },
    field: string,
  ): unknown => {
    const body = response.body;
    if (typeof body !== 'object' || body === null || !(field in body)) {
      return undefined;
    }
    return (body as Record<string, unknown>)[field];
  };

  const createExpenseReport = (responsibleId: string) =>
    testApp
      .request()
      .post('/expenses/reports')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        period_start: '2026-12-01',
        period_end: '2026-12-31',
        site_id: testApp.getTenant('tenantA').siteId,
        responsible_id: responsibleId,
        notes: 'Synthetic tenant-boundary fixture',
      });

  const createNonconformity = (checklistId?: string) =>
    testApp
      .request()
      .post('/nonconformities')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        codigo_nc: `NC-N3-${Date.now()}`,
        tipo: 'Operacional',
        data_identificacao: '2026-12-07',
        local_setor_area: 'Área sintética',
        atividade_envolvida: 'Validação de ownership',
        responsavel_area: 'Responsável sintético',
        auditor_responsavel: 'Auditor sintético',
        descricao: 'Synthetic tenant-boundary fixture',
        evidencia_observada: 'Synthetic evidence',
        condicao_insegura: 'Synthetic condition',
        requisito_nr: 'NR-12',
        requisito_item: '12.1',
        risco_perigo: 'Synthetic hazard',
        risco_associado: 'Synthetic risk',
        risco_nivel: 'Baixo',
        status: 'ABERTA',
        site_id: testApp.getTenant('tenantA').siteId,
        ...(checklistId ? { checklist_id: checklistId } : {}),
      });

  const createDds = (facilitatorId: string) =>
    testApp
      .request()
      .post('/dds')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        tema: 'DDS ownership check',
        data: '2026-12-07',
        site_id: testApp.getTenant('tenantA').siteId,
        facilitador_id: facilitatorId,
      });

  const createPt = (responsibleId: string) =>
    testApp
      .request()
      .post('/pts')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        numero: `PT-N3-${Date.now()}`,
        titulo: 'PT ownership check',
        data_hora_inicio: '2026-12-07T10:00:00.000Z',
        data_hora_fim: '2026-12-07T11:00:00.000Z',
        site_id: testApp.getTenant('tenantA').siteId,
        responsavel_id: responsibleId,
      });

  const createRdo = (responsibleId: string) =>
    testApp
      .request()
      .post('/rdos')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        data: '2026-12-07T10:00:00.000Z',
        site_id: testApp.getTenant('tenantA').siteId,
        responsavel_id: responsibleId,
      });

  it('accepts an authorized secondary site link and rejects another company', async () => {
    const tenantA = testApp.getTenant('tenantA');
    const tenantBUser = testApp.getUser('tenantB', Role.TST);
    const tenantService = testApp.app.get(TenantService);

    await tenantService.run(
      {
        companyId: tenantA.companyId,
        isSuperAdmin: false,
        siteScope: 'all',
      },
      async () => {
        const secondarySite = await testApp.dataSource.getRepository(Site).save(
          testApp.dataSource.getRepository(Site).create({
            nome: 'Synthetic secondary assignment site',
            company_id: tenantA.companyId,
          }),
        );
        const tenantAUser = testApp.getUser('tenantA', Role.TST);

        await testApp.dataSource.getRepository(UserSite).save(
          testApp.dataSource.getRepository(UserSite).create({
            company_id: tenantA.companyId,
            user_id: tenantAUser.id,
            site_id: secondarySite.id,
          }),
        );

        await expect(
          assertTenantOwnedUserReference(
            testApp.dataSource.getRepository(User),
            tenantAUser.id,
            {
              companyId: tenantA.companyId,
              hasCompanyWideAccess: false,
              siteIds: [secondarySite.id],
            },
          ),
        ).resolves.toMatchObject({ id: tenantAUser.id });

        await expect(
          assertTenantOwnedUserReference(
            testApp.dataSource.getRepository(User),
            tenantBUser.id,
            {
              companyId: tenantA.companyId,
              hasCompanyWideAccess: false,
              siteIds: [secondarySite.id],
            },
          ),
        ).rejects.toThrow('Referência não encontrada.');
      },
    );
  });

  it('rejects foreign responsible users when creating service orders', async () => {
    const foreignUser = testApp.getUser('tenantB', Role.TST);
    const response = await testApp
      .request()
      .post('/service-orders')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        titulo: 'OS ownership check',
        descricao_atividades: 'Synthetic tenant-boundary fixture',
        data_emissao: '2026-12-07',
        site_id: testApp.getTenant('tenantA').siteId,
        responsavel_id: foreignUser.id,
      });

    expectReferenceRejection(response, foreignUser.id);
  });

  it('rejects foreign responsible users when updating service orders', async () => {
    const tenantAUser = testApp.getUser('tenantA', Role.TST);
    const foreignUser = testApp.getUser('tenantB', Role.TST);
    const created = await testApp
      .request()
      .post('/service-orders')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        titulo: 'OS update ownership check',
        descricao_atividades: 'Synthetic tenant-boundary fixture',
        data_emissao: '2026-12-07',
        site_id: testApp.getTenant('tenantA').siteId,
        responsavel_id: tenantAUser.id,
      });
    expectCreated(created);

    const orderId = String((created.body as { id?: string }).id ?? '');
    expect(orderId).not.toBe('');
    const updated = await testApp
      .request()
      .patch(`/service-orders/${orderId}`)
      .set(authHeaders)
      .set(csrfHeaders)
      .send({ responsavel_id: foreignUser.id });

    expectReferenceRejection(updated, foreignUser.id);
    const unchanged = await testApp
      .request()
      .get(`/service-orders/${orderId}`)
      .set(authHeaders);
    expect(unchanged.status).toBe(200);
    expect(responseField(unchanged, 'responsavel_id')).toBe(tenantAUser.id);
  });

  it('rejects foreign users when creating medical exams', async () => {
    const foreignUser = testApp.getUser('tenantB', Role.TST);
    const response = await testApp
      .request()
      .post('/medical-exams')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        tipo_exame: 'admissional',
        resultado: 'apto',
        data_realizacao: '2026-12-07',
        user_id: foreignUser.id,
      });

    expectReferenceRejection(response, foreignUser.id);
  });

  it('rejects foreign users when updating medical exams', async () => {
    const tenantAUser = testApp.getUser('tenantA', Role.TST);
    const foreignUser = testApp.getUser('tenantB', Role.TST);
    const created = await testApp
      .request()
      .post('/medical-exams')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        tipo_exame: 'admissional',
        resultado: 'apto',
        data_realizacao: '2026-12-07',
        user_id: tenantAUser.id,
      });
    expectCreated(created);

    const examId = String((created.body as { id?: string }).id ?? '');
    expect(examId).not.toBe('');
    const updated = await testApp
      .request()
      .patch(`/medical-exams/${examId}`)
      .set(authHeaders)
      .set(csrfHeaders)
      .send({ user_id: foreignUser.id });

    expectReferenceRejection(updated, foreignUser.id);
    const unchanged = await testApp
      .request()
      .get(`/medical-exams/${examId}`)
      .set(authHeaders);
    expect(unchanged.status).toBe(200);
    expect(responseField(unchanged, 'user_id')).toBe(tenantAUser.id);
  });

  it('rejects foreign users when creating trainings', async () => {
    const foreignUser = testApp.getUser('tenantB', Role.TST);
    const response = await testApp
      .request()
      .post('/trainings')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        nome: 'Treinamento ownership check',
        data_conclusao: '2026-01-01',
        data_vencimento: '2027-01-01',
        user_id: foreignUser.id,
      });

    expectReferenceRejection(response, foreignUser.id);
  });

  it('rejects foreign users when updating trainings', async () => {
    const tenantAUser = testApp.getUser('tenantA', Role.TST);
    const foreignUser = testApp.getUser('tenantB', Role.TST);
    const created = await testApp
      .request()
      .post('/trainings')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        nome: 'Treinamento update ownership check',
        data_conclusao: '2026-01-01',
        data_vencimento: '2027-01-01',
        user_id: tenantAUser.id,
      });
    expectCreated(created);

    const trainingId = String((created.body as { id?: string }).id ?? '');
    expect(trainingId).not.toBe('');
    const updated = await testApp
      .request()
      .patch(`/trainings/${trainingId}`)
      .set(authHeaders)
      .set(csrfHeaders)
      .send({ user_id: foreignUser.id });

    expectReferenceRejection(updated, foreignUser.id);
    const unchanged = await testApp
      .request()
      .get(`/trainings/${trainingId}`)
      .set(authHeaders);
    expect(unchanged.status).toBe(200);
    expect(responseField(unchanged, 'user_id')).toBe(tenantAUser.id);
  });

  it('rejects foreign responsible users when creating expense reports', async () => {
    const foreignUser = testApp.getUser('tenantB', Role.TST);

    const response = await createExpenseReport(foreignUser.id);

    expectReferenceRejection(response, foreignUser.id);
  });

  it('rejects foreign workers when creating CAT records', async () => {
    const foreignUser = testApp.getUser('tenantB', Role.TST);
    const response = await testApp
      .request()
      .post('/cats')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        data_ocorrencia: '2026-12-07T10:00:00.000Z',
        descricao: 'Synthetic tenant-boundary fixture',
        site_id: testApp.getTenant('tenantA').siteId,
        worker_id: foreignUser.id,
      });

    expectReferenceRejection(response, foreignUser.id);
  });

  it('rejects foreign workers when updating CAT records', async () => {
    const tenantAUser = testApp.getUser('tenantA', Role.TST);
    const foreignUser = testApp.getUser('tenantB', Role.TST);
    const created = await testApp
      .request()
      .post('/cats')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        data_ocorrencia: '2026-12-07T10:00:00.000Z',
        descricao: 'Synthetic tenant-boundary fixture',
        site_id: testApp.getTenant('tenantA').siteId,
        worker_id: tenantAUser.id,
      });
    expectCreated(created);

    const catId = String((created.body as { id?: string }).id ?? '');
    expect(catId).not.toBe('');
    const updated = await testApp
      .request()
      .patch(`/cats/${catId}`)
      .set(authHeaders)
      .set(csrfHeaders)
      .send({ worker_id: foreignUser.id });

    expectReferenceRejection(updated, foreignUser.id);
    const unchanged = await testApp
      .request()
      .get(`/cats/${catId}`)
      .set(authHeaders);
    expect(unchanged.status).toBe(200);
    expect(responseField(unchanged, 'worker_id')).toBe(tenantAUser.id);
  });

  it('rejects foreign users when creating EPI assignments', async () => {
    const foreignUser = testApp.getUser('tenantB', Role.TST);
    const epi = await testApp
      .request()
      .post('/epis')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({ nome: 'Synthetic tenant-boundary EPI' });
    expectCreated(epi);

    const epiId = String((epi.body as { id?: string }).id ?? '');
    expect(epiId).not.toBe('');
    const response = await testApp
      .request()
      .post('/epi-assignments')
      .set(authHeaders)
      .set(csrfHeaders)
      .send({
        epi_id: epiId,
        user_id: foreignUser.id,
        site_id: testApp.getTenant('tenantA').siteId,
        assinatura_entrega: {
          signature_data: 'data:image/png;base64,c3ludGhldGlj',
          signature_type: 'drawn',
          signer_name: 'Synthetic User',
        },
      });

    expectReferenceRejection(response, foreignUser.id);
  });

  it('rejects a foreign checklist when creating a nonconformity', async () => {
    const response = await createNonconformity(foreignChecklistId);

    expectReferenceRejection(response, foreignChecklistId);
  });

  it('rejects a foreign checklist when updating a nonconformity', async () => {
    const created = await createNonconformity();
    expectCreated(created);

    const nonconformityId = String((created.body as { id?: string }).id ?? '');
    expect(nonconformityId).not.toBe('');
    const updated = await testApp
      .request()
      .patch(`/nonconformities/${nonconformityId}`)
      .set(authHeaders)
      .set(csrfHeaders)
      .send({ checklist_id: foreignChecklistId });

    expectReferenceRejection(updated, foreignChecklistId);
    const unchanged = await testApp
      .request()
      .get(`/nonconformities/${nonconformityId}`)
      .set(authHeaders);
    expect(unchanged.status).toBe(200);
    expect(responseField(unchanged, 'checklist_id')).not.toBe(
      foreignChecklistId,
    );
  });

  it('rejects foreign responsible users when updating expense reports', async () => {
    const tenantAUser = testApp.getUser('tenantA', Role.TST);
    const foreignUser = testApp.getUser('tenantB', Role.TST);
    const created = await createExpenseReport(tenantAUser.id);
    expectCreated(created);

    const reportId = String((created.body as { id?: string }).id ?? '');
    expect(reportId).not.toBe('');
    const updated = await testApp
      .request()
      .patch(`/expenses/reports/${reportId}`)
      .set(authHeaders)
      .set(csrfHeaders)
      .send({ responsible_id: foreignUser.id });

    expectReferenceRejection(updated, foreignUser.id);
    const unchanged = await testApp
      .request()
      .get(`/expenses/reports/${reportId}`)
      .set(authHeaders);
    expect(unchanged.status).toBe(200);
    expect(responseField(unchanged, 'responsible_id')).toBe(tenantAUser.id);
  });

  it('rejects foreign DDS facilitators on create and update', async () => {
    const tenantAUser = testApp.getUser('tenantA', Role.TST);
    const foreignUser = testApp.getUser('tenantB', Role.TST);

    const rejectedCreate = await createDds(foreignUser.id);
    expectReferenceRejection(rejectedCreate, foreignUser.id);

    const created = await createDds(tenantAUser.id);
    expectCreated(created);
    const ddsId = String((created.body as { id?: string }).id ?? '');
    expect(ddsId).not.toBe('');
    const rejectedUpdate = await testApp
      .request()
      .patch(`/dds/${ddsId}`)
      .set(authHeaders)
      .set(csrfHeaders)
      .send({ facilitador_id: foreignUser.id });

    expectReferenceRejection(rejectedUpdate, foreignUser.id);
    const unchanged = await testApp
      .request()
      .get(`/dds/${ddsId}`)
      .set(authHeaders);
    expect(unchanged.status).toBe(200);
    expect(responseField(unchanged, 'facilitador_id')).toBe(tenantAUser.id);
  });

  it('rejects foreign PT responsible users on create and update', async () => {
    const tenantAUser = testApp.getUser('tenantA', Role.TST);
    const foreignUser = testApp.getUser('tenantB', Role.TST);

    const rejectedCreate = await createPt(foreignUser.id);
    expectReferenceRejection(rejectedCreate, foreignUser.id);

    const created = await createPt(tenantAUser.id);
    expectCreated(created);
    const ptId = String((created.body as { id?: string }).id ?? '');
    expect(ptId).not.toBe('');
    const rejectedUpdate = await testApp
      .request()
      .patch(`/pts/${ptId}`)
      .set(authHeaders)
      .set(csrfHeaders)
      .send({ responsavel_id: foreignUser.id });

    expectReferenceRejection(rejectedUpdate, foreignUser.id);
    const unchanged = await testApp
      .request()
      .get(`/pts/${ptId}`)
      .set(authHeaders);
    expect(unchanged.status).toBe(200);
    expect(responseField(unchanged, 'responsavel_id')).toBe(tenantAUser.id);
  });

  it('rejects foreign RDO responsible users on create and update', async () => {
    const tenantAUser = testApp.getUser('tenantA', Role.TST);
    const foreignUser = testApp.getUser('tenantB', Role.TST);

    const rejectedCreate = await createRdo(foreignUser.id);
    expectReferenceRejection(rejectedCreate, foreignUser.id);

    const created = await createRdo(tenantAUser.id);
    expectCreated(created);
    const rdoId = String((created.body as { id?: string }).id ?? '');
    expect(rdoId).not.toBe('');
    const rejectedUpdate = await testApp
      .request()
      .patch(`/rdos/${rdoId}`)
      .set(authHeaders)
      .set(csrfHeaders)
      .send({ responsavel_id: foreignUser.id });

    expectReferenceRejection(rejectedUpdate, foreignUser.id);
    const unchanged = await testApp
      .request()
      .get(`/rdos/${rdoId}`)
      .set(authHeaders);
    expect(unchanged.status).toBe(200);
    expect(responseField(unchanged, 'responsavel_id')).toBe(tenantAUser.id);
  });
});
