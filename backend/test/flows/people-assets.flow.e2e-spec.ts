import { PDFDocument } from 'pdf-lib';
import { PDFParse } from 'pdf-parse';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { DossiersService } from '../../src/modules/dossiers/dossiers.service';
import {
  attachFinalPdfAndValidate,
  capturePdfGalleryArtifact,
  dateIn,
  describeFlows,
  downloadFinalPdf,
  expectPrintedValidationUrlValid,
  expectRenderedPdf,
  expectStoredForYears,
  extractPrintedValidationTarget,
  type FlowActor,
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
        const emissionStartedAt = Date.now();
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
          gallery: {
            filename: 'ficha-epi-final-assinada.pdf',
            endpoint:
              'POST /epi-assignments/:id/generate-final-pdf → GET /epi-assignments/:id/pdf',
            elapsedMs: Date.now() - emissionStartedAt,
          },
        });
        await expectRenderedPdf(pdf);
        await expectPrintedValidationUrlValid(kit, pdf, {
          document: 'Ficha de EPI',
        });
        const repeated = await kit.actors.tst.post<{ generated?: boolean }>(
          `/epi-assignments/${assignmentId}/generate-final-pdf`,
          { expect: [200, 201], kind: 'read', body: {} },
        );
        expect(repeated.body.generated).toBe(false);
        await kit.actors.tst.get('/epi-assignments/summary', { expect: 200 });
      });

      // A ficha comprova a troca de EPI declarada no PPP, guardado por 20 anos.
      it('guarda a ficha de EPI por 20 anos', async () => {
        await expectStoredForYears(kit, {
          module: 'epi',
          entityId: assignmentId,
          years: 20,
        });
      });

      // Decisão do responsável: devolução e substituição são eventos novos,
      // aceitos também na ficha assinada e com PDF final, sem mexer na entrega.
      it('registra a devolução assinada na ficha com PDF final, sem mexer na entrega', async () => {
        const returned = await kit.actors.tst.post<{
          status?: string;
          devolvido_em?: string | null;
          motivo_devolucao?: string | null;
          observacoes?: string | null;
          pdf_file_key?: string | null;
          assinatura_entrega?: { signature_hash?: string } | null;
          assinatura_devolucao?: { signature_hash?: string } | null;
        }>(`/epi-assignments/${assignmentId}/return`, {
          expect: [200, 201],
          kind: 'transition',
          body: {
            motivo_devolucao: 'Fim do contrato sintético',
            assinatura_devolucao: {
              signature_data: SIGNATURE_DATA_URL,
              signature_type: 'drawn',
            },
          },
        });
        expect(returned.body.status).toBe('devolvido');
        expect(returned.body.devolvido_em).toBeTruthy();
        expect(returned.body.motivo_devolucao).toBe(
          'Fim do contrato sintético',
        );
        expect(returned.body.pdf_file_key).toBeTruthy();
        expect(returned.body.assinatura_entrega?.signature_hash).toBeTruthy();
        expect(returned.body.assinatura_devolucao?.signature_hash).toBeTruthy();

        // O PDF emitido na entrega continua o mesmo e acessível.
        const pdf = await downloadFinalPdf(kit, kit.actors.tst, {
          accessPath: `/epi-assignments/${assignmentId}/pdf`,
          document: 'Ficha de EPI',
          gallery: {
            filename: 'ficha-epi-com-devolucao.pdf',
            endpoint:
              'POST /epi-assignments/:id/return → GET /epi-assignments/:id/pdf (PDF original imutável)',
            elapsedMs: 0,
          },
        });
        await expectRenderedPdf(pdf);
        await expectPrintedValidationUrlValid(kit, pdf, {
          document: 'Ficha de EPI (com devolução)',
        });

        // Ficha já devolvida não recebe nova substituição.
        await kit.actors.tst.post(`/epi-assignments/${assignmentId}/replace`, {
          expect: 400,
          kind: 'deny',
          body: { motivo_substituicao: 'Desgaste por uso normal' },
        });
      });

      it('emite ficha de EPI assinada por PIN (hmac)', async () => {
        const pinAssignment = await kit.actors.tst.post<IdBody>(
          '/epi-assignments',
          {
            expect: 201,
            kind: 'issue',
            document: 'Ficha de EPI (PIN)',
            body: {
              epi_id: epiId,
              user_id: kit.user(Role.TRABALHADOR).id,
              site_id: kit.tenant().siteId,
              quantidade: 1,
              observacoes: 'Entrega confirmada por PIN eletrônico.',
              assinatura_entrega: {
                signature_data: 'a1b2c3d4'.repeat(8),
                signature_type: 'hmac',
              },
            },
          },
        );
        const pinAssignmentId = pinAssignment.body.id;

        const startedAt = Date.now();
        await kit.actors.tst.post<{ generated?: boolean }>(
          `/epi-assignments/${pinAssignmentId}/generate-final-pdf`,
          {
            expect: [200, 201],
            kind: 'issue',
            document: 'Ficha de EPI PIN (PDF final)',
            body: {},
          },
        );
        const pinPdf = await downloadFinalPdf(kit, kit.actors.tst, {
          accessPath: `/epi-assignments/${pinAssignmentId}/pdf`,
          document: 'Ficha de EPI (PIN)',
          gallery: {
            filename: 'ficha-epi-pin-api.pdf',
            endpoint:
              'POST /epi-assignments/:id/generate-final-pdf (assinatura PIN hmac)',
            elapsedMs: Date.now() - startedAt,
          },
        });
        await expectRenderedPdf(pinPdf);
        await expectPrintedValidationUrlValid(kit, pinPdf, {
          document: 'Ficha de EPI (PIN)',
        });
      });
    });

    describe('Treinamento', () => {
      let trainingId: string;

      it('registra o treinamento obrigatório do trabalhador (sem exigir assinatura) e relata pendências NR-1', async () => {
        const created = await kit.actors.tst.post<
          IdBody & {
            user?: { id: string; nome?: string };
            certificate_readiness?: {
              eligibleForCertificate: boolean;
              missingFields: string[];
              documentTitle: string;
              notice: string | null;
            };
          }
        >('/trainings', {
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

        expect(created.body.certificate_readiness).toMatchObject({
          eligibleForCertificate: false,
          documentTitle: 'COMPROVANTE DE TREINAMENTO',
        });
        expect(created.body.certificate_readiness?.missingFields).not.toContain(
          'Nome do trabalhador',
        );

        const loaded = await kit.actors.tst.get<{
          certificate_readiness: {
            eligibleForCertificate: boolean;
            missingFields: string[];
            documentTitle: string;
            notice: string | null;
          };
        }>(`/trainings/${trainingId}`, { expect: 200 });

        expect(loaded.body.certificate_readiness).toMatchObject({
          eligibleForCertificate: false,
          documentTitle: 'COMPROVANTE DE TREINAMENTO',
          notice:
            'Comprovante interno. Não substitui o certificado da NR-1 (1.7.1.1).',
        });
        expect(loaded.body.certificate_readiness.missingFields).not.toContain(
          'Nome do trabalhador',
        );
        expect(loaded.body.certificate_readiness.missingFields).toEqual(
          expect.arrayContaining([
            'Assinatura do trabalhador',
            'Conteúdo programático',
            'Local de realização',
            'Nome e qualificação dos instrutores',
            'Assinatura do responsável técnico',
          ]),
        );
      });

      it('recusa rota genérica de assinatura para TRAINING e assina via PUT /trainings/:id/signatures', async () => {
        await kit.actors.tst.post('/signatures', {
          expect: 400,
          kind: 'deny',
          body: {
            document_id: trainingId,
            document_type: 'TRAINING',
            user_id: kit.user(Role.TRABALHADOR).id,
            signature_data: SIGNATURE_DATA_URL,
            type: 'drawn',
          },
        });

        await kit.actors.tst.put(`/trainings/${trainingId}/signatures`, {
          expect: 403,
          kind: 'deny',
          body: {
            signatures: [
              {
                user_id: kit.user(Role.ADMIN_EMPRESA).id,
                signature_data: SIGNATURE_DATA_URL,
                type: 'drawn',
              },
            ],
          },
        });

        // Troca trabalhador (PATCH) e define responsável técnico A: não acusa falta de "Nome do trabalhador"
        const switchedWorkerAndTechA = await kit.actors.tst.patch<{
          user_id: string;
          responsavel_tecnico_id: string | null;
          certificate_readiness?: { missingFields: string[] };
        }>(`/trainings/${trainingId}`, {
          expect: 200,
          kind: 'transition',
          body: {
            user_id: kit.user(Role.TST).id,
            responsavel_tecnico_id: kit.user(Role.ADMIN_EMPRESA).id,
          },
        });
        expect(switchedWorkerAndTechA.body.responsavel_tecnico_id).toBe(
          kit.user(Role.ADMIN_EMPRESA).id,
        );
        expect(
          switchedWorkerAndTechA.body.certificate_readiness?.missingFields,
        ).not.toContain('Nome do trabalhador');

        // Volta o trabalhador para o colaborador e troca o responsável técnico de A -> B
        const patchedToTechB = await kit.actors.tst.patch<{
          user_id: string;
          responsavel_tecnico_id: string | null;
          responsavel_tecnico?: { id: string } | null;
          certificate_readiness?: { missingFields: string[] };
        }>(`/trainings/${trainingId}`, {
          expect: 200,
          kind: 'transition',
          body: {
            user_id: kit.user(Role.TRABALHADOR).id,
            conteudo_programatico:
              'Normas NR-35, análise de risco, EPIs e resgate em altura.',
            local_realizacao: 'Centro de Treinamento — Obra A',
            instrutores: [
              {
                nome: 'Instrutor Sintético',
                qualificacao: 'Engenheiro SST · CREA 0001',
              },
            ],
            responsavel_tecnico_id: kit.user(Role.TST).id,
          },
        });
        expect(patchedToTechB.body.responsavel_tecnico_id).toBe(
          kit.user(Role.TST).id,
        );
        expect(patchedToTechB.body.responsavel_tecnico?.id).toBe(
          kit.user(Role.TST).id,
        );
        expect(
          patchedToTechB.body.certificate_readiness?.missingFields,
        ).not.toContain('Nome do trabalhador');

        // Limite de tamanho de assinatura na API: recusa 400.001 e aceita 150.000 caracteres
        await kit.actors.tst.put(`/trainings/${trainingId}/signatures`, {
          expect: 400,
          kind: 'deny',
          body: {
            signatures: [
              {
                user_id: kit.user(Role.TRABALHADOR).id,
                signature_data: 'A'.repeat(400_001),
                type: 'drawn',
              },
            ],
          },
        });

        const largeRealSignature = `data:image/png;base64,${'A'.repeat(150_000 - 22)}`;
        const signed = await kit.actors.tst.put<{
          entityId: string;
          replaced: number;
          certificate_readiness: {
            eligibleForCertificate: boolean;
            missingFields: string[];
            documentTitle: string;
            notice: string | null;
          };
        }>(`/trainings/${trainingId}/signatures`, {
          expect: 200,
          kind: 'transition',
          body: {
            signatures: [
              {
                user_id: kit.user(Role.TRABALHADOR).id,
                signature_data: largeRealSignature,
                type: 'drawn',
              },
              {
                user_id: kit.user(Role.TST).id,
                signature_data: SIGNATURE_DATA_URL,
                type: 'drawn',
              },
            ],
          },
        });

        expect(signed.body).toMatchObject({
          entityId: trainingId,
          replaced: 2,
          certificate_readiness: {
            eligibleForCertificate: true,
            missingFields: [],
            documentTitle: 'CERTIFICADO DE TREINAMENTO',
            notice: null,
          },
        });

        const listedSigs = await kit.actors.tst.get<
          Array<{ user_id: string; document_type: string }>
        >('/signatures', {
          expect: 200,
          query: { document_id: trainingId, document_type: 'TRAINING' },
        });
        expect(listedSigs.body.map((s) => s.user_id).sort()).toEqual(
          [kit.user(Role.TRABALHADOR).id, kit.user(Role.TST).id].sort(),
        );

        await kit.actors.tst.put(`/trainings/${trainingId}/signatures`, {
          expect: 409,
          kind: 'deny',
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
      });

      it('permite editar auditoria sem reset e exige confirm_signature_reset para alterar campos assinados', async () => {
        await kit.actors.tst.patch(`/trainings/${trainingId}`, {
          expect: 200,
          kind: 'transition',
          body: {
            auditado_por_id: kit.user(Role.TST).id,
            data_auditoria: today(),
            resultado_auditoria: 'Conforme',
            notas_auditoria: 'Conferência documental aprovada.',
          },
        });

        const stillSigned = await kit.actors.tst.get<Array<{ id: string }>>(
          '/signatures',
          {
            expect: 200,
            query: { document_id: trainingId, document_type: 'TRAINING' },
          },
        );
        expect(stillSigned.body).toHaveLength(2);

        const rejected = await kit.actors.tst.patch<{
          error?: { details?: { signatureResetReasons?: string[] } };
        }>(`/trainings/${trainingId}`, {
          expect: 400,
          kind: 'deny',
          body: { local_realizacao: 'Sala B — Obra A' },
        });
        expect(rejected.body.error?.details?.signatureResetReasons).toContain(
          'local_realizacao_changed',
        );

        await kit.actors.tst.patch(`/trainings/${trainingId}`, {
          expect: 200,
          kind: 'transition',
          body: {
            local_realizacao: 'Sala B — Obra A',
            confirm_signature_reset: true,
          },
        });

        const afterReset = await kit.actors.tst.get<Array<{ id: string }>>(
          '/signatures',
          {
            expect: 200,
            query: { document_id: trainingId, document_type: 'TRAINING' },
          },
        );
        expect(afterReset.body).toHaveLength(0);

        await kit.actors.tst.put(`/trainings/${trainingId}/signatures`, {
          expect: 200,
          kind: 'transition',
          body: {
            signatures: [
              {
                user_id: kit.user(Role.TRABALHADOR).id,
                signature_data: SIGNATURE_DATA_URL,
                type: 'drawn',
              },
              {
                user_id: kit.user(Role.TST).id,
                signature_data: SIGNATURE_DATA_URL,
                type: 'drawn',
              },
            ],
          },
        });
      });

      // A tela só oferece "Emitir PDF final" enquanto a lista não traz o arquivo.
      const readListedPdfKey = async (actor: FlowActor) => {
        const list = await actor.get<{
          data: Array<{ id: string; pdf_file_key?: string | null }>;
        }>('/trainings?limit=100', { expect: 200 });
        const listed = list.body.data.find((item) => item.id === trainingId);
        expect(listed).toBeDefined();
        return listed?.pdf_file_key ?? null;
      };

      it('emite o certificado, valida no portal público e bloqueia novas edições ou assinaturas', async () => {
        for (const actor of [kit.actors.admin, kit.actors.tst]) {
          await expect(readListedPdfKey(actor)).resolves.toBeNull();
        }
        await attachFinalPdfAndValidate(kit, kit.actors.tst, {
          base: '/trainings',
          id: trainingId,
          document: 'Treinamento',
          uploadPath: `/trainings/${trainingId}/pdf/file`,
        });
        for (const actor of [kit.actors.admin, kit.actors.tst]) {
          await expect(readListedPdfKey(actor)).resolves.toEqual(
            expect.stringContaining(trainingId),
          );
        }

        await kit.actors.tst.patch(`/trainings/${trainingId}`, {
          expect: 400,
          kind: 'deny',
          body: {
            local_realizacao: 'Alteração pós-PDF',
            confirm_signature_reset: true,
          },
        });
        await kit.actors.tst.put(`/trainings/${trainingId}/signatures`, {
          expect: 409,
          kind: 'deny',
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
      });

      it('guarda o certificado por 20 anos', async () => {
        await expectStoredForYears(kit, {
          module: 'training',
          entityId: trainingId,
          years: 20,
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

    describe('Dossiê do colaborador e da obra', () => {
      it('emite o dossiê do colaborador e o código impresso valida no portal', async () => {
        const userId = kit.user(Role.TRABALHADOR).id;
        await attachFinalPdfAndValidate(kit, kit.actors.admin, {
          base: '/dossiers/employee',
          id: userId,
          document: 'Dossiê do colaborador',
          uploadPath: `/dossiers/employee/${userId}/pdf/file`,
          accessPath: `/dossiers/employee/${userId}/pdf/access`,
        });
      });

      it('emite o dossiê da obra e o código impresso valida no portal', async () => {
        const siteId = kit.tenant().siteId;
        await attachFinalPdfAndValidate(kit, kit.actors.admin, {
          base: '/dossiers/site',
          id: siteId,
          document: 'Dossiê da obra',
          uploadPath: `/dossiers/site/${siteId}/pdf/file`,
          accessPath: `/dossiers/site/${siteId}/pdf/access`,
        });
      });

      it('não entrega código nem token de dossiê a outra empresa', async () => {
        for (const path of [
          `/dossiers/employee/${kit.user(Role.TRABALHADOR).id}`,
          `/dossiers/site/${kit.tenant().siteId}`,
        ]) {
          await kit.actors.adminB.get(`${path}/validation-context`, {
            expect: [403, 404],
            kind: 'deny',
          });
        }
      });

      it('emite o PDF sintético do dossiê do colaborador pelo serviço backend', async () => {
        const startedAt = Date.now();
        const dossier = await kit.runInTenant(
          kit.actors.tst.companyId,
          () =>
            kit
              .getService(DossiersService)
              .generateEmployeeDossier(kit.user(Role.TRABALHADOR).id),
          kit.user(Role.TST).id,
          // O TST é restrito à obra: sem o escopo de obra o serviço recusa
          // com "Contexto de obra nao definido para dossies".
          {
            siteId: kit.tenant().siteId,
            siteIds: [kit.tenant().siteId],
            siteScope: 'single',
          },
        );
        expect(dossier.buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
        const loadedDossierPdf = await PDFDocument.load(dossier.buffer);
        expect(loadedDossierPdf.getPageCount()).toBe(2);
        const dossierParser = new PDFParse({ data: dossier.buffer });
        try {
          const parsedTarget = extractPrintedValidationTarget(
            (await dossierParser.getText()).text,
          );
          expect(parsedTarget?.token).toHaveLength(43);
          expect(parsedTarget?.token).not.toContain('.');
        } finally {
          await dossierParser.destroy();
        }
        await expectPrintedValidationUrlValid(kit, dossier.buffer, {
          document: 'Dossiê do colaborador (backend jsPDF)',
        });
        capturePdfGalleryArtifact(dossier.buffer, {
          document: 'Dossiê do colaborador · backend jsPDF',
          endpoint:
            'DossiersService.generateEmployeeDossier (serviço backend jsPDF)',
          filename: 'dossie-colaborador-backend-api.pdf',
          elapsedMs: Date.now() - startedAt,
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
