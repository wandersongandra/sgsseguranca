import { PDFParse } from 'pdf-parse';
import { DataSource } from 'typeorm';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import {
  DocumentRegistryEntry,
  DocumentRegistryStatus,
} from '../../src/modules/document-registry/entities/document-registry.entity';
import { PublicValidationGrant } from '../../src/shared/entities/public-validation-grant.entity';
import {
  hashPublicValidationToken,
  signValidationToken,
} from '../../src/shared/security/validation-token.util';
import { PublicValidationGrantService } from '../../src/shared/services/public-validation-grant.service';
import { DocumentRetentionService } from '../../src/shared/storage/document-retention.service';
import {
  agePrintedToken,
  attachFinalPdfAndValidate,
  describeFlows,
  downloadFinalPdf,
  expectStoredForYears,
  extractPrintedValidationTarget,
  publicValidationCall,
  today,
  useFlowKit,
} from './flow-kit';

type StatusBody = { id: string; status: string };

describeFlows('Fluxos — DID, ARR e RDO', () => {
  const kit = useFlowKit('did-arr-rdo');
  let issuedDidId = '';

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
      issuedDidId = didId;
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

    it('gera o PDF final do DID no servidor, recusa upload legado (410) e valida no portal público', async () => {
      await kit.actors.tst.post(`/dids/${didId}/file`, {
        expect: 410,
        kind: 'deny',
        document: 'DID (upload legado)',
      });
      await attachFinalPdfAndValidate(kit, kit.actors.tst, {
        base: '/dids',
        id: didId,
        document: 'DID',
        mode: 'generate',
        gallery: {
          filename: 'did-final-api.pdf',
          endpoint: 'POST /dids/:id/generate-final-pdf → GET /dids/:id/pdf',
        },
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

    it('valida dois documentos seguidos no mesmo minuto e recusa token cruzado entre empresas', async () => {
      const didCtx = await kit.actors.tst.get<{
        documentCode: string;
        token: string;
      }>(`/dids/${issuedDidId}/validation-context`, { expect: 200 });
      const arrCtx = await kit.actors.tst.get<{
        documentCode: string;
        token: string;
      }>(`/arrs/${arrId}/validation-context`, { expect: 200 });

      const tenantBArr = await kit.actors.adminB.post<StatusBody>('/arrs', {
        expect: 201,
        kind: 'issue',
        document: 'ARR Tenant B',
        body: {
          titulo: 'ARR sintética Tenant B',
          data: today(),
          atividade_principal: 'Soldagem em bancada',
          condicao_observada: 'Fagulhas locais',
          risco_identificado: 'Queimadura leve',
          nivel_risco: 'medio',
          probabilidade: 'media',
          severidade: 'moderada',
          controles_imediatos: 'Biombo metálico',
          site_id: kit.tenant('tenantB').siteId,
          responsavel_id: kit.user(Role.ADMIN_EMPRESA, 'tenantB').id,
          participants: [kit.user(Role.ADMIN_EMPRESA, 'tenantB').id],
        },
      });
      const tenantBArrCtx = await kit.actors.adminB.get<{
        documentCode: string;
        token: string;
      }>(`/arrs/${tenantBArr.body.id}/validation-context`, { expect: 200 });

      await kit.resetSecurityCounters();
      for (const item of [
        { code: didCtx.body.documentCode, token: didCtx.body.token },
        { code: arrCtx.body.documentCode, token: arrCtx.body.token },
        { code: didCtx.body.documentCode, token: didCtx.body.token },
        { code: arrCtx.body.documentCode, token: arrCtx.body.token },
      ]) {
        const res = await publicValidationCall<{ valid: boolean }>(kit, {
          path: '/public/documents/validate',
          query: item,
          expect: [200],
          kind: 'validate',
          document: '2 docs no mesmo minuto',
        });
        expect(res.body.valid).toBe(true);
      }

      const crossTenant = await publicValidationCall<{ valid: boolean }>(kit, {
        path: '/public/documents/validate',
        query: {
          code: arrCtx.body.documentCode,
          token: tenantBArrCtx.body.token,
        },
        expect: [200, 400, 403],
        kind: 'deny',
        document: 'Token de outra empresa no portal público',
      });
      if (crossTenant.status === 200) {
        expect(crossTenant.body.valid).toBe(false);
      }
    });

    it('valida o link curto impresso no PDF oficial, rejeita após revogação e mantém JWT de grant existente válido', async () => {
      const { companyId } = kit.tenant();
      const otherCompanyId = kit.actors.adminB.companyId;
      const pdf = await downloadFinalPdf(kit, kit.actors.tst, {
        accessPath: `/arrs/${arrId}/pdf`,
        document: 'ARR (link curto)',
      });
      const parser = new PDFParse({ data: pdf });
      let text: string;
      try {
        text = (await parser.getText()).text;
      } finally {
        await parser.destroy();
      }

      const target = extractPrintedValidationTarget(text);
      expect(target).not.toBeNull();
      expect(target!.token).toHaveLength(43);
      expect(target!.token).not.toContain('.');

      const ask = async (token: string, label: string) => {
        await kit.resetSecurityCounters();
        const res = await publicValidationCall<{ valid: boolean }>(kit, {
          path: target!.path,
          query: { code: target!.code, token },
          expect: [200],
          kind: 'validate',
          document: label,
        });
        return res.body.valid;
      };

      await expect(ask(target!.token, 'ARR (link curto)')).resolves.toBe(true);

      // Trocar os primeiros 16 bytes pelo id de outra empresa precisa falhar.
      const tamperedBytes = Buffer.concat([
        Buffer.from(otherCompanyId.replace(/-/g, ''), 'hex'),
        Buffer.from(target!.token, 'base64url').subarray(16),
      ]);
      const tamperedToken = tamperedBytes.toString('base64url');
      await expect(
        ask(tamperedToken, 'ARR (token curto outra empresa)'),
      ).resolves.toBe(false);

      // Um JWT legado apontando para o mesmo grant existente segue válido.
      const grant = await kit.runInTenant(
        companyId,
        () =>
          kit
            .getService(DataSource)
            .getRepository(PublicValidationGrant)
            .findOneByOrFail({
              token_hash: hashPublicValidationToken(target!.token),
            }),
        undefined,
        { siteScope: 'all' },
      );
      const legacyJwt = signValidationToken(
        {
          jti: grant.id,
          code: grant.document_code,
          companyId: grant.company_id,
          portal: grant.portal,
        },
        { expiresIn: '7d' },
      );
      await expect(ask(legacyJwt, 'ARR (JWT legado)')).resolves.toBe(true);

      // Revogar o grant invalida o link curto e o JWT legado.
      await kit
        .getService(PublicValidationGrantService)
        .revokeCompanyCode(companyId, target!.code);
      await expect(
        ask(target!.token, 'ARR (link curto revogado)'),
      ).resolves.toBe(false);
      await expect(ask(legacyJwt, 'ARR (JWT revogado)')).resolves.toBe(false);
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

      const entry = await expectStoredForYears(kit, {
        module: 'arr',
        entityId: arrId,
        years: 5,
      });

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

    it('gera o PDF final do RDO no servidor, recusa upload legado (410) e valida no portal público', async () => {
      await kit.actors.tst.post(`/rdos/${rdoId}/file`, {
        expect: 410,
        kind: 'deny',
        document: 'RDO (upload legado)',
      });
      await attachFinalPdfAndValidate(kit, kit.actors.tst, {
        base: '/rdos',
        id: rdoId,
        document: 'RDO',
        mode: 'generate',
        gallery: {
          filename: 'rdo-final-api.pdf',
          endpoint: 'POST /rdos/:id/generate-final-pdf → GET /rdos/:id/pdf',
        },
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
