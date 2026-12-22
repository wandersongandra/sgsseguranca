import { DataSource } from 'typeorm';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import {
  DocumentRegistryEntry,
  DocumentRegistryStatus,
} from '../../src/modules/document-registry/entities/document-registry.entity';
import { DocumentRetentionService } from '../../src/shared/storage/document-retention.service';
import {
  agePrintedToken,
  attachFinalPdfAndValidate,
  describeFlows,
  publicValidationCall,
  today,
  useFlowKit,
} from './flow-kit';

type StatusBody = { id: string; status: string };

describeFlows('Fluxos — DID, ARR e RDO', () => {
  const kit = useFlowKit('did-arr-rdo');

  describe('DID — Diálogo Inicial de Desenvolvimento', () => {
    let didId: string;

    it('emite o DID em rascunho', async () => {
      const created = await kit.actors.tst.post<StatusBody>('/dids', {
        expect: 201,
        kind: 'issue',
        document: 'DID',
        body: {
          titulo: 'DID sintético de montagem',
          data: today(),
          atividade_principal: 'Montagem de estrutura metálica',
          atividades_planejadas: 'Içamento e fixação das vigas do mezanino',
          riscos_operacionais: 'Queda de material e trabalho em altura',
          controles_planejados:
            'Isolamento da área e uso de cinto paraquedista',
          site_id: kit.tenant().siteId,
          responsavel_id: kit.user(Role.TST).id,
          participants: [kit.user(Role.TRABALHADOR).id],
        },
      });
      expect(created.body.status).toBe('rascunho');
      didId = created.body.id;
    });

    it('recusa salto de status e percorre alinhado → executado', async () => {
      await kit.actors.tst.patch(`/dids/${didId}/status`, {
        expect: 400,
        kind: 'deny',
        body: { status: 'executado' },
      });
      for (const status of ['alinhado', 'executado']) {
        const moved = await kit.actors.tst.patch<StatusBody>(
          `/dids/${didId}/status`,
          { expect: 200, kind: 'transition', body: { status } },
        );
        expect(moved.body.status).toBe(status);
      }
    });

    it('emite o PDF final do DID e valida no portal público', async () => {
      await attachFinalPdfAndValidate(kit, kit.actors.tst, {
        base: '/dids',
        id: didId,
        document: 'DID',
      });
    });
  });

  describe('ARR — Análise de Risco de Rotina', () => {
    let arrId: string;

    it('emite a ARR em rascunho', async () => {
      const created = await kit.actors.tst.post<StatusBody>('/arrs', {
        expect: 201,
        kind: 'issue',
        document: 'ARR',
        body: {
          titulo: 'ARR sintética de esmerilhamento',
          data: today(),
          atividade_principal: 'Esmerilhamento de chapas',
          condicao_observada: 'Projeção de partículas na bancada',
          risco_identificado: 'Lesão ocular por partículas',
          nivel_risco: 'medio',
          probabilidade: 'media',
          severidade: 'moderada',
          controles_imediatos: 'Anteparo e óculos de proteção',
          site_id: kit.tenant().siteId,
          responsavel_id: kit.user(Role.TST).id,
          participants: [kit.user(Role.TRABALHADOR).id],
        },
      });
      expect(created.body.status).toBe('rascunho');
      arrId = created.body.id;
    });

    it('percorre analisada → tratada', async () => {
      for (const status of ['analisada', 'tratada']) {
        const moved = await kit.actors.tst.patch<StatusBody>(
          `/arrs/${arrId}/status`,
          { expect: 200, kind: 'transition', body: { status } },
        );
        expect(moved.body.status).toBe(status);
      }
    });

    it('gera o PDF final da ARR no servidor e valida no portal público', async () => {
      await attachFinalPdfAndValidate(kit, kit.actors.tst, {
        base: '/arrs',
        id: arrId,
        document: 'ARR',
        mode: 'generate',
        gallery: {
          filename: 'arr-final-api.pdf',
          endpoint: 'POST /arrs/:id/generate-final-pdf → GET /arrs/:id/pdf',
        },
      });
    });

    it('nega a ARR a outra empresa', async () => {
      await kit.actors.adminB.get(`/arrs/${arrId}`, {
        expect: [403, 404],
        kind: 'deny',
      });
    });

    // NR-35, 35.3.1 "j": a análise de risco fica arquivada por 5 anos, no mínimo.
    it('guarda a ARR por 5 anos e, no fim do prazo, apaga o PDF e encerra o QR', async () => {
      const { companyId } = kit.tenant();
      const inTenant = <T>(callback: () => Promise<T>) =>
        kit.runInTenant(companyId, callback, undefined, { siteScope: 'all' });
      const registry = kit
        .getService(DataSource)
        .getRepository(DocumentRegistryEntry);
      const context = await kit.actors.tst.get<{
        documentCode: string;
        token: string;
      }>(`/arrs/${arrId}/validation-context`, { expect: 200 });
      const askPortal = async (token: string) => {
        await kit.resetSecurityCounters();
        const answer = await publicValidationCall<{ valid: boolean }>(kit, {
          query: { code: context.body.documentCode, token },
          expect: [200],
          kind: 'validate',
          document: 'ARR (fim da guarda)',
        });
        return answer.body.valid;
      };

      const entry = await inTenant(() =>
        registry.findOneByOrFail({ module: 'arr', entity_id: arrId }),
      );
      const keptDays =
        (Number(entry.expires_at) - Number(entry.document_date)) / 86_400_000;
      expect(Math.round(keptDays)).toBe(5 * 365);

      const oldToken = await agePrintedToken(kit, context.body.token);
      await expect(askPortal(oldToken)).resolves.toBe(true);

      await inTenant(() =>
        registry.update(
          { id: entry.id },
          { expires_at: new Date(Date.now() - 86_400_000) },
        ),
      );
      await expect(
        inTenant(() =>
          kit
            .getService(DocumentRetentionService)
            .executeTenantExpiry(companyId),
        ),
      ).resolves.toEqual({ expired: 1, failed: 0 });

      const discarded = await inTenant(() =>
        registry.findOneByOrFail({ id: entry.id }),
      );
      expect(discarded.status).toBe(DocumentRegistryStatus.EXPIRED);
      await expect(askPortal(oldToken)).resolves.toBe(false);
    });
  });

  describe('RDO — Relatório Diário de Obra', () => {
    let rdoId: string;

    it('emite o RDO em rascunho', async () => {
      const created = await kit.actors.tst.post<StatusBody>('/rdos', {
        expect: 201,
        kind: 'issue',
        document: 'RDO',
        body: {
          data: today(),
          site_id: kit.tenant().siteId,
          responsavel_id: kit.user(Role.TST).id,
          clima_manha: 'ensolarado',
          clima_tarde: 'nublado',
          mao_de_obra: [
            { funcao: 'Pedreiro', quantidade: 3, turno: 'manha', horas: 8 },
          ],
          servicos_executados: [
            {
              descricao: 'Concretagem da laje do bloco B',
              percentual_concluido: 60,
            },
          ],
          ocorrencias: [
            { tipo: 'visita', descricao: 'Visita técnica da fiscalização' },
          ],
        },
      });
      expect(created.body.status).toBe('rascunho');
      rdoId = created.body.id;
    });

    it('envia o RDO para revisão', async () => {
      const sent = await kit.actors.tst.patch<StatusBody>(
        `/rdos/${rdoId}/status`,
        { expect: 200, kind: 'transition', body: { status: 'enviado' } },
      );
      expect(sent.body.status).toBe('enviado');
    });

    it('recusa aprovação sem assinaturas e coleta responsável e engenheiro', async () => {
      await kit.actors.admin.patch(`/rdos/${rdoId}/status`, {
        expect: 400,
        kind: 'deny',
        body: { status: 'aprovado' },
      });
      await kit.actors.tst.patch(`/rdos/${rdoId}/sign`, {
        expect: 200,
        kind: 'transition',
        body: {
          tipo: 'responsavel',
          nome: 'Responsável Sintético',
          cpf: '123.456.789-09',
        },
      });
      await kit.actors.admin.patch(`/rdos/${rdoId}/sign`, {
        expect: 200,
        kind: 'transition',
        body: {
          tipo: 'engenheiro',
          nome: 'Engenheira Sintética',
          cpf: '529.982.247-25',
        },
      });
    });

    it('aprova o RDO', async () => {
      const approved = await kit.actors.admin.patch<StatusBody>(
        `/rdos/${rdoId}/status`,
        { expect: 200, kind: 'transition', body: { status: 'aprovado' } },
      );
      expect(approved.body.status).toBe('aprovado');
    });

    it('emite o PDF final do RDO e valida no portal público', async () => {
      await attachFinalPdfAndValidate(kit, kit.actors.tst, {
        base: '/rdos',
        id: rdoId,
        document: 'RDO',
      });
      const download = await kit.actors.admin.get<Buffer>(
        `/rdos/${rdoId}/pdf/download`,
        { expect: 200, kind: 'validate', document: 'RDO (download)' },
      );
      expect(Buffer.isBuffer(download.body)).toBe(true);
      expect(download.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      await kit.actors.admin.get(`/rdos/${rdoId}/audit`, { expect: 200 });
    });

    it('cancela um segundo RDO com motivo', async () => {
      const created = await kit.actors.tst.post<StatusBody>('/rdos', {
        expect: 201,
        kind: 'issue',
        document: 'RDO',
        body: { data: today(), site_id: kit.tenant().siteId },
      });
      const cancelled = await kit.actors.admin.post<StatusBody>(
        `/rdos/${created.body.id}/cancel`,
        {
          expect: [200, 201],
          kind: 'transition',
          body: { reason: 'Obra paralisada por chuva forte' },
        },
      );
      expect(cancelled.body.status).toBe('cancelado');
    });

    it('lista, exporta e consulta indicadores de RDO', async () => {
      await kit.actors.admin.get('/rdos', { expect: 200 });
      await kit.actors.admin.get('/rdos/export/excel', { expect: 200 });
      await kit.actors.admin.get('/rdos/analytics/overview', { expect: 200 });
    });
  });

  it('não registra erro de banco durante os fluxos', () => {
    kit.expectNoQueryErrors();
  });
});
