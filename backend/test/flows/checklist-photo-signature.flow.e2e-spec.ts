import { Role } from '../../src/modules/auth/enums/roles.enum';
import { ChecklistsService } from '../../src/modules/checklists/checklists.service';
import { TestApp } from '../helpers/test-app';
import {
  attachFinalPdfAndValidate,
  captureGallerySupplement,
  capturePdfGalleryArtifact,
  describeFlows,
  expectPrintedValidationUrlValid,
  galleryPhotoFixture,
  publicValidationCall,
  SIGNATURE_DATA_URL,
  today,
  useFlowKit,
} from './flow-kit';

type IdBody = { id: string; status?: string };
type SignatureBody = { id: string; signature_hash?: string | null };
type PhotographicReportImagesBody = { images?: Array<{ id: string }> };

describeFlows('Fluxos — checklist, relatório fotográfico e assinaturas', () => {
  const kit = useFlowKit('checklist-fotografico-assinaturas');

  describe('Checklist de inspeção', () => {
    let templateId: string;
    let checklistId: string;

    it('cria o modelo de checklist', async () => {
      const template = await kit.actors.admin.post<IdBody>('/checklists', {
        expect: 201,
        kind: 'issue',
        document: 'Checklist (modelo)',
        body: {
          titulo: 'Modelo — inspeção de andaime',
          data: today(),
          is_modelo: true,
          categoria: 'Andaimes',
          itens: [
            {
              item: 'Guarda-corpo instalado em todos os níveis',
              tipo_resposta: 'sim_nao_na',
              obrigatorio: true,
              peso: 1,
            },
            {
              item: 'Sapatas niveladas e travadas',
              tipo_resposta: 'sim_nao_na',
              obrigatorio: true,
              peso: 1,
            },
          ],
        },
      });
      templateId = template.body.id;
    });

    it('preenche o checklist a partir do modelo', async () => {
      const filled = await kit.actors.admin.post<IdBody>(
        `/checklists/fill-from-template/${templateId}`,
        {
          expect: 201,
          kind: 'issue',
          document: 'Checklist',
          body: {
            titulo: 'Inspeção de andaime — bloco B',
            data: today(),
            site_id: kit.tenant().siteId,
            inspetor_id: kit.user(Role.TST).id,
            itens: [
              {
                item: 'Guarda-corpo instalado em todos os níveis',
                status: 'sim',
                tipo_resposta: 'sim_nao_na',
                obrigatorio: true,
                peso: 1,
              },
              {
                item: 'Sapatas niveladas e travadas',
                status: 'sim',
                tipo_resposta: 'sim_nao_na',
                obrigatorio: true,
                peso: 1,
              },
            ],
          },
        },
      );
      checklistId = filled.body.id;
      await kit.actors.admin.post(`/checklists/${checklistId}/items/0/photos`, {
        expect: [200, 201],
        kind: 'transition',
        attach: [
          {
            field: 'file',
            buffer: galleryPhotoFixture(),
            filename: 'item-0.png',
            contentType: 'image/png',
          },
        ],
      });
    });

    it('assina, emite o PDF final e valida no portal público', async () => {
      await kit.actors.admin.post('/signatures', {
        expect: 201,
        kind: 'transition',
        document: 'Assinatura (checklist)',
        body: {
          document_id: checklistId,
          document_type: 'CHECKLIST',
          signature_data: SIGNATURE_DATA_URL,
          type: 'drawn',
        },
      });
      const backendPdfStartedAt = Date.now();
      const backendChecklistPdf = await kit.runInTenant(
        kit.actors.admin.companyId,
        async () => {
          const checklistsService = kit.getService(ChecklistsService);
          const checklistEntity =
            await checklistsService.findOneEntity(checklistId);
          return checklistsService.generatePdf(checklistEntity);
        },
        kit.user(Role.ADMIN_EMPRESA).id,
        // Chamada direta ao serviço não tem profileName no RequestContext,
        // então o escopo cai em 'single': sem a obra o serviço recusa com
        // "Contexto de obra não definido para checklists".
        {
          siteId: kit.tenant().siteId,
          siteIds: [kit.tenant().siteId],
          siteScope: 'single',
        },
      );
      expect(backendChecklistPdf.subarray(0, 5).toString('latin1')).toBe(
        '%PDF-',
      );
      capturePdfGalleryArtifact(backendChecklistPdf, {
        document: 'Checklist · backend jsPDF',
        endpoint: 'ChecklistsService.generatePdf (serviço backend jsPDF)',
        filename: 'checklist-backend-api.pdf',
        elapsedMs: Date.now() - backendPdfStartedAt,
      });
      const draftPdf = await kit.actors.admin.get(
        `/checklists/${checklistId}/draft-pdf`,
        {
          expect: 200,
          kind: 'read',
        },
      );
      expect(String(draftPdf.headers['content-type'] || '')).toMatch(
        /application\/pdf/i,
      );
      await kit.actors.admin.post(`/checklists/${checklistId}/file`, {
        expect: 410,
        kind: 'deny',
      });
      await attachFinalPdfAndValidate(kit, kit.actors.admin, {
        base: '/checklists',
        id: checklistId,
        document: 'Checklist',
        mode: 'generate',
      });
      await expectPrintedValidationUrlValid(kit, backendChecklistPdf, {
        document: 'Checklist (backend jsPDF)',
      });
    });

    it('emite PDF backend de checklist assinado por PIN (hmac)', async () => {
      const pinCode = '482910';
      await kit.actors.admin.post('/auth/signature-pin', {
        expect: [200, 201],
        kind: 'setup',
        body: { pin: pinCode, current_password: TestApp.defaultPassword },
      });

      const pinChecklist = await kit.actors.admin.post<IdBody>(
        `/checklists/fill-from-template/${templateId}`,
        {
          expect: 201,
          kind: 'issue',
          document: 'Checklist (PIN)',
          body: {
            titulo: 'Inspeção de andaime — assinatura por PIN',
            data: today(),
            site_id: kit.tenant().siteId,
            inspetor_id: kit.user(Role.TST).id,
            itens: [
              {
                item: 'Guarda-corpo instalado em todos os níveis',
                status: 'sim',
                tipo_resposta: 'sim_nao_na',
                obrigatorio: true,
                peso: 1,
              },
              {
                item: 'Sapatas niveladas e travadas',
                status: 'sim',
                tipo_resposta: 'sim_nao_na',
                obrigatorio: true,
                peso: 1,
              },
            ],
          },
        },
      );
      const pinChecklistId = pinChecklist.body.id;

      await kit.actors.admin.post('/signatures', {
        expect: 201,
        kind: 'transition',
        document: 'Assinatura por PIN (checklist)',
        body: {
          document_id: pinChecklistId,
          document_type: 'CHECKLIST',
          signature_data: 'hmac-pin',
          type: 'hmac',
          pin: pinCode,
        },
      });

      const startedAt = Date.now();
      const pinChecklistPdf = await kit.runInTenant(
        kit.actors.admin.companyId,
        async () => {
          const checklistsService = kit.getService(ChecklistsService);
          const entity = await checklistsService.findOneEntity(pinChecklistId);
          return checklistsService.generatePdf(entity);
        },
        kit.user(Role.ADMIN_EMPRESA).id,
        {
          siteId: kit.tenant().siteId,
          siteIds: [kit.tenant().siteId],
          siteScope: 'single',
        },
      );
      expect(pinChecklistPdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      capturePdfGalleryArtifact(pinChecklistPdf, {
        document: 'Checklist · backend jsPDF (assinatura por PIN)',
        endpoint: 'ChecklistsService.generatePdf (assinatura PIN hmac)',
        filename: 'checklist-backend-pin-api.pdf',
        elapsedMs: Date.now() - startedAt,
      });
      await attachFinalPdfAndValidate(kit, kit.actors.admin, {
        base: '/checklists',
        id: pinChecklistId,
        document: 'Checklist (PIN)',
        mode: 'generate',
      });
      await expectPrintedValidationUrlValid(kit, pinChecklistPdf, {
        document: 'Checklist PIN (backend jsPDF)',
      });
    });

    it('nega o checklist ao trabalhador sem permissão de gestão e a outra empresa', async () => {
      await kit.actors.worker.post('/checklists', {
        expect: 403,
        kind: 'deny',
        body: {},
      });
      await kit.actors.adminB.get(`/checklists/${checklistId}`, {
        expect: [403, 404],
        kind: 'deny',
      });
    });
  });

  describe('Relatório fotográfico', () => {
    let reportId: string;

    beforeAll(async () => {
      // Finalizing runs the AI image analysis, which is behind the LGPD
      // consent guard: publish a synthetic consent version and accept it.
      await kit.seedConsentVersion();
      await kit.actors.admin.post('/users/me/consents', {
        expect: 201,
        kind: 'setup',
        body: { type: 'ai_processing' },
      });
    });

    it('emite o relatório, registra o dia e envia fotos', async () => {
      const created = await kit.actors.admin.post<IdBody>(
        '/photographic-reports',
        {
          expect: 201,
          kind: 'issue',
          document: 'Relatório fotográfico',
          body: {
            client_name: 'Cliente Sintético Ltda',
            project_name: 'Ampliação do galpão',
            activity_type: 'Inspeção de segurança',
            start_date: today(),
            start_time: '07:00',
            end_time: '17:00',
            responsible_name: 'Técnico Sintético',
            contractor_company: 'Empreiteira Sintética',
          },
        },
      );
      reportId = created.body.id;
      await kit.actors.admin.post(`/photographic-reports/${reportId}/days`, {
        expect: 201,
        kind: 'transition',
        body: { activity_date: today(), day_summary: 'Montagem da cobertura' },
      });
      const uploaded =
        await kit.actors.admin.post<PhotographicReportImagesBody>(
          `/photographic-reports/${reportId}/images`,
          {
            expect: [200, 201],
            kind: 'transition',
            attach: [
              {
                field: 'files',
                buffer: galleryPhotoFixture(),
                filename: 'foto-sintetica-de-seguranca.png',
                contentType: 'image/png',
              },
            ],
          },
        );
      const photo = uploaded.body.images?.[0];
      if (!photo) {
        throw new Error('A foto sintética não foi vinculada ao relatório.');
      }
      await kit.actors.admin.patch(
        `/photographic-reports/${reportId}/images/${photo.id}`,
        {
          expect: 200,
          kind: 'transition',
          body: {
            manual_caption:
              'Registro sintético de uma área de trabalho organizada.',
            ai_title: 'Inspeção sintética da frente de trabalho',
            ai_description:
              'Área de teste com barreira de segurança e equipamentos organizados.',
            ai_positive_points: [
              'Equipamentos organizados na área delimitada.',
            ],
            ai_technical_assessment:
              'A condição visual da área está adequada para a atividade de teste.',
            ai_condition_classification: 'Satisfatória',
            ai_recommendations: [
              'Manter a barreira de isolamento durante a atividade.',
            ],
            photo_conditions: [
              'Área sinalizada',
              'Barreira de isolamento instalada',
            ],
          },
        },
      );
    });

    it('tenta finalizar com análise de IA e exporta o PDF governado', async () => {
      // Finalizing runs the AI image analysis (feature flag, LGPD consent and
      // an AI provider). CI has no provider: the API answers 503 and the report
      // stays open. Export does not depend on it (only a draft is refused).
      await kit.actors.admin.post(
        `/photographic-reports/${reportId}/finalize`,
        {
          expect: [200, 201, 503],
          kind: 'transition',
          body: {},
        },
      );
      const wordStartedAt = Date.now();
      const word = await kit.actors.admin.post<Buffer>(
        `/photographic-reports/${reportId}/export/word`,
        {
          expect: [200, 201],
          kind: 'issue',
          document: 'Relatório fotográfico (Word)',
          body: {},
          binary: true,
        },
      );
      captureGallerySupplement(word.body, {
        document: 'Relatório fotográfico (Word)',
        endpoint: 'POST /photographic-reports/:id/export/word',
        filename: 'relatorio-fotografico-sintetico.docx',
        contentType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        elapsedMs: Date.now() - wordStartedAt,
      });
      await kit.resetSecurityCounters();
      const pdfStartedAt = Date.now();
      const exported = await kit.actors.admin.post<Buffer>(
        `/photographic-reports/${reportId}/export/pdf`,
        {
          expect: [200, 201],
          kind: 'issue',
          document: 'Relatório fotográfico (PDF final)',
          body: {},
          binary: true,
        },
      );
      expect(exported.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      capturePdfGalleryArtifact(exported.body, {
        document: 'Relatório fotográfico (PDF governado)',
        endpoint: 'POST /photographic-reports/:id/export/pdf',
        filename: 'relatorio-fotografico-sintetico-api.pdf',
        elapsedMs: Date.now() - pdfStartedAt,
      });
      await expectPrintedValidationUrlValid(kit, exported.body, {
        document: 'Relatório fotográfico',
      });
      const access = await kit.actors.admin.get<{ availability?: string }>(
        `/photographic-reports/${reportId}/pdf`,
        { expect: 200 },
      );
      expect(access.body.availability).toBe('ready');
      await kit.actors.admin.get(`/photographic-reports/${reportId}/exports`, {
        expect: 200,
      });
      // Once exported the report is immutable.
      await kit.actors.admin.post(`/photographic-reports/${reportId}/days`, {
        expect: [400, 409],
        kind: 'deny',
        body: {
          activity_date: today(),
          day_summary: 'Tentativa após exportação',
        },
      });
    });
  });

  describe('Assinaturas', () => {
    it('verifica uma assinatura pelo id e publicamente pelo hash', async () => {
      const document = await kit.actors.tst.post<IdBody>('/cats', {
        expect: 201,
        kind: 'issue',
        document: 'CAT',
        body: {
          data_ocorrencia: new Date().toISOString(),
          descricao: 'Torção leve no tornozelo ao descer escada',
          site_id: kit.tenant().siteId,
        },
      });
      const signature = await kit.actors.tst.post<SignatureBody>(
        '/signatures',
        {
          expect: 201,
          kind: 'issue',
          document: 'Assinatura',
          body: {
            document_id: document.body.id,
            document_type: 'CAT',
            signature_data: SIGNATURE_DATA_URL,
            type: 'drawn',
          },
        },
      );
      await kit.actors.tst.get(`/signatures/verify/${signature.body.id}`, {
        expect: 200,
        kind: 'validate',
        document: 'Assinatura',
      });
      if (signature.body.signature_hash) {
        await kit.resetSecurityCounters();
        const verified = await publicValidationCall<{
          valid?: boolean;
          verified?: boolean;
        }>(kit, {
          path: '/public/signature/verify',
          query: { hash: signature.body.signature_hash },
          expect: [200],
          kind: 'validate',
          document: 'Assinatura',
        });
        expect(verified.body.valid ?? verified.body.verified).toBe(true);
      }
      await kit.actors.tst.get('/signatures', {
        expect: 200,
        query: { document_id: document.body.id, document_type: 'CAT' },
      });
    });
  });

  it('não registra erro de banco durante os fluxos', () => {
    kit.expectNoQueryErrors();
  });
});
