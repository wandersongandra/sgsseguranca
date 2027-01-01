import { DataSource } from 'typeorm';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { Pt } from '../../src/modules/pts/entities/pt.entity';
import {
  PT_CHECKLIST_CATALOG,
  PT_CHECKLIST_FIELDS,
  type PtChecklistFieldName,
  type PtChecklistItemLike,
} from '../../src/modules/pts/pt-checklist-rules';
import { extractPdfText } from '../helpers/pdf-text';
import {
  attachFinalPdfAndValidate,
  describeFlows,
  isoIn,
  publicValidationCall,
  useFlowKit,
  validateFinalDocument,
  type PublicDocumentShape,
} from './flow-kit';

type PtBody = { id: string; status: string; numero?: string };

describeFlows('Fluxos — Permissão de Trabalho (PT)', () => {
  const kit = useFlowKit('pt');
  let ptId: string;

  const buildValidChecklists = () => {
    const result: Partial<Record<PtChecklistFieldName, PtChecklistItemLike[]>> =
      {};
    for (const field of PT_CHECKLIST_FIELDS) {
      result[field] = PT_CHECKLIST_CATALOG[field].map((def) => {
        let resposta = 'Sim';
        if (field === 'recomendacoes_gerais_checklist') {
          resposta = 'Ciente';
        } else if (def.kind === 'hazard' || def.requiresCategoryOnYes) {
          resposta = 'Não';
        } else if (def.dependsOn) {
          resposta = 'Não aplicável';
        }
        return {
          id: def.id,
          pergunta: def.pergunta,
          ...(def.section ? { section: def.section } : {}),
          ...(def.secao ? { secao: def.secao } : {}),
          resposta,
        };
      });
    }
    return result;
  };

  const basePt = (numero: string) => ({
    numero,
    titulo: `PT sintética ${numero}`,
    descricao: 'Manutenção em altura com dados sintéticos',
    data_hora_inicio: isoIn(0),
    data_hora_fim: isoIn(1),
    site_id: kit.tenant().siteId,
    responsavel_id: kit.user(Role.TST).id,
    executantes: [kit.user(Role.TRABALHADOR).id],
    trabalho_altura: true,
    probability: 2,
    severity: 2,
    exposure: 1,
    residual_risk: 'LOW',
    ...buildValidChecklists(),
  });

  it('emite a PT como Pendente', async () => {
    const created = await kit.actors.tst.post<PtBody>('/pts', {
      expect: 201,
      kind: 'issue',
      document: 'PT',
      body: basePt('PT-FLOW-001'),
    });
    expect(created.body.status).toBe('Pendente');
    ptId = created.body.id;
  });

  it('gera prévia em rascunho no servidor com watermark RASCUNHO e isola outro tenant', async () => {
    const draft = await kit.actors.tst.get<Buffer>(`/pts/${ptId}/draft-pdf`, {
      expect: 200,
      kind: 'read',
    });
    const draftBuffer = Buffer.isBuffer(draft.body)
      ? draft.body
      : Buffer.from(String(draft.body ?? ''), 'latin1');
    const draftText = await extractPdfText(draftBuffer);
    expect(draftBuffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(draftText).toContain('RASCUNHO');
    expect(draftText).toContain('PT-FLOW-001');
    // O endereço poderia aparecer impresso ou como link clicável, e os links
    // ficam fora dos trechos comprimidos.
    expect(draftText).not.toContain('/validar/');
    expect(draftBuffer.toString('latin1')).not.toContain('/validar/');

    await kit.actors.adminB.get(`/pts/${ptId}/draft-pdf`, {
      expect: [403, 404],
      kind: 'deny',
    });
  });

  it('nega leitura da PT a outra empresa e aprovação ao trabalhador', async () => {
    await kit.actors.adminB.get(`/pts/${ptId}`, {
      expect: [403, 404],
      kind: 'deny',
    });
    await kit.actors.worker.post(`/pts/${ptId}/approve`, {
      expect: 403,
      kind: 'deny',
      body: {},
    });
  });

  it('coleta a assinatura do executante (aceita 150.000 caracteres e recusa 400.001)', async () => {
    await kit.actors.tst.put(`/pts/${ptId}/signatures`, {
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
    const largeSignature = `data:image/png;base64,${'A'.repeat(150_000 - 22)}`;
    await kit.actors.tst.put(`/pts/${ptId}/signatures`, {
      expect: [200, 201],
      kind: 'transition',
      body: {
        signatures: [
          {
            user_id: kit.user(Role.TRABALHADOR).id,
            signature_data: largeSignature,
            type: 'drawn',
          },
        ],
      },
    });
  });

  it('aprova a PT mesmo com um registro filho sendo gravado', async () => {
    // A checagem de FK de um filho gravado ao mesmo tempo (executante) segura
    // KEY SHARE na linha da PT; a aprovação não pode falhar por isso.
    const lock = await kit.holdKeyShareLock(
      'pts',
      ptId,
      kit.actors.admin.companyId,
    );
    try {
      const approved = await kit.actors.admin.post<PtBody>(
        `/pts/${ptId}/approve`,
        { expect: [200, 201], kind: 'transition', body: {} },
      );
      expect(approved.body.status).toBe('Aprovada');
    } finally {
      await lock.release();
    }
  });

  it('encerra a PT com a condição da área', async () => {
    const finalized = await kit.actors.admin.post<PtBody>(
      `/pts/${ptId}/finalize`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: {
          condicao_area: 'Limpa e liberada',
          observacoes: 'Sem pendências',
        },
      },
    );
    expect(finalized.body.status).toBe('Encerrada');
  });

  it('recusa upload legado (/file -> 410), gera PDF final no servidor idempotentemente e valida no portal público', async () => {
    await kit.actors.tst.post(`/pts/${ptId}/file`, {
      expect: 410,
      kind: 'deny',
      attach: [
        {
          field: 'file',
          buffer: Buffer.from('%PDF-1.4\n%%EOF'),
          filename: 'legado.pdf',
          contentType: 'application/pdf',
        },
      ],
    });

    const first = await kit.actors.tst.post<{
      generated?: boolean;
      hasFinalPdf?: boolean;
      fileKey?: string;
    }>(`/pts/${ptId}/generate-final-pdf`, {
      expect: [200, 201],
      kind: 'issue',
      document: 'PT (PDF final)',
      body: {},
    });
    expect(first.body.generated).toBe(true);
    expect(first.body.hasFinalPdf).toBe(true);
    expect(first.body.fileKey).toContain(`/pts/sites/`);

    const second = await kit.actors.tst.post<{
      generated?: boolean;
      hasFinalPdf?: boolean;
      fileKey?: string;
    }>(`/pts/${ptId}/generate-final-pdf`, {
      expect: [200, 201],
      kind: 'read',
      body: {},
    });
    expect(second.body.generated).toBe(false);
    expect(second.body.hasFinalPdf).toBe(true);
    expect(second.body.fileKey).toBe(first.body.fileKey);

    await kit.actors.tst.get(`/pts/${ptId}/draft-pdf`, {
      expect: 409,
      kind: 'deny',
    });

    const context = await kit.actors.tst.get<{
      documentCode: string;
      token: string | null;
    }>(`/pts/${ptId}/validation-context`, { expect: 200 });
    expect(context.body.token).toHaveLength(43);
    expect(context.body.token).not.toContain('.');

    await validateFinalDocument(kit, kit.actors.tst, {
      base: '/pts',
      id: ptId,
      document: 'PT',
      rendered: true,
    });
  });

  it('cancela uma segunda PT com motivo', async () => {
    const created = await kit.actors.tst.post<PtBody>('/pts', {
      expect: 201,
      kind: 'issue',
      document: 'PT',
      body: basePt('PT-FLOW-002'),
    });
    await kit.actors.admin.post(`/pts/${created.body.id}/reject`, {
      expect: 400,
      kind: 'deny',
      body: { reason: '' },
    });
    const rejected = await kit.actors.admin.post<PtBody>(
      `/pts/${created.body.id}/reject`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: { reason: 'Condição climática impede a execução' },
      },
    );
    expect(rejected.body.status).toBe('Cancelada');
  });

  it('recusa aprovação quando há resposta bloqueante no checklist e registra pré-liberação computada pelo servidor', async () => {
    const validLists = buildValidChecklists();
    const badHeight = (validLists.trabalho_altura_checklist ?? []).map(
      (item) => (item.id === 'ancoragem' ? { ...item, resposta: 'Não' } : item),
    );
    const badHot = (validLists.trabalho_quente_checklist ?? []).map((item) =>
      item.id === 'servico_quente_espaco_confinado'
        ? { ...item, resposta: 'Sim' }
        : item,
    );

    const createdBad = await kit.actors.tst.post<PtBody>('/pts', {
      expect: 201,
      kind: 'issue',
      document: 'PT (checklist bloqueado)',
      body: {
        ...basePt('PT-FLOW-BAD-CHK-001'),
        trabalho_quente: true,
        espaco_confinado: false,
        trabalho_altura_checklist: badHeight,
        trabalho_quente_checklist: badHot,
      },
    });

    const createdBadDetails = await kit.actors.admin.get<{
      responsavel?: { nome?: string };
      executantes?: Array<{ nome?: string }>;
      analise_risco_rapida_checklist?: PtChecklistItemLike[];
    }>(`/pts/${createdBad.body.id}`, { expect: 200 });
    const workerNames = [
      createdBadDetails.body.responsavel?.nome,
      ...(createdBadDetails.body.executantes ?? []).map((item) => item.nome),
    ].filter((name): name is string => Boolean(name && name.trim().length > 0));
    expect(workerNames.length).toBeGreaterThan(0);

    const allowedRapidRiskNa = (
      createdBadDetails.body.analise_risco_rapida_checklist ?? []
    ).map((item) =>
      item.id === 'controle_prevencao_incendio'
        ? {
            ...item,
            resposta: 'Não aplicável',
            justificativa: 'Atividade sem potencial de ignição',
          }
        : item,
    );
    await kit.actors.tst.patch(`/pts/${createdBad.body.id}`, {
      expect: 200,
      kind: 'transition',
      body: { analise_risco_rapida_checklist: allowedRapidRiskNa },
    });

    const disallowedRapidRiskNa = (
      createdBadDetails.body.analise_risco_rapida_checklist ?? []
    ).map((item) =>
      item.id === 'condicoes_ambientais_seguras'
        ? {
            ...item,
            resposta: 'Não aplicável',
            justificativa: 'Tentativa indevida em item básico',
          }
        : item,
    );
    await kit.actors.tst.patch(`/pts/${createdBad.body.id}`, {
      expect: 400,
      kind: 'deny',
      body: { analise_risco_rapida_checklist: disallowedRapidRiskNa },
    });

    const refusedUnsigned = await kit.actors.admin.post<{
      statusCode?: number;
      message?: string;
      error?: {
        code?: string;
        details?: { reasons?: string[] };
      };
    }>(`/pts/${createdBad.body.id}/approve`, {
      expect: 400,
      kind: 'deny',
      body: {},
    });
    expect(refusedUnsigned.body.statusCode).toBe(400);
    expect(refusedUnsigned.body.error?.code).toBe('PT_APPROVAL_BLOCKED');
    expect(refusedUnsigned.body.error?.details?.reasons).toEqual(
      expect.arrayContaining(['1 executante sem assinatura']),
    );
    const unsignedReasonsText = (
      refusedUnsigned.body.error?.details?.reasons ?? []
    ).join(' ');
    for (const workerName of workerNames) {
      expect(String(refusedUnsigned.body.message)).not.toContain(workerName);
      expect(unsignedReasonsText).not.toContain(workerName);
    }

    await kit.actors.tst.put(`/pts/${createdBad.body.id}/signatures`, {
      expect: [200, 201],
      kind: 'transition',
      body: {
        signatures: [
          {
            user_id: kit.user(Role.TRABALHADOR).id,
            signature_data: `data:image/png;base64,${'A'.repeat(120)}`,
            type: 'drawn',
          },
        ],
      },
    });

    await kit.actors.admin.post(
      `/pts/${createdBad.body.id}/pre-approval-review`,
      {
        expect: 400,
        kind: 'deny',
        body: {
          stage: 'preview',
          readyForRelease: true,
        },
      },
    );

    await kit.actors.admin.post(
      `/pts/${createdBad.body.id}/pre-approval-review`,
      {
        expect: [200, 201],
        kind: 'read',
        body: {
          stage: 'preview',
          checklist: {
            reviewedReadiness: true,
            reviewedWorkers: false,
            confirmedRelease: false,
          },
        },
      },
    );

    const history = await kit.actors.admin.get<
      Array<{
        readyForRelease: boolean | null;
        adverseChecklistItems: number;
        blockers: string[];
      }>
    >(`/pts/${createdBad.body.id}/pre-approval-history`, { expect: 200 });
    expect(history.body[0]?.readyForRelease).toBe(false);
    expect(history.body[0]?.adverseChecklistItems).toBe(2);
    expect(history.body[0]?.blockers).toEqual(
      expect.arrayContaining([
        'Marque a categoria Espaço confinado: serviço a quente dentro de espaço confinado segue a NR-33.',
      ]),
    );

    const refused = await kit.actors.admin.post<{
      statusCode?: number;
      message?: string;
      error?: {
        code?: string;
        details?: { reasons?: string[] };
      };
    }>(`/pts/${createdBad.body.id}/approve`, {
      expect: 400,
      kind: 'deny',
      body: {},
    });
    expect(refused.body.statusCode).toBe(400);
    expect(refused.body.error?.code).toBe('PT_APPROVAL_BLOCKED');
    const refusedReasons = refused.body.error?.details?.reasons ?? [];
    expect(refusedReasons.join(' ')).toContain('pontos de ancoragem');
    expect(refusedReasons).toContain(
      'Marque a categoria Espaço confinado: serviço a quente dentro de espaço confinado segue a NR-33.',
    );
    for (const workerName of workerNames) {
      expect(String(refused.body.message)).not.toContain(workerName);
      expect(refusedReasons.join(' ')).not.toContain(workerName);
    }
  });

  it('lista, exporta e consulta indicadores de PT', async () => {
    await kit.actors.admin.get('/pts', { expect: 200 });
    await kit.actors.admin.get('/pts/export/excel', { expect: 200 });
    await kit.actors.admin.get('/pts/analytics/overview', { expect: 200 });
  });

  it('retorna Expirada na leitura para PT vencida sem alterar o banco', async () => {
    const expiredCandidate = await kit.actors.tst.post<PtBody>('/pts', {
      expect: 201,
      kind: 'issue',
      document: 'PT (expiração em leitura)',
      body: {
        ...basePt('PT-FLOW-EXP-001'),
        data_hora_inicio: isoIn(-2),
        data_hora_fim: isoIn(1),
      },
    });
    const expPtId = expiredCandidate.body.id;
    await kit.actors.tst.put(`/pts/${expPtId}/signatures`, {
      expect: [200, 201],
      kind: 'transition',
      body: {
        signatures: [
          {
            user_id: kit.user(Role.TRABALHADOR).id,
            signature_data: `data:image/png;base64,${'A'.repeat(120)}`,
            type: 'drawn',
          },
        ],
      },
    });
    await kit.actors.admin.post(`/pts/${expPtId}/approve`, {
      expect: [200, 201],
      kind: 'transition',
      body: {},
    });
    const { code } = await attachFinalPdfAndValidate(kit, kit.actors.tst, {
      base: '/pts',
      id: expPtId,
      document: 'PT (expirada)',
      mode: 'generate',
    });
    const context = await kit.actors.tst.get<{
      documentCode: string;
      token: string;
    }>(`/pts/${expPtId}/validation-context`, { expect: 200 });

    const pastDeadline = new Date(Date.now() - 3_600_000);
    await kit.runInTenant(
      kit.tenant().companyId,
      () =>
        kit
          .getService(DataSource)
          .getRepository(Pt)
          .update({ id: expPtId }, { data_hora_fim: pastDeadline }),
      undefined,
      { siteScope: 'all' },
    );

    await kit.resetSecurityCounters();
    const res = await publicValidationCall<{
      valid: boolean;
      document: PublicDocumentShape;
    }>(kit, {
      path: '/public/documents/validate',
      query: { code, token: context.body.token },
      expect: [200],
      kind: 'validate',
      document: 'PT vencida em leitura',
    });
    expect(res.body.valid).toBe(true);
    expect(res.body.document.status_label).toBe('Expirada');
    expect(
      new Date(String(res.body.document.valid_until)).getTime(),
    ).toBeLessThan(Date.now());

    const unchanged = await kit.runInTenant(
      kit.tenant().companyId,
      () =>
        kit
          .getService(DataSource)
          .getRepository(Pt)
          .findOneByOrFail({ id: expPtId }),
      undefined,
      { siteScope: 'all' },
    );
    expect(unchanged.status).toBe('Aprovada');
  });

  it('não registra erro de banco durante os fluxos de PT', () => {
    kit.expectNoQueryErrors();
  });
});
