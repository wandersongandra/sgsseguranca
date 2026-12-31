import { DataSource } from 'typeorm';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import {
  actorFromToken,
  attachFinalPdfAndValidate,
  describeFlows,
  lastRenderedPdfHtml,
  publicValidationCall,
  rawLogin,
  SIGNATURE_DATA_URL,
  syntheticCpf,
  today,
  dateIn,
  useFlowKit,
} from './flow-kit';
import { TestApp } from '../helpers/test-app';

type NamedRecord = { id: string; nome: string };
type IdBody = { id: string };
type PageBody<T> = { data: T[]; total: number };
type AprBody = {
  id: string;
  titulo: string;
  site: NamedRecord | null;
  activities: NamedRecord[];
  risks: NamedRecord[];
  epis: NamedRecord[];
  tools: NamedRecord[];
  machines: NamedRecord[];
};
type DdsBody = {
  id: string;
  tema: string;
  site: NamedRecord | null;
};
type EpiAssignmentBody = {
  id: string;
  epi: NamedRecord | null;
  site: NamedRecord | null;
  observacoes?: string | null;
};
type ApprovalFlow = {
  status: string;
  currentStep: { pending_record_id: string | null } | null;
};

const PIN = '4826';

describeFlows(
  'Fluxos — documentos mantêm registros removidos do catálogo',
  () => {
    const kit = useFlowKit('documents-keep-removed-records');

    let removedSite: NamedRecord;
    let removedRisk: NamedRecord;
    let removedEpi: NamedRecord;
    let removedTool: NamedRecord;
    let removedMachine: NamedRecord;
    let removedActivity: NamedRecord;

    let extraSite: NamedRecord;
    let extraRisk: NamedRecord;
    let extraEpi: NamedRecord;
    let extraTool: NamedRecord;
    let extraMachine: NamedRecord;
    let extraActivity: NamedRecord;

    let draftAprId: string;
    let pdfAprId: string;
    let ddsId: string;
    let epiAssignmentId: string;
    let companyWideUserId: string;

    const riskItem = {
      atividade: 'Inspeção de estrutura metálica',
      agente_ambiental: 'Altura e partículas',
      condicao_perigosa: 'Queda de diferença de nível',
      fonte_circunstancia: 'Plataforma elevada',
      lesao: 'Fratura ou escoriação',
      probabilidade: 2,
      severidade: 3,
      medidas_prevencao: 'Cinto paraquedista e linha de vida inspecionados',
      responsavel: 'Responsável SST',
    };

    const postCatalog = async <T extends NamedRecord>(
      path: string,
      body: Record<string, unknown>,
    ): Promise<T> => {
      const res = await kit.actors.admin.post<T>(path, {
        expect: 201,
        kind: 'setup',
        body,
      });
      return res.body;
    };

    const deleteCatalog = async (path: string, useAdminGeral = true) => {
      const actor = useAdminGeral ? kit.actors.adminGeral : kit.actors.admin;
      await actor.delete(path, {
        expect: [200, 204],
        kind: 'transition',
      });
    };

    const createCatalogBundle = async (suffix: string) => ({
      site: await postCatalog<NamedRecord>('/sites', {
        nome: `Obra Catálogo ${suffix}`,
      }),
      risk: await postCatalog<NamedRecord>('/risks', {
        nome: `Risco Catálogo ${suffix}`,
        categoria: 'Acidente',
        medidas_controle: 'Controle sintético padrão',
      }),
      epi: await postCatalog<NamedRecord>('/epis', {
        nome: `EPI Catálogo ${suffix}`,
        ca: `998${suffix.length}`,
      }),
      tool: await postCatalog<NamedRecord>('/tools', {
        nome: `Ferramenta Catálogo ${suffix}`,
      }),
      machine: await postCatalog<NamedRecord>('/machines', {
        nome: `Máquina Catálogo ${suffix}`,
      }),
      activity: await postCatalog<NamedRecord>('/activities', {
        nome: `Atividade Catálogo ${suffix}`,
      }),
    });

    it('cria APR, DDS e entrega de EPI vinculados aos itens de catálogo ativos', async () => {
      const primary = await createCatalogBundle('Principal');
      removedSite = primary.site;
      removedRisk = primary.risk;
      removedEpi = primary.epi;
      removedTool = primary.tool;
      removedMachine = primary.machine;
      removedActivity = primary.activity;

      const extra = await createCatalogBundle('Extra');
      extraSite = extra.site;
      extraRisk = extra.risk;
      extraEpi = extra.epi;
      extraTool = extra.tool;
      extraMachine = extra.machine;
      extraActivity = extra.activity;

      companyWideUserId = (
        await kit.actors.admin.post<IdBody>('/users', {
          expect: 201,
          kind: 'setup',
          body: {
            nome: 'Colaborador Sem Obra Fixa',
            cpf: syntheticCpf(20261228),
            identity_type: 'employee_signer',
            profile_id: kit.user(Role.TRABALHADOR).profileId,
          },
        })
      ).body.id;

      const flowTstPassword = 'Fluxo#Catalogo7Kq2';
      const tstCpf = syntheticCpf(20261229);
      const removedSiteTstId = (
        await kit.actors.admin.post<IdBody>('/users', {
          expect: 201,
          kind: 'setup',
          body: {
            nome: 'Técnico Obra Removida',
            cpf: tstCpf,
            email: 'tst-obra-removida-sintetico@example.com',
            password: flowTstPassword,
            profile_id: kit.user(Role.TST).profileId,
            site_id: removedSite.id,
          },
        })
      ).body.id;
      const tstLogin = await rawLogin(kit, {
        cpf: tstCpf,
        password: flowTstPassword,
        expect: [200, 201],
      });
      const removedSiteTstActor = actorFromToken(kit, 'tst-obra-removida', {
        accessToken: tstLogin.accessToken,
        userId: removedSiteTstId,
        companyId: kit.tenant().companyId,
        role: Role.TST,
      });

      const aprPayload = (numero: string, participantId: string) => ({
        numero,
        titulo: `APR ${numero}`,
        data_inicio: today(),
        data_fim: dateIn(5),
        site_id: removedSite.id,
        elaborador_id: participantId,
        activities: [removedActivity.id],
        risks: [removedRisk.id],
        epis: [removedEpi.id],
        tools: [removedTool.id],
        machines: [removedMachine.id],
        participants: [participantId],
        risk_items: [riskItem],
      });

      draftAprId = (
        await kit.actors.admin.post<IdBody>('/aprs', {
          expect: 201,
          kind: 'issue',
          document: 'APR em edição com catálogo completo',
          body: aprPayload('APR-CAT-001', companyWideUserId),
        })
      ).body.id;

      pdfAprId = (
        await kit.actors.admin.post<IdBody>('/aprs', {
          expect: 201,
          kind: 'issue',
          document: 'APR para PDF com catálogo completo',
          body: aprPayload('APR-CAT-002', removedSiteTstId),
        })
      ).body.id;
      await removedSiteTstActor.post('/signatures', {
        expect: 201,
        kind: 'transition',
        document: 'Assinatura APR (catálogo removido)',
        body: {
          document_id: pdfAprId,
          document_type: 'APR',
          signature_data: SIGNATURE_DATA_URL,
          type: 'drawn',
        },
      });
      // Transfere o técnico para a obra padrão antes de remover a obra alvo.
      await kit.actors.admin.patch(`/users/${removedSiteTstId}`, {
        expect: 200,
        kind: 'setup',
        body: {
          site_id: kit.tenant().siteId,
          site_ids: [kit.tenant().siteId],
        },
      });

      ddsId = (
        await kit.actors.admin.post<IdBody>('/dds', {
          expect: 201,
          kind: 'issue',
          document: 'DDS com obra do catálogo',
          body: {
            tema: 'DDS Catálogo Removido',
            conteudo: 'Conteúdo sintético para validar retenção de obra no DDS',
            data: today(),
            site_id: removedSite.id,
            facilitador_id: companyWideUserId,
            participants: [companyWideUserId],
          },
        })
      ).body.id;

      epiAssignmentId = (
        await kit.actors.admin.post<IdBody>('/epi-assignments', {
          expect: 201,
          kind: 'issue',
          document: 'Ficha EPI com obra e EPI do catálogo',
          body: {
            epi_id: removedEpi.id,
            user_id: companyWideUserId,
            site_id: removedSite.id,
            quantidade: 1,
            observacoes: 'Entrega sintética antes da remoção do catálogo',
            assinatura_entrega: {
              signature_data: SIGNATURE_DATA_URL,
              signature_type: 'drawn',
            },
          },
        })
      ).body.id;
    });

    it('remove os seis itens do catálogo e confirma que as listas ativas os ocultam', async () => {
      for (const bundle of [
        {
          site: removedSite,
          risk: removedRisk,
          epi: removedEpi,
          tool: removedTool,
          machine: removedMachine,
          activity: removedActivity,
        },
        {
          site: extraSite,
          risk: extraRisk,
          epi: extraEpi,
          tool: extraTool,
          machine: extraMachine,
          activity: extraActivity,
        },
      ]) {
        await deleteCatalog(`/sites/${bundle.site.id}`, false);
        await deleteCatalog(`/risks/${bundle.risk.id}`);
        await deleteCatalog(`/epis/${bundle.epi.id}`);
        await deleteCatalog(`/tools/${bundle.tool.id}`);
        await deleteCatalog(`/machines/${bundle.machine.id}`);
        await deleteCatalog(`/activities/${bundle.activity.id}`);
      }

      const checks: Array<[string, string]> = [
        ['/sites', removedSite.id],
        ['/risks', removedRisk.id],
        ['/epis', removedEpi.id],
        ['/tools', removedTool.id],
        ['/machines', removedMachine.id],
        ['/activities', removedActivity.id],
        ['/epi-assignments/lookups/epis', removedEpi.id],
      ];
      for (const [path, removedId] of checks) {
        const list = await kit.actors.admin.get<PageBody<NamedRecord>>(path, {
          expect: 200,
          query: { limit: 100 },
        });
        expect(list.body.data.some((item) => item.id === removedId)).toBe(
          false,
        );
      }
    });

    it('APR mantém os 6 registros removidos na API, no salvamento e no PDF, e recusa adicionar item removido', async () => {
      const beforeEdit = await kit.actors.admin.get<AprBody>(
        `/aprs/${draftAprId}`,
        { expect: 200 },
      );
      expect(beforeEdit.body.site?.nome).toBe(removedSite.nome);
      expect(beforeEdit.body.activities.map((i) => i.nome)).toEqual([
        removedActivity.nome,
      ]);
      expect(beforeEdit.body.risks.map((i) => i.nome)).toEqual([
        removedRisk.nome,
      ]);
      expect(beforeEdit.body.epis.map((i) => i.nome)).toEqual([
        removedEpi.nome,
      ]);
      expect(beforeEdit.body.tools.map((i) => i.nome)).toEqual([
        removedTool.nome,
      ]);
      expect(beforeEdit.body.machines.map((i) => i.nome)).toEqual([
        removedMachine.nome,
      ]);

      const aprList = await kit.actors.admin.get<PageBody<AprBody>>('/aprs', {
        expect: 200,
        query: { limit: 100 },
      });
      expect(
        aprList.body.data.find((item) => item.id === draftAprId)?.site?.nome,
      ).toBe(removedSite.nome);

      // Editar mantendo os registros já vinculados preserva todos os vínculos.
      await kit.actors.admin.patch(`/aprs/${draftAprId}`, {
        expect: 200,
        kind: 'transition',
        body: {
          titulo: 'APR editada mantendo catálogo removido',
          site_id: removedSite.id,
          activities: [removedActivity.id],
          risks: [removedRisk.id],
          epis: [removedEpi.id],
          tools: [removedTool.id],
          machines: [removedMachine.id],
        },
      });
      const afterEdit = await kit.actors.admin.get<AprBody>(
        `/aprs/${draftAprId}`,
        { expect: 200 },
      );
      expect(afterEdit.body.titulo).toBe(
        'APR editada mantendo catálogo removido',
      );
      expect(afterEdit.body.site?.id).toBe(removedSite.id);
      expect(afterEdit.body.activities.map((i) => i.id)).toEqual([
        removedActivity.id,
      ]);
      expect(afterEdit.body.risks.map((i) => i.id)).toEqual([removedRisk.id]);
      expect(afterEdit.body.epis.map((i) => i.id)).toEqual([removedEpi.id]);
      expect(afterEdit.body.tools.map((i) => i.id)).toEqual([removedTool.id]);
      expect(afterEdit.body.machines.map((i) => i.id)).toEqual([
        removedMachine.id,
      ]);

      // Adicionar item removido que não estava no documento é recusado com 400.
      const rejectedAdditions: Array<Record<string, unknown>> = [
        { site_id: extraSite.id },
        { activities: [removedActivity.id, extraActivity.id] },
        { risks: [removedRisk.id, extraRisk.id] },
        { epis: [removedEpi.id, extraEpi.id] },
        { tools: [removedTool.id, extraTool.id] },
        { machines: [removedMachine.id, extraMachine.id] },
      ];
      for (const body of rejectedAdditions) {
        await kit.actors.admin.patch(`/aprs/${draftAprId}`, {
          expect: 400,
          kind: 'deny',
          body,
        });
      }

      await kit.actors.admin.patch(`/aprs/${pdfAprId}/approve`, {
        expect: [200, 201],
        kind: 'transition',
        body: { reason: 'Conferência final com catálogo removido' },
      });
      await kit.actors.admin.post(`/aprs/${pdfAprId}/generate-final-pdf`, {
        expect: [200, 201],
        kind: 'issue',
        document: 'APR (PDF com catálogo removido)',
        body: {},
      });
      const html = lastRenderedPdfHtml();
      expect(html).toContain(removedSite.nome);
      expect(html).toContain(removedRisk.nome);
      expect(html).toContain(removedEpi.nome);
      expect(html).toContain(removedTool.nome);
      expect(html).toContain(removedMachine.nome);
      expect(html).toContain(removedActivity.nome);
    });

    it('DDS mantém a obra removida na API, na edição e no PDF governado, e recusa nova obra removida', async () => {
      const readDds = await kit.actors.admin.get<DdsBody>(`/dds/${ddsId}`, {
        expect: 200,
      });
      expect(readDds.body.site).toMatchObject({
        id: removedSite.id,
        nome: removedSite.nome,
      });

      const ddsList = await kit.actors.admin.get<PageBody<DdsBody>>('/dds', {
        expect: 200,
        query: { limit: 100 },
      });
      expect(ddsList.body.data.find((d) => d.id === ddsId)?.site?.nome).toBe(
        removedSite.nome,
      );

      await kit.actors.admin.patch(`/dds/${ddsId}`, {
        expect: 200,
        kind: 'transition',
        body: {
          tema: 'DDS atualizado com obra removida',
          site_id: removedSite.id,
          confirm_signature_reset: true,
        },
      });
      const afterEdit = await kit.actors.admin.get<DdsBody>(`/dds/${ddsId}`, {
        expect: 200,
      });
      expect(afterEdit.body.site).toMatchObject({
        id: removedSite.id,
        nome: removedSite.nome,
      });

      await kit.actors.admin.patch(`/dds/${ddsId}`, {
        expect: 400,
        kind: 'deny',
        body: { site_id: extraSite.id, confirm_signature_reset: true },
      });
      await kit.actors.admin.post('/dds', {
        expect: 400,
        kind: 'deny',
        body: {
          tema: 'DDS inválido com obra removida',
          conteudo: 'Tentativa após exclusão da obra',
          data: today(),
          site_id: removedSite.id,
          facilitador_id: companyWideUserId,
        },
      });

      await kit.actors.admin.patch(`/dds/${ddsId}/status`, {
        expect: 200,
        kind: 'transition',
        body: { status: 'publicado' },
      });
      await kit.actors.admin.put(`/dds/${ddsId}/signatures`, {
        expect: [200, 201],
        kind: 'transition',
        body: {
          participant_signatures: [
            {
              user_id: companyWideUserId,
              signature_data: SIGNATURE_DATA_URL,
              type: 'drawn',
            },
          ],
        },
      });
      await kit.actors.admin.post('/auth/signature-pin', {
        expect: [200, 201],
        kind: 'setup',
        body: { pin: PIN, current_password: TestApp.defaultPassword },
      });
      const flow = await kit.actors.admin.post<ApprovalFlow>(
        `/dds/${ddsId}/approvals/initialize`,
        {
          expect: [200, 201],
          kind: 'transition',
          body: {
            steps: [
              {
                title: 'Aprovação administrativa',
                approver_role: Role.ADMIN_EMPRESA,
              },
            ],
          },
        },
      );
      const stepId = flow.body.currentStep?.pending_record_id;
      expect(stepId).toBeTruthy();
      await kit.actors.admin.post(`/dds/${ddsId}/approvals/${stepId}/approve`, {
        expect: [200, 201],
        kind: 'transition',
        body: { pin: PIN, reason: 'Aprovado após remoção da obra' },
      });

      const validated = await attachFinalPdfAndValidate(kit, kit.actors.admin, {
        base: '/dds',
        id: ddsId,
        document: 'DDS (obra removida)',
        mode: 'generate',
      });
      const ctx = await kit.actors.admin.get<{
        documentCode: string;
        token: string;
      }>(`/dds/${ddsId}/validation-context`, { expect: 200 });
      const publicRes = await publicValidationCall<{
        valid: boolean;
        document?: { site_name: string | null };
      }>(kit, {
        expect: [200],
        kind: 'validate',
        document: 'DDS (validação pública com obra removida)',
        query: { code: validated.code, token: ctx.body.token },
      });
      expect(publicRes.body.valid).toBe(true);
      expect(publicRes.body.document?.site_name).toBe(removedSite.nome);
    });

    it('Ficha EPI mantém obra e EPI removidos na API, na movimentação e no PDF, e recusa nova entrega com removidos', async () => {
      const readEpi = await kit.actors.admin.get<EpiAssignmentBody>(
        `/epi-assignments/${epiAssignmentId}`,
        { expect: 200 },
      );
      expect(readEpi.body.site).toMatchObject({
        id: removedSite.id,
        nome: removedSite.nome,
      });
      expect(readEpi.body.epi).toMatchObject({
        id: removedEpi.id,
        nome: removedEpi.nome,
      });

      const epiList = await kit.actors.admin.get<PageBody<EpiAssignmentBody>>(
        '/epi-assignments',
        { expect: 200, query: { page: 1, limit: 100 } },
      );
      const listed = epiList.body.data.find((i) => i.id === epiAssignmentId);
      expect(listed?.site?.nome).toBe(removedSite.nome);
      expect(listed?.epi?.nome).toBe(removedEpi.nome);

      await kit.actors.admin.post('/epi-assignments', {
        expect: 400,
        kind: 'deny',
        body: {
          epi_id: removedEpi.id,
          user_id: companyWideUserId,
          site_id: kit.tenant().siteId,
          quantidade: 1,
          assinatura_entrega: {
            signature_data: SIGNATURE_DATA_URL,
            signature_type: 'drawn',
          },
        },
      });
      await kit.actors.admin.post('/epi-assignments', {
        expect: 400,
        kind: 'deny',
        body: {
          epi_id: extraEpi.id,
          user_id: companyWideUserId,
          site_id: removedSite.id,
          quantidade: 1,
          assinatura_entrega: {
            signature_data: SIGNATURE_DATA_URL,
            signature_type: 'drawn',
          },
        },
      });

      await kit.actors.admin.post(
        `/epi-assignments/${epiAssignmentId}/generate-final-pdf`,
        {
          expect: [200, 201],
          kind: 'issue',
          document: 'Ficha EPI (PDF com obra e EPI removidos)',
          body: {},
        },
      );
      const epiHtml = lastRenderedPdfHtml();
      expect(epiHtml).toContain(removedSite.nome);
      expect(epiHtml).toContain(removedEpi.nome);

      // Movimentação de devolução (save) após remoção mantém obra e EPI vinculados.
      await kit.actors.admin.post(
        `/epi-assignments/${epiAssignmentId}/return`,
        {
          expect: [200, 201],
          kind: 'transition',
          body: {
            motivo_devolucao: 'Devolução após remoção do catálogo',
            assinatura_devolucao: {
              signature_data: SIGNATURE_DATA_URL,
              signature_type: 'drawn',
            },
          },
        },
      );
      const afterReturn = await kit.actors.admin.get<EpiAssignmentBody>(
        `/epi-assignments/${epiAssignmentId}`,
        { expect: 200 },
      );
      expect(afterReturn.body.site?.nome).toBe(removedSite.nome);
      expect(afterReturn.body.epi?.nome).toBe(removedEpi.nome);
    });

    afterAll(() => {
      expect(kit.queryErrors()).toBe(0);
      void kit.getService(DataSource);
    });
  },
);
