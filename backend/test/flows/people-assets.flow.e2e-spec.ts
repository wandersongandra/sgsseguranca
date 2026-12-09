import { Role } from '../../src/modules/auth/enums/roles.enum';
import {
  attachFinalPdfAndValidate,
  dateIn,
  describeFlows,
  downloadFinalPdf,
  expectRenderedPdf,
  PDF_MINIMAL,
  SIGNATURE_DATA_URL,
  today,
  useFlowKit,
} from './flow-kit';

type IdBody = { id: string; status?: string };

describeFlows(
  'Fluxos — EPI, treinamento, exame ocupacional e catálogos',
  () => {
    const kit = useFlowKit('pessoas-ativos');

    describe('EPI — catálogo e ficha de entrega', () => {
      let epiId: string;
      let assignmentId: string;

      it('cadastra o EPI no catálogo', async () => {
        const created = await kit.actors.admin.post<IdBody>('/epis', {
          expect: 201,
          kind: 'issue',
          document: 'EPI (catálogo)',
          body: {
            nome: 'Luva de vaqueta sintética',
            ca: '12345',
            validade_ca: dateIn(365),
            quantidade_estoque: 50,
          },
        });
        epiId = created.body.id;
      });

      it('entrega o EPI com assinatura do trabalhador', async () => {
        const created = await kit.actors.tst.post<IdBody>('/epi-assignments', {
          expect: 201,
          kind: 'issue',
          document: 'Ficha de EPI',
          body: {
            epi_id: epiId,
            user_id: kit.user(Role.TRABALHADOR).id,
            site_id: kit.tenant().siteId,
            quantidade: 2,
            assinatura_entrega: {
              signature_data: SIGNATURE_DATA_URL,
              signature_type: 'drawn',
            },
          },
        });
        assignmentId = created.body.id;
      });

      it('gera o PDF final da ficha e repete a chamada sem nova emissão', async () => {
        const generated = await kit.actors.tst.post<{ generated?: boolean }>(
          `/epi-assignments/${assignmentId}/generate-final-pdf`,
          {
            expect: [200, 201],
            kind: 'issue',
            document: 'Ficha de EPI (PDF final)',
            body: {},
          },
        );
        expect(generated.body.generated).not.toBe(false);
        const pdf = await downloadFinalPdf(kit, kit.actors.tst, {
          accessPath: `/epi-assignments/${assignmentId}/pdf`,
          document: 'Ficha de EPI',
        });
        await expectRenderedPdf(pdf);
        const repeated = await kit.actors.tst.post<{ generated?: boolean }>(
          `/epi-assignments/${assignmentId}/generate-final-pdf`,
          { expect: [200, 201], kind: 'read', body: {} },
        );
        expect(repeated.body.generated).toBe(false);
        await kit.actors.tst.get('/epi-assignments/summary', { expect: 200 });
      });

      // ACHADO (decisão do responsável): a entrega exige assinatura e a ficha
      // assinada fica imutável, então devolução e substituição respondem 409
      // sempre, embora a máquina de estados preveja ENTREGUE → DEVOLVIDO e
      // SUBSTITUÍDO. Este passo documenta o comportamento atual; quando a
      // regra mudar, ele falha e deve passar a exigir 200/201.
      it('ACHADO: ficha assinada recusa devolução e substituição (409)', async () => {
        await kit.actors.tst.post(`/epi-assignments/${assignmentId}/return`, {
          expect: 409,
          kind: 'deny',
          body: {
            motivo_devolucao: 'Fim do contrato sintético',
            assinatura_devolucao: {
              signature_data: SIGNATURE_DATA_URL,
              signature_type: 'drawn',
            },
          },
        });
        await kit.actors.tst.post(`/epi-assignments/${assignmentId}/replace`, {
          expect: 409,
          kind: 'deny',
          body: { motivo_substituicao: 'Desgaste por uso normal' },
        });
      });
    });

    describe('Treinamento', () => {
      let trainingId: string;

      it('registra o treinamento obrigatório do trabalhador', async () => {
        const created = await kit.actors.tst.post<IdBody>('/trainings', {
          expect: 201,
          kind: 'issue',
          document: 'Treinamento',
          body: {
            nome: 'NR-35 Trabalho em Altura',
            nr_codigo: 'NR-35',
            carga_horaria: 8,
            data_conclusao: today(),
            data_vencimento: dateIn(730),
            user_id: kit.user(Role.TRABALHADOR).id,
            obrigatorio_para_funcao: true,
            bloqueia_operacao_quando_vencido: true,
          },
        });
        trainingId = created.body.id;
      });

      it('emite o certificado e valida no portal público', async () => {
        await attachFinalPdfAndValidate(kit, kit.actors.tst, {
          base: '/trainings',
          id: trainingId,
          document: 'Treinamento',
          uploadPath: `/trainings/${trainingId}/pdf/file`,
        });
      });

      it('consulta conformidade e vencimentos', async () => {
        await kit.actors.tst.get(
          `/trainings/compliance/user/${kit.user(Role.TRABALHADOR).id}`,
          { expect: 200 },
        );
        await kit.actors.tst.get('/trainings/expiry/summary', { expect: 200 });
        await kit.actors.tst.get('/trainings/compliance/blocking-users', {
          expect: 200,
        });
      });
    });

    describe('Exame ocupacional', () => {
      it('registra o ASO e protege o dado de saúde', async () => {
        const created = await kit.actors.tst.post<IdBody>('/medical-exams', {
          expect: 201,
          kind: 'issue',
          document: 'Exame ocupacional',
          body: {
            tipo_exame: 'periodico',
            resultado: 'apto',
            data_realizacao: today(),
            data_vencimento: dateIn(365),
            user_id: kit.user(Role.TRABALHADOR).id,
            medico_responsavel: 'Dra. Sintética',
            crm_medico: '000000-MG',
          },
        });
        await kit.actors.worker.get('/medical-exams', {
          expect: 403,
          kind: 'deny',
        });
        await kit.actors.adminB.get(`/medical-exams/${created.body.id}`, {
          expect: [403, 404],
          kind: 'deny',
        });
        await kit.actors.tst.get('/medical-exams/expiry/summary', {
          expect: 200,
        });
      });
    });

    describe('Ordem de serviço, despesas, atividades e riscos', () => {
      it('emite a ordem de serviço e a conclui', async () => {
        const created = await kit.actors.tst.post<IdBody>('/service-orders', {
          expect: 201,
          kind: 'issue',
          document: 'Ordem de serviço',
          body: {
            titulo: 'OS sintética de soldagem',
            descricao_atividades: 'Soldagem de suportes de tubulação',
            data_emissao: today(),
            site_id: kit.tenant().siteId,
            responsavel_id: kit.user(Role.TST).id,
            riscos_identificados: [
              {
                risco: 'Radiação não ionizante',
                medida_controle: 'Máscara de solda',
              },
            ],
            epis_necessarios: [{ nome: 'Máscara de solda', ca: '54321' }],
          },
        });
        const done = await kit.actors.tst.patch<IdBody>(
          `/service-orders/${created.body.id}/status`,
          { expect: 200, kind: 'transition', body: { status: 'concluido' } },
        );
        expect(done.body.status).toBe('concluido');
      });

      it('presta contas de despesas e fecha o relatório', async () => {
        const report = await kit.actors.admin.post<IdBody>(
          '/expenses/reports',
          {
            expect: 201,
            kind: 'issue',
            document: 'Relatório de despesas',
            body: {
              period_start: dateIn(-7),
              period_end: today(),
              site_id: kit.tenant().siteId,
              responsible_id: kit.user(Role.TST).id,
            },
          },
        );
        const reportId = report.body.id;
        await kit.actors.admin.post(`/expenses/reports/${reportId}/advances`, {
          expect: 201,
          kind: 'transition',
          body: { amount: 500, advance_date: dateIn(-7), method: 'pix' },
        });
        await kit.actors.admin.post(`/expenses/reports/${reportId}/items`, {
          expect: 400,
          kind: 'deny',
          body: {
            category: 'alimentacao',
            amount: 42.5,
            expense_date: dateIn(-2),
            description: 'Refeição sem comprovante',
          },
        });
        await kit.actors.admin.post(`/expenses/reports/${reportId}/items`, {
          expect: 201,
          kind: 'transition',
          fields: {
            category: 'alimentacao',
            amount: '42.5',
            expense_date: dateIn(-2),
            description: 'Refeição em campo',
          },
          attach: [
            {
              field: 'file',
              buffer: PDF_MINIMAL,
              filename: 'comprovante.pdf',
              contentType: 'application/pdf',
            },
          ],
        });
        await kit.actors.admin.post(`/expenses/reports/${reportId}/close`, {
          expect: [200, 201],
          kind: 'transition',
          body: {},
        });
        await kit.actors.admin.get(`/expenses/reports/${reportId}/export`, {
          expect: 200,
        });
      });

      it('mantém atividades e riscos do catálogo', async () => {
        const activity = await kit.actors.admin.post<IdBody>('/activities', {
          expect: 201,
          kind: 'issue',
          document: 'Atividade (catálogo)',
          body: {
            nome: 'Pintura industrial',
            descricao: 'Pintura com pistola',
          },
        });
        await kit.actors.admin.patch(`/activities/${activity.body.id}`, {
          expect: 200,
          kind: 'transition',
          body: { descricao: 'Pintura com pistola airless' },
        });
        const risk = await kit.actors.admin.post<IdBody>('/risks', {
          expect: 201,
          kind: 'issue',
          document: 'Risco (catálogo)',
          body: {
            nome: 'Vapores orgânicos',
            categoria: 'Químico',
            medidas_controle: 'Respirador com filtro químico',
          },
        });
        await kit.actors.admin.delete(`/activities/${activity.body.id}`, {
          expect: 403,
          kind: 'deny',
        });
        await kit.actors.adminGeral.delete(`/activities/${activity.body.id}`, {
          expect: [200, 204],
          kind: 'transition',
        });
        await kit.actors.adminGeral.delete(`/risks/${risk.body.id}`, {
          expect: [200, 204],
          kind: 'transition',
        });
      });
    });

    it('não registra erro de banco durante os fluxos', () => {
      kit.expectNoQueryErrors();
    });
  },
);
