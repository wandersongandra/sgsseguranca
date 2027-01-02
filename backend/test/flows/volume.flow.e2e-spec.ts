import { Role } from '../../src/modules/auth/enums/roles.enum';
import {
  PT_CHECKLIST_CATALOG,
  PT_CHECKLIST_FIELDS,
  type PtChecklistFieldName,
  type PtChecklistItemLike,
} from '../../src/modules/pts/pt-checklist-rules';
import {
  dateIn,
  describeFlows,
  envInteger,
  inBatches,
  isoIn,
  SIGNATURE_DATA_URL,
  today,
  useFlowKit,
  validateFinalDocument,
  type CallResult,
} from './flow-kit';

type DocBody = { id: string; status?: string; numero?: string };

/** Documents per type and requests in flight (workflow inputs in CI). */
const VOLUME = envInteger('FLOWS_VOLUME', 10, { min: 2, max: 100 });
const CONCURRENCY = envInteger('FLOWS_CONCURRENCY', 5, { min: 1, max: 20 });
const PDF_BATCH = Math.min(VOLUME, 4);

describeFlows('Fluxos — volume e concorrência', () => {
  const kit = useFlowKit('volume-concorrencia');

  // The per-company request limit (plan STARTER by default: 60/min) is proved
  // by its own step below; the other steps restart its windows per batch.
  const restartWindows = () => kit.resetSecurityCounters();

  beforeEach(async () => {
    await restartWindows();
  });

  const validPtChecklists = () => {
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

  const ptPayload = (numero: string) => ({
    numero,
    titulo: `PT de volume ${numero}`,
    descricao: 'Trabalho a quente sintético',
    data_hora_inicio: isoIn(0),
    data_hora_fim: isoIn(1),
    site_id: kit.tenant().siteId,
    responsavel_id: kit.user(Role.TST).id,
    executantes: [kit.user(Role.TRABALHADOR).id],
    trabalho_quente: true,
    probability: 2,
    severity: 2,
    exposure: 1,
    residual_risk: 'LOW',
    ...validPtChecklists(),
  });

  const aprPayload = (numero: string) => ({
    numero,
    titulo: `APR de volume ${numero}`,
    data_inicio: today(),
    data_fim: dateIn(1),
    site_id: kit.tenant().siteId,
    elaborador_id: kit.user(Role.TST).id,
    participants: [kit.user(Role.TST).id],
    risk_items: [
      {
        atividade: 'Movimentação de carga',
        condicao_perigosa: 'Carga suspensa',
        lesao: 'Esmagamento',
        probabilidade: 2,
        severidade: 3,
        medidas_prevencao: 'Isolamento da área de içamento',
      },
    ],
  });

  const ncPayload = (codigo: string) => ({
    codigo_nc: codigo,
    tipo: 'Operacional',
    data_identificacao: today(),
    local_setor_area: 'Almoxarifado',
    atividade_envolvida: 'Armazenagem',
    responsavel_area: 'Encarregado',
    auditor_responsavel: 'Técnico SST',
    descricao: 'Empilhamento acima do limite',
    evidencia_observada: 'Pilha instável',
    condicao_insegura: 'Risco de queda de material',
    requisito_nr: 'NR-11',
    requisito_item: '11.3',
    risco_perigo: 'Queda de material',
    risco_associado: 'Contusão',
    risco_nivel: 'Médio',
    status: 'ABERTA',
    site_id: kit.tenant().siteId,
  });

  const burst = <T>(task: (index: number) => Promise<T>) =>
    inBatches(VOLUME, CONCURRENCY, task, restartWindows);

  const expectAllCreated = (results: CallResult<DocBody>[], label: string) => {
    const statuses = results.map((result) => result.status);
    if (statuses.some((status) => status !== 201)) {
      throw new Error(`${label}: status inesperados ${statuses.join(', ')}`);
    }
  };

  it(`emite ${VOLUME} PTs, APRs, DDS e NCs de cada, ${CONCURRENCY} por vez`, async () => {
    const pts = await burst((index) =>
      kit.actors.tst.post<DocBody>('/pts', {
        expect: 201,
        kind: 'issue',
        document: 'PT',
        body: ptPayload(`PT-VOL-${String(index + 1).padStart(3, '0')}`),
      }),
    );
    expectAllCreated(pts, 'PT');
    const aprs = await burst((index) =>
      kit.actors.tst.post<DocBody>('/aprs', {
        expect: 201,
        kind: 'issue',
        document: 'APR',
        body: aprPayload(`APR-VOL-${String(index + 1).padStart(3, '0')}`),
      }),
    );
    expectAllCreated(aprs, 'APR');
    const dds = await burst((index) =>
      kit.actors.tst.post<DocBody>('/dds', {
        expect: 201,
        kind: 'issue',
        document: 'DDS',
        body: {
          tema: `DDS de volume ${index + 1}`,
          data: today(),
          site_id: kit.tenant().siteId,
          facilitador_id: kit.user(Role.TST).id,
        },
      }),
    );
    expectAllCreated(dds, 'DDS');
    const ncs = await burst((index) =>
      kit.actors.tst.post<DocBody>('/nonconformities', {
        expect: 201,
        kind: 'issue',
        document: 'NC',
        body: ncPayload(`NC-VOL-${String(index + 1).padStart(3, '0')}`),
      }),
    );
    expectAllCreated(ncs, 'NC');
  });

  const expectUniqueNumbers = (
    results: CallResult<DocBody>[],
    label: string,
  ) => {
    expectAllCreated(results, label);
    const numbers = results.map((result) => result.body.numero);
    expect(new Set(numbers).size).toBe(numbers.length);
  };

  it('numera RDOs emitidos ao mesmo tempo sem colisão', async () => {
    const rdos = await burst(() =>
      kit.actors.tst.post<DocBody>('/rdos', {
        expect: [201, 400, 409, 500],
        kind: 'issue',
        document: 'RDO',
        body: { data: today(), site_id: kit.tenant().siteId },
      }),
    );
    expectUniqueNumbers(rdos, 'RDO');
  });

  it('numera CATs emitidas ao mesmo tempo sem colisão', async () => {
    const cats = await burst((index) =>
      kit.actors.tst.post<DocBody>('/cats', {
        expect: [201, 400, 409, 500],
        kind: 'issue',
        document: 'CAT',
        body: {
          data_ocorrencia: new Date().toISOString(),
          descricao: `Ocorrência sintética de volume ${index + 1}`,
          site_id: kit.tenant().siteId,
        },
      }),
    );
    expectUniqueNumbers(cats, 'CAT');
  });

  it('recusa número de PT repetido mesmo em requisições simultâneas', async () => {
    const results = await Promise.all(
      [0, 1].map(() =>
        kit.actors.tst.post<DocBody>('/pts', {
          expect: [201, 409],
          kind: 'issue',
          document: 'PT',
          body: ptPayload('PT-VOL-DUPLICADA'),
        }),
      ),
    );
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
  });

  it('aprova a mesma PT duas vezes ao mesmo tempo sem erro de servidor', async () => {
    const created = await kit.actors.tst.post<DocBody>('/pts', {
      expect: 201,
      kind: 'issue',
      document: 'PT',
      body: ptPayload('PT-VOL-APROVACAO'),
    });
    await kit.actors.tst.put(`/pts/${created.body.id}/signatures`, {
      expect: [200, 201],
      kind: 'transition',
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
    const results = await Promise.all(
      [0, 1].map(() =>
        kit.actors.admin.post(`/pts/${created.body.id}/approve`, {
          expect: [200, 201, 400, 409],
          kind: 'transition',
          body: {},
        }),
      ),
    );
    expect(results.some((result) => result.status < 300)).toBe(true);
    const final = await kit.actors.admin.get<DocBody>(
      `/pts/${created.body.id}`,
      { expect: 200 },
    );
    expect(final.body.status).toBe('Aprovada');
  });

  const issueTreatedArr = async (index: number) => {
    const created = await kit.actors.tst.post<DocBody>('/arrs', {
      expect: 201,
      kind: 'issue',
      document: 'ARR',
      body: {
        titulo: `ARR de volume ${index + 1}`,
        data: today(),
        atividade_principal: 'Corte a frio de tubulação',
        condicao_observada: 'Rebarbas expostas',
        risco_identificado: 'Corte nas mãos',
        nivel_risco: 'medio',
        probabilidade: 'media',
        severidade: 'moderada',
        controles_imediatos: 'Luvas anticorte e lima de acabamento',
        site_id: kit.tenant().siteId,
        responsavel_id: kit.user(Role.TST).id,
        participants: [kit.user(Role.TRABALHADOR).id],
      },
    });
    for (const status of ['analisada', 'tratada']) {
      await kit.actors.tst.patch(`/arrs/${created.body.id}/status`, {
        expect: 200,
        kind: 'transition',
        body: { status },
      });
    }
    return created.body.id;
  };

  it(`gera ${PDF_BATCH} PDFs finais em paralelo e cada um valida no portal`, async () => {
    const ids = await inBatches(PDF_BATCH, PDF_BATCH, issueTreatedArr);
    await Promise.all(
      ids.map((id) =>
        kit.actors.tst.post(`/arrs/${id}/generate-final-pdf`, {
          expect: [200, 201],
          kind: 'issue',
          document: 'ARR (PDF final)',
          body: {},
        }),
      ),
    );
    for (const id of ids) {
      await validateFinalDocument(kit, kit.actors.tst, {
        base: '/arrs',
        id,
        document: 'ARR',
        rendered: true,
      });
    }
  });

  it('gera o mesmo PDF final duas vezes ao mesmo tempo e registra um só', async () => {
    const [id] = await inBatches(1, 1, issueTreatedArr);
    const results = await Promise.all(
      [0, 1].map(() =>
        kit.actors.tst.post(`/arrs/${id}/generate-final-pdf`, {
          // The late request is refused (the document is already final).
          expect: [200, 201, 400, 409],
          kind: 'issue',
          document: 'ARR (PDF final)',
          body: {},
        }),
      ),
    );
    expect(results.some((result) => result.status < 300)).toBe(true);
    await validateFinalDocument(kit, kit.actors.tst, {
      base: '/arrs',
      id,
      document: 'ARR',
      rendered: true,
    });
  });

  it('limita as requisições da empresa e responde 429 com o limite no cabeçalho', async () => {
    // Um plano pequeno, para chegar ao limite sem mil pedidos.
    const plan = process.env.TENANT_RATE_LIMIT_DEFAULT_PLAN;
    process.env.TENANT_RATE_LIMIT_DEFAULT_PLAN = 'STARTER';
    let limited = false;
    let announcedLimit = '';
    try {
      for (let attempt = 0; attempt < 400 && !limited; attempt += 1) {
        const response = await kit.actors.admin.get('/pts', {
          expect: [200, 429],
          kind: 'read',
          query: { page: 1, limit: 1 },
        });
        announcedLimit = String(response.headers['x-ratelimit-limit'] ?? '');
        limited = response.status === 429;
      }
    } finally {
      if (plan === undefined) delete process.env.TENANT_RATE_LIMIT_DEFAULT_PLAN;
      else process.env.TENANT_RATE_LIMIT_DEFAULT_PLAN = plan;
    }
    expect(limited).toBe(true);
    expect(Number(announcedLimit)).toBeGreaterThan(0);
    await restartWindows();
  });

  it('lista os documentos emitidos', async () => {
    for (const path of [
      '/pts',
      '/aprs',
      '/dds',
      '/nonconformities',
      '/rdos',
      '/cats',
    ]) {
      const listed = await kit.actors.admin.get<{ total?: number }>(path, {
        expect: 200,
        query: { page: 1, limit: 50 },
      });
      if (typeof listed.body.total === 'number') {
        expect(listed.body.total).toBeGreaterThanOrEqual(VOLUME);
      }
    }
  });

  it('não registra erro de banco além das colisões provocadas de propósito', () => {
    kit.expectNoQueryErrors([
      // NOWAIT row locks refuse the concurrent approval fast, by design.
      /could not obtain lock on row/,
      /UQ_pts_company_numero/,
      /UQ_rdos_company_numero_active/,
      /UQ_cats_company_numero_active/,
    ]);
  });
});
