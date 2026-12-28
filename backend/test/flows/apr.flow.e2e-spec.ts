import { Role } from '../../src/modules/auth/enums/roles.enum';
import {
  dateIn,
  capturePdfGalleryArtifact,
  describeFlows,
  downloadFinalPdf,
  expectAllWordsInPdf,
  expectPrintedValidationUrlValid,
  expectRenderedPdf,
  galleryPhotoFixture,
  printedVerificationLink,
  publicValidationCall,
  recordLongTextCompleteness,
  sha256,
  SIGNATURE_DATA_URL,
  today,
  useFlowKit,
  type PublicDocumentShape,
} from './flow-kit';

type AprBody = {
  id: string;
  numero?: string;
  status: string;
  parent_apr_id?: string | null;
  versao?: number;
  risk_items?: Array<{ id: string }>;
};
type VerifyBody = { valid?: boolean };

describeFlows('Fluxos — APR (Análise Preliminar de Risco)', () => {
  const kit = useFlowKit('apr');
  let aprId: string;

  const aprPayload = (numero: string) => ({
    numero,
    titulo: `APR sintética ${numero}`,
    data_inicio: today(),
    data_fim: dateIn(2),
    site_id: kit.tenant().siteId,
    elaborador_id: kit.user(Role.TST).id,
    participants: [kit.user(Role.TST).id, kit.user(Role.TRABALHADOR).id],
    risk_items: [
      {
        atividade: 'Corte de chapa com esmerilhadeira',
        agente_ambiental: 'Ruído e partículas',
        condicao_perigosa: 'Disco sem proteção',
        fonte_circunstancia: 'Bancada de corte',
        lesao: 'Corte e lesão ocular',
        probabilidade: 2,
        severidade: 3,
        medidas_prevencao: 'Proteção do disco, óculos e protetor auricular',
        responsavel: 'Técnico SST',
      },
    ],
  });

  const issueApr = async (numero: string) => {
    const created = await kit.actors.tst.post<AprBody>('/aprs', {
      expect: 201,
      kind: 'issue',
      document: 'APR',
      body: aprPayload(numero),
    });
    expect(created.body.status).toBe('Pendente');
    return created.body.id;
  };

  const signAndApprove = async (id: string) => {
    // Every participant signs with their own session.
    for (const actor of [kit.actors.tst, kit.actors.worker]) {
      await actor.post('/signatures', {
        expect: 201,
        kind: 'transition',
        document: 'Assinatura (APR)',
        body: {
          document_id: id,
          document_type: 'APR',
          signature_data: SIGNATURE_DATA_URL,
          type: 'drawn',
        },
      });
    }
    const approved = await kit.actors.admin.patch<AprBody>(
      `/aprs/${id}/approve`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: { reason: 'Riscos e controles conferidos em campo' },
      },
    );
    expect(approved.body.status).toBe('Aprovada');
  };

  it('emite a APR e nega aprovação ao trabalhador', async () => {
    aprId = await issueApr('APR-FLOW-001');
    await kit.actors.worker.patch(`/aprs/${aprId}/approve`, {
      expect: 403,
      kind: 'deny',
      body: {},
    });
    await kit.actors.adminB.get(`/aprs/${aprId}`, {
      expect: [403, 404],
      kind: 'deny',
    });
  });

  it('registra evidência fotográfica do risco e a verifica publicamente pelo hash', async () => {
    const apr = await kit.actors.tst.get<AprBody>(`/aprs/${aprId}`, {
      expect: 200,
    });
    const riskItemId = apr.body.risk_items?.[0]?.id;
    expect(riskItemId).toBeTruthy();
    const evidencePhoto = galleryPhotoFixture();
    const uploaded = await kit.actors.tst.post<{
      hash_sha256?: string;
      hash?: string;
    }>(`/aprs/${aprId}/risk-items/${riskItemId}/evidence`, {
      expect: [200, 201],
      kind: 'issue',
      document: 'Evidência de risco (APR)',
      fields: { captured_at: new Date().toISOString() },
      attach: [
        {
          field: 'file',
          buffer: evidencePhoto,
          filename: 'evidencia.png',
          contentType: 'image/png',
        },
      ],
    });
    const hash =
      uploaded.body.hash_sha256 ?? uploaded.body.hash ?? sha256(evidencePhoto);
    const verified = await publicValidationCall<{
      verified?: boolean;
      valid?: boolean;
      found?: boolean;
    }>(kit, {
      path: '/public/evidence/verify',
      query: { hash },
      expect: [200],
      kind: 'validate',
      document: 'Evidência de risco (APR)',
    });
    expect(
      verified.body.verified ?? verified.body.valid ?? verified.body.found,
    ).toBe(true);
  });

  it('assina e aprova a APR mesmo com um registro filho sendo gravado', async () => {
    // Um filho gravado ao mesmo tempo (log, evidência, nova versão, PT
    // vinculada) segura KEY SHARE na linha da APR pela checagem de FK. A
    // aprovação serializa contra outras transições, não contra isso.
    const lock = await kit.holdKeyShareLock(
      'aprs',
      aprId,
      kit.actors.admin.companyId,
    );
    try {
      await signAndApprove(aprId);
    } finally {
      await lock.release();
    }
  });

  it('gera o PDF final com link de verificação e o valida no portal da APR', async () => {
    await kit.resetSecurityCounters();
    const emissionStartedAt = Date.now();
    await kit.actors.admin.post(`/aprs/${aprId}/generate-final-pdf`, {
      expect: [200, 201],
      kind: 'issue',
      document: 'APR (PDF final)',
      body: {},
    });
    const link = printedVerificationLink('/validar/');
    const pdf = await downloadFinalPdf(kit, kit.actors.admin, {
      accessPath: `/aprs/${aprId}/pdf`,
      document: 'APR',
      gallery: {
        filename: 'apr-final-assinada.pdf',
        endpoint: 'POST /aprs/:id/generate-final-pdf → GET /aprs/:id/pdf',
        elapsedMs: Date.now() - emissionStartedAt,
      },
    });
    await expectRenderedPdf(pdf);
    await expectPrintedValidationUrlValid(kit, pdf, { document: 'APR' });
    expect(link).not.toBeNull();
    const verified = await publicValidationCall<VerifyBody>(kit, {
      path: '/public/documents/validate',
      query: { code: link!.code, token: link!.token },
      expect: [200],
      kind: 'validate',
      document: 'APR',
    });
    expect(verified.body.valid).toBe(true);
    const forged = await publicValidationCall<VerifyBody>(kit, {
      path: '/public/documents/validate',
      query: { code: link!.code, token: `${link!.token.slice(0, -4)}AAAA` },
      expect: [200, 400, 403],
      kind: 'deny',
      document: 'APR',
    });
    if (forged.status === 200) {
      expect(forged.body.valid).toBe(false);
    }

    const now = new Date();
    const utcDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const dayNum = utcDate.getUTCDay() || 7;
    utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNum);
    const isoYear = utcDate.getUTCFullYear();
    const yearStart = new Date(Date.UTC(isoYear, 0, 1));
    const isoWeek = Math.ceil(
      ((utcDate.getTime() - yearStart.getTime()) / 86400000 + 1) / 7,
    );
    const bundleStartedAt = Date.now();
    const bundle = await kit.actors.admin.get<Buffer>(
      '/aprs/files/weekly-bundle',
      {
        query: { year: String(isoYear), week: String(isoWeek) },
        expect: 200,
        kind: 'read',
        document: 'Pacote semanal APR (pdf-lib)',
        binary: true,
      },
    );
    expect(bundle.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    capturePdfGalleryArtifact(bundle.body, {
      document: 'Pacote semanal · capa e mesclagem (pdf-lib)',
      endpoint: 'GET /aprs/files/weekly-bundle',
      filename: 'pacote-semanal-bundle-api.pdf',
      elapsedMs: Date.now() - bundleStartedAt,
    });
  });

  it('encerra a APR', async () => {
    const finalized = await kit.actors.admin.patch<AprBody>(
      `/aprs/${aprId}/finalize`,
      { expect: [200, 201], kind: 'transition', body: {} },
    );
    expect(finalized.body.status).toBe('Encerrada');
  });

  it('cria nova versão de APR aprovada e compara as versões', async () => {
    const originalId = await issueApr('APR-FLOW-002');
    await signAndApprove(originalId);
    const version = await kit.actors.tst.post<AprBody>(
      `/aprs/${originalId}/new-version`,
      { expect: 201, kind: 'issue', document: 'APR (nova versão)', body: {} },
    );
    expect(version.body.status).toBe('Pendente');
    expect(version.body.parent_apr_id).toBe(originalId);
    await kit.actors.tst.get(`/aprs/${version.body.id}/versions`, {
      expect: 200,
    });
    await kit.actors.tst.get(`/aprs/${version.body.id}/compare/${originalId}`, {
      expect: 200,
    });
    const emissionStartedAt = Date.now();
    await kit.actors.tst.post(`/aprs/${originalId}/generate-final-pdf`, {
      expect: [200, 201],
      kind: 'issue',
      document: 'APR supersedida (PDF final)',
      body: {},
    });
    const supersededPdf = await downloadFinalPdf(kit, kit.actors.tst, {
      accessPath: `/aprs/${originalId}/pdf`,
      document: 'APR supersedida',
      gallery: {
        filename: 'apr-final-assinada-supersedida.pdf',
        endpoint:
          'POST /aprs/:id/new-version → POST /aprs/:id/generate-final-pdf → GET /aprs/:id/pdf',
        elapsedMs: Date.now() - emissionStartedAt,
      },
    });
    await expectRenderedPdf(supersededPdf);
    await expectPrintedValidationUrlValid(kit, supersededPdf, {
      document: 'APR (superseded)',
    });
    const link = printedVerificationLink('/validar/');
    expect(link).not.toBeNull();
    const beforeIssuingV2 = await publicValidationCall<{
      valid: boolean;
      document: PublicDocumentShape;
    }>(kit, {
      path: '/public/documents/validate',
      query: { code: link!.code, token: link!.token },
      expect: [200],
      kind: 'validate',
      document: 'APR (nova versão Pendente não supera)',
    });
    expect(beforeIssuingV2.body.valid).toBe(true);
    expect(beforeIssuingV2.body.document.superseded_by).toBeNull();

    await signAndApprove(version.body.id);
    await kit.actors.admin.post(`/aprs/${version.body.id}/generate-final-pdf`, {
      expect: [200, 201],
      kind: 'issue',
      document: 'APR v2 (PDF final)',
      body: {},
    });
    const v2Pdf = await downloadFinalPdf(kit, kit.actors.admin, {
      accessPath: `/aprs/${version.body.id}/pdf`,
      document: 'APR v2',
    });
    await expectRenderedPdf(v2Pdf);
    const v2Printed = await expectPrintedValidationUrlValid(kit, v2Pdf, {
      document: 'APR v2',
    });

    const supersededRes = await publicValidationCall<{
      valid: boolean;
      document: PublicDocumentShape;
    }>(kit, {
      path: '/public/documents/validate',
      query: { code: link!.code, token: link!.token },
      expect: [200],
      kind: 'validate',
      document: 'APR (superseded_by)',
    });
    expect(supersededRes.body.valid).toBe(true);
    expect(supersededRes.body.document.superseded_by).toBe(
      `${v2Printed.code}, versão 2`,
    );
  });

  it('gera o PDF final da APR com texto longo sem truncamento', async () => {
    const buildLongText = (prefix: string, targetChars: number): string => {
      const chunks: string[] = [];
      let index = 1;
      while (chunks.join(' ').length < targetChars - 160) {
        const tag = `${prefix}_${String(index).padStart(3, '0')}`;
        chunks.push(
          `Etapa ${tag}: verificação de isolamento físico, bloqueio elétrico, conferência de EPIs e acompanhamento integral da atividade em campo.`,
        );
        index += 1;
      }
      return chunks.join(' ').slice(0, targetChars).trim();
    };

    const longDescricao = buildLongText('APRDESC', 3_500);
    const longMedidas = buildLongText('APRMEDIDAS', 3_500);
    expect(longDescricao.length).toBeGreaterThanOrEqual(3_300);
    expect(longMedidas.length).toBeGreaterThanOrEqual(3_300);

    const payload = aprPayload('APR-FLOW-LONG-001');
    const created = await kit.actors.tst.post<AprBody>('/aprs', {
      expect: 201,
      kind: 'issue',
      document: 'APR (texto longo)',
      body: {
        ...payload,
        descricao: longDescricao,
        risk_items: [
          {
            ...payload.risk_items[0],
            medidas_prevencao: longMedidas,
          },
        ],
      },
    });
    const longAprId = created.body.id;
    await signAndApprove(longAprId);

    const emissionStartedAt = Date.now();
    await kit.actors.admin.post(`/aprs/${longAprId}/generate-final-pdf`, {
      expect: [200, 201],
      kind: 'issue',
      document: 'APR (PDF final texto longo)',
      body: {},
    });
    const longPdf = await downloadFinalPdf(kit, kit.actors.admin, {
      accessPath: `/aprs/${longAprId}/pdf`,
      document: 'APR (texto longo)',
      gallery: {
        filename: 'apr-final-api-texto-longo.pdf',
        endpoint:
          'POST /aprs/:id/generate-final-pdf → GET /aprs/:id/pdf (texto longo)',
        elapsedMs: Date.now() - emissionStartedAt,
      },
    });
    await expectRenderedPdf(longPdf);
    await expectPrintedValidationUrlValid(kit, longPdf, {
      document: 'APR (texto longo)',
    });
    const checkedWords = await expectAllWordsInPdf(
      longPdf,
      `${longDescricao} ${longMedidas}`,
      'apr-final-api-texto-longo.pdf',
    );
    recordLongTextCompleteness({
      filename: 'apr-final-api-texto-longo.pdf',
      checkedWords,
    });
  });

  it('reprova uma APR exigindo motivo', async () => {
    const id = await issueApr('APR-FLOW-003');
    await kit.actors.admin.patch(`/aprs/${id}/reject`, {
      expect: 400,
      kind: 'deny',
      body: { reason: 'curto' },
    });
    const rejected = await kit.actors.admin.patch<AprBody>(
      `/aprs/${id}/reject`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: { reason: 'Medidas de controle insuficientes para o risco' },
      },
    );
    expect(rejected.body.status).toBe('Cancelada');
  });

  it('exporta o modelo em Excel e o reimporta em pré-visualização', async () => {
    const template = await kit.actors.tst.get<Buffer>(
      '/aprs/export/excel/template',
      { expect: 200, binary: true },
    );
    expect(Buffer.isBuffer(template.body)).toBe(true);
    await kit.actors.tst.post('/aprs/import/excel/preview', {
      expect: [200, 201],
      kind: 'read',
      attach: [
        {
          field: 'file',
          buffer: template.body,
          filename: 'modelo-apr.xlsx',
          contentType:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
      ],
    });
    await kit.actors.tst.get('/aprs/export/excel', { expect: 200 });
    // APR analytics sits behind the APR_ANALYTICS feature flag (off by default).
    await kit.actors.tst.get('/aprs/analytics/overview', {
      expect: [200, 403],
    });
    await kit.actors.tst.get('/aprs/risks/matrix', { expect: 200 });
  });

  it('não registra erro de banco durante os fluxos de APR', () => {
    kit.expectNoQueryErrors();
  });
});
