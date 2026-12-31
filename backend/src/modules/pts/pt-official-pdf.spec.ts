import type { jsPDF } from 'jspdf';
import type autoTable from 'jspdf-autotable';
import {
  PT_PDF_LAYOUT,
  type StandardAutoTableOptions,
  type StandardChecklistRow,
  type StandardClosingOptions,
  type StandardEvidenceGalleryItem,
  type StandardMetadataField,
  type StandardPdfContext,
} from '../../shared/services/pdf-standard-jspdf';

type AutoTableFn = typeof autoTable;
type EvidenceGalleryOptions = {
  title: string;
  items: StandardEvidenceGalleryItem[];
  resolveImageDataUrl?: (
    item: StandardEvidenceGalleryItem,
    index: number,
  ) => Promise<string | null>;
};

const drawStandardClosingBlock = jest
  .fn<Promise<void>, [StandardPdfContext, StandardClosingOptions]>()
  .mockResolvedValue(undefined);
const drawStandardMetadataGrid = jest.fn<
  void,
  [StandardPdfContext, string, StandardMetadataField[], number?]
>();
const drawStandardNarrativeSection = jest.fn<
  void,
  [StandardPdfContext, string, (string | null)?]
>();
const drawStandardChecklistTable = jest.fn<
  void,
  [StandardPdfContext, AutoTableFn, string, StandardChecklistRow[]]
>();
const drawStandardParticipantTable = jest.fn<
  void,
  [
    StandardPdfContext,
    AutoTableFn,
    string,
    Array<{ name?: string | null; role?: string | null }>,
  ]
>();
const drawStandardEvidenceGallery = jest
  .fn<Promise<void>, [StandardPdfContext, EvidenceGalleryOptions]>()
  .mockResolvedValue(undefined);
const drawStandardAutoTable = jest.fn<
  void,
  [StandardPdfContext, AutoTableFn, StandardAutoTableOptions]
>();

jest.mock('../../shared/services/pdf-standard-jspdf', () => {
  const actual = jest.requireActual<
    typeof import('../../shared/services/pdf-standard-jspdf')
  >('../../shared/services/pdf-standard-jspdf');
  return {
    ...actual,
    drawStandardClosingBlock: (
      ctx: StandardPdfContext,
      options: StandardClosingOptions,
    ) => drawStandardClosingBlock(ctx, options),
    drawStandardMetadataGrid: (
      ctx: StandardPdfContext,
      title: string,
      fields: StandardMetadataField[],
      columns?: number,
    ) => drawStandardMetadataGrid(ctx, title, fields, columns),
    drawStandardNarrativeSection: (
      ctx: StandardPdfContext,
      title: string,
      content?: string | null,
    ) => drawStandardNarrativeSection(ctx, title, content),
    drawStandardChecklistTable: (
      ctx: StandardPdfContext,
      autoTableFn: AutoTableFn,
      title: string,
      rows: StandardChecklistRow[],
    ) => drawStandardChecklistTable(ctx, autoTableFn, title, rows),
    drawStandardParticipantTable: (
      ctx: StandardPdfContext,
      autoTableFn: AutoTableFn,
      title: string,
      participants: Array<{ name?: string | null; role?: string | null }>,
    ) => drawStandardParticipantTable(ctx, autoTableFn, title, participants),
    drawStandardEvidenceGallery: (
      ctx: StandardPdfContext,
      options: EvidenceGalleryOptions,
    ) => drawStandardEvidenceGallery(ctx, options),
    drawStandardAutoTable: (
      ctx: StandardPdfContext,
      autoTableFn: AutoTableFn,
      options: StandardAutoTableOptions,
    ) => drawStandardAutoTable(ctx, autoTableFn, options),
  };
});

import { formatBrDateTime } from '../../shared/services/pdf-standard-jspdf';
import {
  drawPtBlueprint,
  generateOfficialPtPdf,
  type PtPdfSource,
} from './pt-official-pdf';

function makeTestContext(
  overrides: Partial<StandardPdfContext> = {},
): StandardPdfContext {
  return {
    doc: {} as jsPDF,
    y: PT_PDF_LAYOUT.contentTopY,
    layout: PT_PDF_LAYOUT,
    ...overrides,
  };
}

function makeAutoTableMock(): AutoTableFn {
  return jest.fn<ReturnType<AutoTableFn>, Parameters<AutoTableFn>>();
}

function findMetadataGridCall(title: string) {
  return drawStandardMetadataGrid.mock.calls.find(
    ([, gridTitle]) => gridTitle === title,
  );
}

function findAutoTableCall(title: string) {
  return drawStandardAutoTable.mock.calls.find(
    ([, , config]) => config.title === title,
  )?.[2];
}

describe('drawPtBlueprint (server generator)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const basePt: PtPdfSource = {
    id: 'pt-nr',
    numero: 'PT-NR-1',
    titulo: 'PT normativa',
    descricao: 'Atividade em espaço confinado',
    data_hora_inicio: '2026-03-16T08:00:00.000Z',
    data_hora_fim: '2026-03-16T12:00:00.000Z',
    status: 'Aprovada',
    company_id: 'company-1',
    site_id: 'site-1',
    responsavel_id: 'user-1',
    executantes: [],
    trabalho_altura: false,
    espaco_confinado: true,
    trabalho_quente: false,
    eletricidade: false,
    escavacao: false,
    trabalho_espaco_confinado_checklist: [
      { id: 'd', pergunta: 'Atmosfera', resposta: 'Sim' },
    ],
    created_at: '2026-03-16T08:00:00.000Z',
  };

  it('renders only the checklist groups enabled for the PT activity flags', async () => {
    await drawPtBlueprint(
      makeTestContext(),
      makeAutoTableMock(),
      {
        id: 'pt-1',
        numero: 'PT-001',
        titulo: 'Manutenção em altura',
        descricao: 'Troca de luminária',
        data_hora_inicio: '2026-03-16T08:00:00.000Z',
        data_hora_fim: '2026-03-16T12:00:00.000Z',
        status: 'Pendente',
        company_id: 'company-1',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        executantes: [{ id: 'user-1', nome: 'João', funcao: 'Eletricista' }],
        trabalho_altura: true,
        espaco_confinado: false,
        trabalho_quente: false,
        eletricidade: false,
        escavacao: false,
        trabalho_altura_checklist: [
          { id: 'a', pergunta: 'Linha de vida', resposta: 'Sim' },
        ],
        trabalho_eletrico_checklist: [
          { id: 'b', pergunta: 'Bloqueio', resposta: 'Sim' },
        ],
        trabalho_quente_checklist: [
          { id: 'c', pergunta: 'Extintor', resposta: 'Sim' },
        ],
        trabalho_espaco_confinado_checklist: [
          { id: 'd', pergunta: 'Atmosfera', resposta: 'Sim' },
        ],
        trabalho_escavacao_checklist: [
          { id: 'e', pergunta: 'Escoramento', resposta: 'Sim' },
        ],
        created_at: '2026-03-16T08:00:00.000Z',
        site: { nome: 'Obra Norte' },
        responsavel: { nome: 'Responsável' },
      },
      [],
      'PT-2026-001',
      'https://example.com/validar/PT-2026-001?token=tok-1',
    );

    expect(drawStandardChecklistTable).toHaveBeenCalledTimes(1);
    expect(drawStandardChecklistTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'Checklist trabalho em altura',
      expect.anything(),
    );
    expect(drawStandardParticipantTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'Equipe executante (1)',
      [
        expect.objectContaining({
          name: 'João',
          role: 'Eletricista',
        }),
      ],
    );
  });

  it('keeps rendering a legacy checklist group with meaningful answers when flags are absent', async () => {
    await drawPtBlueprint(
      makeTestContext(),
      makeAutoTableMock(),
      {
        id: 'pt-legacy',
        numero: 'PT-LEG-1',
        titulo: 'PT legada',
        descricao: 'Documento legado',
        data_hora_inicio: '2026-03-16T08:00:00.000Z',
        data_hora_fim: '2026-03-16T12:00:00.000Z',
        status: 'Aprovada',
        company_id: 'company-1',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        executantes: [],
        trabalho_altura: false,
        espaco_confinado: false,
        trabalho_quente: false,
        eletricidade: false,
        escavacao: false,
        trabalho_altura_checklist: [{ id: 'a', pergunta: 'Linha de vida' }],
        trabalho_eletrico_checklist: [
          { id: 'b', pergunta: 'Bloqueio', resposta: 'Sim' },
        ],
        trabalho_quente_checklist: [{ id: 'c', pergunta: 'Extintor' }],
        trabalho_espaco_confinado_checklist: [
          { id: 'd', pergunta: 'Atmosfera' },
        ],
        trabalho_escavacao_checklist: [{ id: 'e', pergunta: 'Escoramento' }],
        created_at: '2026-03-16T08:00:00.000Z',
      },
      [],
      'PT-LEG-2026-001',
      'https://example.com/validar/PT-LEG-2026-001?token=tok-1',
    );

    expect(drawStandardChecklistTable).toHaveBeenCalledTimes(1);
    expect(drawStandardChecklistTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'Checklist trabalho elétrico',
      expect.anything(),
    );
  });

  it('renders emergency/rescue grid and medições table when data is present', async () => {
    await drawPtBlueprint(
      makeTestContext(),
      makeAutoTableMock(),
      {
        ...basePt,
        contato_emergencia: 'Brigada (11) 99999-0000',
        plano_resgate: 'Equipe própria com tripé',
        vigia_nome: 'Pedro Lima',
        epis_obrigatorios: ['Cinto', 'Detector'],
        medicoes_atmosfericas: [
          {
            id: 'm1',
            hora: '08:30',
            oxigenio: 20.9,
            inflamaveis_lel: 0,
            co: 2,
            h2s: 0,
            instrumento: 'MX6',
            responsavel: 'Fabio',
          },
        ],
      },
      [],
      'PT-NR-2026-001',
      'https://example.com/validar/PT-NR-2026-001?token=tok-1',
    );

    expect(drawStandardMetadataGrid).toHaveBeenCalledWith(
      expect.anything(),
      'Emergência, resgate e EPIs',
      expect.anything(),
      2,
    );
    expect(drawStandardNarrativeSection).toHaveBeenCalledWith(
      expect.anything(),
      'Plano de resgate',
      'Equipe própria com tripé',
    );
    expect(drawStandardAutoTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ title: 'Medições atmosféricas (NR-33)' }),
    );
  });

  it('skips emergency grid, medições and gallery when data is absent', async () => {
    await drawPtBlueprint(
      makeTestContext(),
      makeAutoTableMock(),
      {
        ...basePt,
        espaco_confinado: false,
        trabalho_espaco_confinado_checklist: [],
      },
      [],
      'PT-NR-2026-002',
      'https://example.com/validar/PT-NR-2026-002?token=tok-1',
    );

    expect(findMetadataGridCall('Emergência, resgate e EPIs')).toBeUndefined();
    expect(findAutoTableCall('Medições atmosféricas (NR-33)')).toBeUndefined();
    expect(drawStandardEvidenceGallery).not.toHaveBeenCalled();
  });

  it('renders evidence gallery with fase labels and closure block only for Encerrada', async () => {
    const resolveEvidencePhotoDataUrl = jest
      .fn()
      .mockResolvedValue('data:image/png;base64,abc');

    await drawPtBlueprint(
      makeTestContext(),
      makeAutoTableMock(),
      {
        ...basePt,
        status: 'Encerrada',
        fotos_evidencia: [
          {
            ref: 'gst:pt-photo:x',
            fase: 'antes',
            legenda: 'Área isolada',
            uploaded_at: '2026-03-16T07:30:00.000Z',
          },
        ],
        encerrado_por: { nome: 'Mariana' },
        data_hora_real_fim: '2026-03-16T11:45:00.000Z',
        condicao_area_encerramento: 'Limpa e liberada',
        observacoes_encerramento: 'Sem pendências',
      },
      [],
      'PT-NR-2026-003',
      'https://example.com/validar/PT-NR-2026-003?token=tok-1',
      { resolveEvidencePhotoDataUrl },
    );

    expect(drawStandardEvidenceGallery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        title: 'Evidências fotográficas da área',
        items: [
          expect.objectContaining({
            title: 'Antes da atividade',
            description: 'Área isolada',
          }),
        ],
      }),
    );
    expect(drawStandardMetadataGrid).toHaveBeenCalledWith(
      expect.anything(),
      'Encerramento e devolução da área',
      expect.anything(),
      2,
    );
    expect(drawStandardNarrativeSection).toHaveBeenCalledWith(
      expect.anything(),
      'Observações de encerramento',
      'Sem pendências',
    );
  });

  it('does not render closure block when PT is not Encerrada even with closure fields', async () => {
    await drawPtBlueprint(
      makeTestContext(),
      makeAutoTableMock(),
      {
        ...basePt,
        status: 'Aprovada',
        condicao_area_encerramento: 'Limpa e liberada',
      },
      [],
      'PT-NR-2026-004',
      'https://example.com/validar/PT-NR-2026-004?token=tok-1',
    );

    expect(
      findMetadataGridCall('Encerramento e devolução da área'),
    ).toBeUndefined();
  });

  it('exposes readiness blockers and coerces governance copy in draft mode', async () => {
    await drawPtBlueprint(
      makeTestContext({ isDraft: true }),
      makeAutoTableMock(),
      {
        ...basePt,
        numero: 'PT-READY-1',
        status: 'Pendente',
        executantes: [],
        contato_emergencia: '',
        plano_resgate: '',
        vigia_nome: '',
        medicoes_atmosfericas: [],
        fotos_evidencia: [],
      },
      [],
      'PT-READY-1',
      '',
    );

    expect(drawStandardAutoTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ title: 'Bloqueios antes da liberação' }),
    );
    expect(drawStandardClosingBlock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        isDraft: true,
        subtitle: 'Confira esta PET pelo QR Code ou pelo link.',
      }),
    );

    const identLabels =
      findMetadataGridCall('Identificação e liberação')?.[2].map(
        (f) => f.label,
      ) ?? [];
    expect(identLabels).toContain('Vigência');
    expect(identLabels).toContain('Prontidão');
    expect(identLabels).not.toContain('Início');
    expect(identLabels).not.toContain('Fim');
    expect(identLabels).not.toContain('APR vinculada');

    const riskLabels =
      findMetadataGridCall('Risco, APR e controles')?.[2].map((f) => f.label) ??
      [];
    expect(riskLabels).toContain('APR vinculada');
    expect(riskLabels).not.toContain('Status de liberação');
  });

  it.each(['Aprovada', 'Encerrada', 'Expirada', 'Cancelada'] as const)(
    'omits blockers table and readiness status cells when PT is %s while keeping factual counts',
    async (status) => {
      await drawPtBlueprint(
        makeTestContext(),
        makeAutoTableMock(),
        {
          ...basePt,
          status,
          apr: { numero: 'APR-01', titulo: 'APR vinculada de altura' },
          executantes: [{ id: 'u-1', nome: 'Pessoa 1' }],
          contato_emergencia: '',
          plano_resgate: '',
          vigia_nome: '',
          medicoes_atmosfericas: [],
          fotos_evidencia: [],
          trabalho_altura: true,
          trabalho_altura_checklist: [
            { id: 'colaboradores_aptos', pergunta: 'Aptos?', resposta: 'Não' },
          ],
        },
        [],
        `PT-CLOSED-${status}`,
        `https://example.com/validar/PT-CLOSED-${status}?token=tok-1`,
      );

      expect(findAutoTableCall('Bloqueios antes da liberação')).toBeUndefined();

      const identLabels =
        findMetadataGridCall('Identificação e liberação')?.[2].map(
          (f) => f.label,
        ) ?? [];
      expect(identLabels).not.toContain('Prontidão');
      expect(identLabels).not.toContain('Início');
      expect(identLabels).not.toContain('Fim');
      expect(identLabels).not.toContain('APR vinculada');

      const riskLabels =
        findMetadataGridCall('Risco, APR e controles')?.[2].map(
          (f) => f.label,
        ) ?? [];
      expect(riskLabels).toContain('APR vinculada');
      expect(riskLabels).not.toContain('Status de liberação');

      expect(findMetadataGridCall('Prontidão operacional')).toBeDefined();

      const allValues = drawStandardMetadataGrid.mock.calls.flatMap(
        ([, , fields]) => fields.map((f) => String(f.value ?? '')),
      );
      for (const value of allValues) {
        expect(value).not.toMatch(/Bloqueada|Com pendências|Pronta/);
      }
    },
  );

  it('formats singular/plural readiness messages and residual risk codes in Portuguese', async () => {
    await drawPtBlueprint(
      makeTestContext({ isDraft: true }),
      makeAutoTableMock(),
      {
        ...basePt,
        status: 'Pendente',
        espaco_confinado: false,
        trabalho_altura: true,
        trabalho_altura_checklist: [
          { id: 'colaboradores_aptos', pergunta: 'Aptos?' },
          { id: 'linha_vida', pergunta: 'Linha de vida', resposta: 'Não' },
        ],
        executantes: [{ id: 'user-1', nome: 'Pessoa 1' }],
        residual_risk: 'CRITICAL',
      },
      [],
      'PT-PLURAL-1',
      '',
    );

    const blockersSingular = findAutoTableCall('Bloqueios antes da liberação');
    const singularIssues = (blockersSingular?.body ?? []).map((row) =>
      String(row[0] ?? ''),
    );
    expect(singularIssues).toContain('1 item de checklist sem resposta.');
    expect(singularIssues).toContain(
      '1 resposta bloqueante exige revisão (medida de controle ou motivo de N/A).',
    );
    expect(singularIssues).toContain('1 assinatura pendente.');
    expect(singularIssues.join(' ')).not.toMatch(/\(s\)|\(ns\)/);

    const residualField = findMetadataGridCall(
      'Risco, APR e controles',
    )?.[2].find((f) => f.label === 'Risco residual');
    expect(residualField?.value).toBe('Crítico');

    jest.clearAllMocks();
    await drawPtBlueprint(
      makeTestContext({ isDraft: true }),
      makeAutoTableMock(),
      {
        ...basePt,
        status: 'Pendente',
        espaco_confinado: false,
        trabalho_altura: true,
        trabalho_altura_checklist: [
          { id: 'colaboradores_aptos', pergunta: 'Aptos?' },
          { id: 'protecao_area', pergunta: 'Proteção?' },
          { id: 'linha_vida', pergunta: 'Linha de vida', resposta: 'Não' },
          { id: 'ancoragem', pergunta: 'Ancoragem', resposta: 'Não' },
        ],
        executantes: [{ id: 'u-2', nome: 'Pessoa 2' }],
      },
      [],
      'PT-PLURAL-2',
      '',
    );

    const blockersPlural = findAutoTableCall('Bloqueios antes da liberação');
    const pluralIssues = (blockersPlural?.body ?? []).map((row) =>
      String(row[0] ?? ''),
    );
    expect(pluralIssues).toContain('2 itens de checklist sem resposta.');
    expect(pluralIssues).toContain(
      '2 respostas bloqueantes exigem revisão (medida de controle ou motivo de N/A).',
    );
    expect(pluralIssues).toContain('2 assinaturas pendentes.');
    expect(pluralIssues.join(' ')).not.toMatch(/\(s\)|\(ns\)/);

    for (const [code, label] of [
      ['LOW', 'Baixo'],
      ['MEDIUM', 'Médio'],
      ['HIGH', 'Alto'],
      ['CRITICAL', 'Crítico'],
    ] as const) {
      jest.clearAllMocks();
      await drawPtBlueprint(
        makeTestContext(),
        makeAutoTableMock(),
        {
          ...basePt,
          status: 'Aprovada',
          residual_risk: code,
        },
        [],
        `PT-RISK-${code}`,
        `https://example.com/validar/PT-RISK-${code}?token=tok-1`,
      );
      const grid = findMetadataGridCall('Risco, APR e controles');
      expect(grid?.[2].find((f) => f.label === 'Risco residual')?.value).toBe(
        label,
      );
    }
  });

  it('recusa gerar PDF oficial sem URL de validação pública e formata horários em America/Sao_Paulo independente do TZ UTC', async () => {
    await expect(
      generateOfficialPtPdf(basePt, [], { isDraft: false }),
    ).rejects.toThrow(/URL de validação pública obrigatória/i);

    const prevTz = process.env.TZ;
    process.env.TZ = 'UTC';
    try {
      expect(
        formatBrDateTime('2026-07-10T01:30:00.000Z', {
          defaultMidnightForDateOnly: true,
        }),
      ).toBe('09/07/2026 22:30');
      expect(
        formatBrDateTime(new Date('2026-07-10T01:30:00.000Z'), {
          defaultMidnightForDateOnly: true,
        }),
      ).toBe('09/07/2026 22:30');
    } finally {
      if (prevTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = prevTz;
      }
    }
  });

  it('renderiza layout completo de PET NR-33 mantendo rascunho de PT comum inalterado', async () => {
    await drawPtBlueprint(
      makeTestContext({ isDraft: true }),
      makeAutoTableMock(),
      {
        ...basePt,
        espaco_confinado: false,
      },
      [],
      'PT-ORD-1',
      '',
    );
    expect(drawStandardClosingBlock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        subtitle: 'Confira esta PT pelo QR Code ou pelo link.',
      }),
    );

    jest.clearAllMocks();

    await drawPtBlueprint(
      makeTestContext(),
      makeAutoTableMock(),
      {
        ...basePt,
        numero: 'PET-NR33-1',
        titulo: 'Limpeza de silo GR-03',
        status: 'Encerrada',
        identificacao_espaco_confinado: 'Silo GR-03 - Acesso superior',
        objetivo_entrada: 'Remoção de incrustações e inspeção',
        aprovado_em: '2026-06-15T08:15:00.000Z',
        motivo_encerramento: 'Atividades concluídas',
        data_hora_real_fim: '2026-06-15T16:10:00.000Z',
        condicao_area_encerramento: 'Silo bloqueado e sem pendências',
        encerrado_por: { nome: 'Carlos Supervisor' },
        apr: {
          numero: 'APR-NR33-01',
          titulo: 'APR Espaço Confinado',
          risk_items: [
            {
              atividade: 'Entrada no silo',
              agente_ambiental: 'Atmosfera IPVS',
              fonte_circunstancia: 'Vapores orgânicos',
              medidas_prevencao: 'Ventilação forçada contínua',
            },
          ],
        },
        aprovado_por_id: 'sup-1',
        aprovado_por: { nome: 'Carlos Supervisor' },
        supervisores_entrada: [
          {
            id: 'sup-1',
            nome: 'Carlos Supervisor',
            funcao: 'Engenheiro de Segurança do Trabalho',
          },
        ],
        vigias: [
          { id: 'vig-1', nome: 'Bruno Vigia', funcao: 'Técnico em Segurança' },
        ],
        executantes: [
          { id: 'exec-1', nome: 'Marcos Silva', funcao: 'Caldeireiro' },
        ],
        medicoes_atmosfericas: [
          {
            id: 'm-init',
            tipo: 'inicial',
            hora: '08:05',
            registrado_em: '2026-06-15T11:05:00.000Z',
            oxigenio: 20.9,
            inflamaveis_lel: 0,
            co: 0,
            h2s: 0,
            instrumento: 'Detector MultiGás',
            calibracao_valida_ate: '2026-12-31',
            medido_por_id: 'sup-1',
            responsavel: 'Carlos Supervisor',
          },
          {
            id: 'm-ext-1',
            tipo: 'durante',
            hora: '15:30',
            registrado_em: '2026-06-15T18:30:00.000Z',
            oxigenio: 20.8,
            inflamaveis_lel: 0,
            co: 1,
            h2s: 0,
            instrumento: 'Detector MultiGás',
            calibracao_valida_ate: '2026-12-31',
            medido_por_id: 'sup-1',
            responsavel: 'Carlos Supervisor',
          },
        ],
        prorrogacoes: [
          {
            prorrogado_por_id: 'sup-1',
            prorrogado_por: {
              nome: 'Carlos Supervisor',
              funcao: 'Engenheiro de Segurança do Trabalho',
            },
            data_hora_fim_anterior: '2026-06-15T16:00:00.000Z',
            nova_data_hora_fim: '2026-06-15T18:00:00.000Z',
            mesmas_atividades_e_riscos: true,
            intervalos_parada_retomada: '12:00 às 13:00',
            mesmos_trabalhadores_vigias_supervisores: true,
            continuidade_e_substituicoes: 'Mesma equipe',
            monitoramento_continuo_atmosfera: true,
            presenca_continua_vigia: true,
            medidas_prevencao_reavaliadas: true,
            leitura_id: 'm-ext-1',
            created_at: '2026-06-15T18:30:00.000Z',
          },
        ],
      },
      [
        {
          user_id: 'sup-1',
          type: 'drawn',
          signed_at: '2026-06-15T08:00:00.000Z',
          user: { nome: 'Carlos Supervisor', funcao: 'Outro Cargo Divergente' },
        },
        {
          user_id: 'vig-1',
          type: 'drawn',
          signed_at: '2026-06-15T08:01:00.000Z',
          user: { nome: 'Bruno Vigia', funcao: 'Técnico em Segurança' },
        },
        {
          user_id: 'exec-1',
          type: 'drawn',
          signed_at: '2026-06-15T08:02:00.000Z',
          user: { nome: 'Marcos Silva', funcao: 'Eletricista' },
        },
      ],
      'PET-2026-015',
      'https://example.com/validar/PET-2026-015?token=tok-pet',
    );

    const identFields =
      findMetadataGridCall('Identificação e liberação')?.[2] ?? [];
    expect(identFields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'Espaço confinado',
          value: 'Silo GR-03 - Acesso superior',
        }),
        expect.objectContaining({
          label: 'Objetivo da entrada',
          value: 'Remoção de incrustações e inspeção',
        }),
      ]),
    );
    const emergencyFields =
      findMetadataGridCall('Emergência, resgate e EPIs')?.[2] ?? [];
    expect(emergencyFields.some((f) => f.label === 'Vigia NR-33')).toBe(false);

    const approvalFields =
      findMetadataGridCall('Cadeia de aprovação')?.[2] ?? [];
    expect(approvalFields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'Aprovado por',
          value: 'Carlos Supervisor',
        }),
      ]),
    );
    expect(approvalFields.some((f) => String(f.label).includes('(ID)'))).toBe(
      false,
    );

    const readingsGrid =
      findMetadataGridCall('Controle atmosférico e monitoramento')?.[2] ?? [];
    expect(readingsGrid).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'Limites NR-33 / NR-15',
          value:
            'O₂ de 19,5% a 23,0% · inflamáveis abaixo de 10% do LIE · CO até 39 ppm · H₂S até 8 ppm',
        }),
      ]),
    );
    const readingsTable = findAutoTableCall('Medições atmosféricas (NR-33)');
    expect(readingsTable?.head[0]).toContain('Data / Hora');
    expect(String(readingsTable?.body[0]?.[2])).toBe('15/06/2026 08:05');
    expect(String(readingsTable?.body[0]?.[3])).toBe('20,9');

    const closureFields =
      findMetadataGridCall('Encerramento e devolução da área')?.[2] ?? [];
    expect(closureFields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'Motivo do encerramento (NR-33)',
          value: 'Atividades concluídas',
        }),
      ]),
    );
    expect(drawStandardParticipantTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'Supervisores de entrada (1)',
      expect.any(Array),
    );
    expect(drawStandardParticipantTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'Vigias designados (1)',
      expect.any(Array),
    );
    expect(drawStandardParticipantTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'Trabalhadores autorizados / Executantes (1)',
      expect.any(Array),
    );
    expect(
      findAutoTableCall('Perigos identificados e medidas de controle (NR-33)'),
    ).toBeDefined();
    const extensionsTable = findAutoTableCall(
      'Prorrogações da PET (NR-33 item 33.5.12.1)',
    );
    expect(extensionsTable).toBeDefined();
    const extJoined = (extensionsTable?.body ?? [])
      .flat()
      .map((cell) => String(cell))
      .join(' | ');
    expect(extJoined).not.toContain('m-ext-1');
    expect(extJoined).not.toContain('->');
    expect(extJoined).toContain('de 15/06/2026 13:00 até 15/06/2026 15:00');
    expect(extJoined).toContain('O₂ 20,8%');

    const closingCall = drawStandardClosingBlock.mock.calls.at(-1)?.[1];
    expect(closingCall?.subtitle).toBe(
      'Confira esta PET pelo QR Code ou pelo link.',
    );
    expect((closingCall?.signatures ?? []).map((s) => s.role)).toEqual([
      'Engenheiro de Segurança do Trabalho',
      'Técnico em Segurança',
      'Caldeireiro',
    ]);
  });

  it('usa data de aprovação no cabeçalho da PET e nome do aprovador sem ID na PT comum', async () => {
    const prevTz = process.env.TZ;
    process.env.TZ = 'UTC';
    try {
      const petPdf = await generateOfficialPtPdf(
        {
          ...basePt,
          espaco_confinado: true,
          status: 'Encerrada',
          data_hora_inicio: '2026-06-15T12:00:00.000Z',
          aprovado_em: '2026-06-15T11:50:00.000Z',
          aprovado_por_id: 'uuid-aprovador-1',
          aprovado_por: { nome: 'Carlos Supervisor' },
          identificacao_espaco_confinado: 'Tanque T-01',
          objetivo_entrada: 'Inspeção',
          supervisores_entrada: [{ id: 'sup-1', nome: 'Carlos Supervisor' }],
          vigias: [{ id: 'vig-1', nome: 'Bruno Vigia' }],
          executantes: [{ id: 'exec-1', nome: 'Marcos Silva' }],
          medicoes_atmosfericas: [
            {
              id: 'm1',
              tipo: 'inicial',
              registrado_em: '2026-06-15T11:40:00.000Z',
              oxigenio: 20.9,
              inflamaveis_lel: 0,
              co: 0,
              h2s: 0,
              instrumento: 'MX6',
              responsavel: 'Carlos Supervisor',
            },
          ],
        },
        [],
        {
          code: 'PT-2026-015',
          validationCode: 'PT-2026-015',
          validationUrl:
            'https://example.com/validar/PT-2026-015?token=tok-pet',
          isDraft: false,
        },
      );
      expect(petPdf.buffer.length).toBeGreaterThan(0);

      jest.clearAllMocks();
      await drawPtBlueprint(
        makeTestContext(),
        makeAutoTableMock(),
        {
          ...basePt,
          espaco_confinado: false,
          status: 'Aprovada',
          aprovado_por_id: 'uuid-aprovador-raw',
          aprovado_por: { nome: 'Eng. Paula Aprovadora' },
          aprovado_em: '2026-06-15T11:50:00.000Z',
        },
        [],
        'PT-ORD-APPROVER',
        'https://example.com/validar/PT-ORD-APPROVER?token=tok-ord',
      );
      const ordApprovalFields =
        findMetadataGridCall('Cadeia de aprovação')?.[2] ?? [];
      expect(ordApprovalFields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            label: 'Aprovado por',
            value: 'Eng. Paula Aprovadora',
          }),
        ]),
      );
      expect(
        ordApprovalFields.some((f) =>
          String(f.value).includes('uuid-aprovador'),
        ),
      ).toBe(false);
    } finally {
      if (prevTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = prevTz;
      }
    }
  });

  it('renderiza seção Controle de entradas e saídas (NR-33) com eventos, correções, intervalos e contagem final 0 apenas na PET', async () => {
    await drawPtBlueprint(
      makeTestContext(),
      makeAutoTableMock(),
      {
        ...basePt,
        espaco_confinado: true,
        status: 'Encerrada',
        identificacao_espaco_confinado: 'Tanque TQ-02',
        objetivo_entrada: 'Inspeção interna',
        supervisores_entrada: [{ id: 'sup-1', nome: 'Carlos Supervisor' }],
        vigias: [{ id: 'vig-1', nome: 'Bruno Vigia' }],
        executantes: [
          { id: 'exec-1', nome: 'Marcos Silva', funcao: 'Soldador' },
        ],
        acessos: [
          {
            id: 'acc-1',
            pt_id: basePt.id,
            tipo: 'entrada',
            executante_id: 'exec-1',
            executante: {
              id: 'exec-1',
              nome: 'Marcos Silva',
              funcao: 'Soldador',
            },
            registrado_por_id: 'vig-1',
            registrado_por: {
              id: 'vig-1',
              nome: 'Bruno Vigia',
              funcao: 'Vigia',
            },
            observacao: 'Com detector multigás',
            registrado_em: '2026-06-15T12:05:00.000Z',
          },
          {
            id: 'acc-2',
            pt_id: basePt.id,
            tipo: 'parada',
            motivo: 'Intervalo de almoço',
            registrado_por_id: 'vig-1',
            registrado_por: {
              id: 'vig-1',
              nome: 'Bruno Vigia',
              funcao: 'Vigia',
            },
            registrado_em: '2026-06-15T15:00:00.000Z',
          },
          {
            id: 'acc-3',
            pt_id: basePt.id,
            tipo: 'correcao',
            referencia_acesso_id: 'acc-2',
            motivo: 'Horário real foi ajuste operacional',
            registrado_por_id: 'sup-1',
            registrado_por: {
              id: 'sup-1',
              nome: 'Carlos Supervisor',
              funcao: 'Supervisor',
            },
            registrado_em: '2026-06-15T15:02:00.000Z',
          },
          {
            id: 'acc-4',
            pt_id: basePt.id,
            tipo: 'parada',
            motivo: 'Almoço oficial',
            registrado_por_id: 'vig-1',
            registrado_por: {
              id: 'vig-1',
              nome: 'Bruno Vigia',
              funcao: 'Vigia',
            },
            registrado_em: '2026-06-15T15:10:00.000Z',
          },
          {
            id: 'acc-5',
            pt_id: basePt.id,
            tipo: 'retomada',
            observacao: 'Retorno autorizado',
            registrado_por_id: 'sup-1',
            registrado_por: {
              id: 'sup-1',
              nome: 'Carlos Supervisor',
              funcao: 'Supervisor',
            },
            registrado_em: '2026-06-15T16:10:00.000Z',
          },
          {
            id: 'acc-6',
            pt_id: basePt.id,
            tipo: 'saida',
            executante_id: 'exec-1',
            executante: {
              id: 'exec-1',
              nome: 'Marcos Silva',
              funcao: 'Soldador',
            },
            registrado_por_id: 'vig-1',
            registrado_por: {
              id: 'vig-1',
              nome: 'Bruno Vigia',
              funcao: 'Vigia',
            },
            observacao: 'Saída final do turno',
            registrado_em: '2026-06-15T20:00:00.000Z',
          },
        ],
      },
      [],
      'PET-LOG-001',
      'https://example.com/validar/PET-LOG-001?token=tok',
    );

    const accessTable = findAutoTableCall(
      'Controle de entradas e saídas (NR-33)',
    );
    expect(accessTable).toBeDefined();
    const joined = (accessTable?.body ?? [])
      .flat()
      .map((cell) => String(cell))
      .join(' | ');
    expect(joined).toContain('Marcos Silva');
    expect(joined).toContain('Bruno Vigia');
    expect(joined).toContain('Com detector multigás');
    expect(joined).toContain('[Corrigido]');
    expect(joined).toContain('Correção');

    const narrativeMatch = drawStandardNarrativeSection.mock.calls.find(
      (call) => call[1] === 'Resumo de fechamento de acessos (NR-33)',
    );
    expect(narrativeMatch?.[2]).toContain('0 trabalhadores');
    expect(narrativeMatch?.[2]).toContain('Almoço oficial');

    const readingsTable = findAutoTableCall('Medições atmosféricas (NR-33)');
    if (readingsTable) {
      expect(readingsTable.head?.[0]).toContain('LIE (%)');
      expect(readingsTable.head?.[0]).not.toContain('LEL (%)');
    }

    // PT comum não renderiza seção de acessos do vigia
    jest.clearAllMocks();
    await drawPtBlueprint(
      makeTestContext(),
      makeAutoTableMock(),
      { ...basePt, espaco_confinado: false },
      [],
      'PT-COMUM-NO-ACCESS',
      'https://example.com/validar/PT-COMUM?token=tok',
    );
    expect(
      findAutoTableCall('Controle de entradas e saídas (NR-33)'),
    ).toBeUndefined();
  });

  it('usa título e contagem em andamento para PET não encerrada, e exibe abandono sem hora de término quando encerrada após abandono', async () => {
    await drawPtBlueprint(
      makeTestContext(),
      makeAutoTableMock(),
      {
        ...basePt,
        espaco_confinado: true,
        status: 'Aprovada',
        identificacao_espaco_confinado: 'Tanque TQ-03',
        objetivo_entrada: 'Inspeção interna',
        supervisores_entrada: [{ id: 'sup-1', nome: 'Carlos Supervisor' }],
        vigias: [{ id: 'vig-1', nome: 'Bruno Vigia' }],
        executantes: [
          { id: 'exec-1', nome: 'Marcos Silva', funcao: 'Soldador' },
        ],
        medicoes_atmosfericas: [
          {
            tipo: 'inicial',
            hora: '08:40',
            oxigenio: 20.9,
            inflamaveis_lel: 0,
            co: 0,
            h2s: 0,
            instrumento: 'MX6',
            calibracao_valida_ate: '2027-06-01',
            responsavel: 'Carlos Supervisor',
          },
        ],
        acessos: [
          {
            id: 'a-1',
            tipo: 'entrada',
            executante_id: 'exec-1',
            executante: { id: 'exec-1', nome: 'Marcos Silva' },
            registrado_por_id: 'vig-1',
            registrado_por: { id: 'vig-1', nome: 'Bruno Vigia' },
            registrado_em: '2026-06-15T12:05:00.000Z',
          },
        ],
      },
      [],
      'PET-OPEN-001',
      'https://example.com/validar/PET-OPEN-001?token=tok',
    );

    const openReadingsTable = findAutoTableCall(
      'Medições atmosféricas (NR-33)',
    );
    expect(openReadingsTable?.head?.[0]).toContain('LIE (%)');
    expect(openReadingsTable?.head?.[0]).not.toContain('LEL (%)');

    const openSummary = drawStandardNarrativeSection.mock.calls.find(
      (call) => call[1] === 'Resumo dos acessos (NR-33)',
    );
    expect(openSummary?.[2]).toContain(
      'Trabalhadores dentro do espaço confinado no momento deste documento: 1 trabalhador.',
    );
    expect(
      drawStandardNarrativeSection.mock.calls.find(
        (call) => call[1] === 'Resumo de fechamento de acessos (NR-33)',
      ),
    ).toBeUndefined();

    // PET encerrada após abandono: exibe o abandono e motivo sem horário de término
    jest.clearAllMocks();
    await drawPtBlueprint(
      makeTestContext(),
      makeAutoTableMock(),
      {
        ...basePt,
        espaco_confinado: true,
        status: 'Encerrada',
        motivo_encerramento: 'Condição não prevista',
        identificacao_espaco_confinado: 'Tanque TQ-03',
        objetivo_entrada: 'Inspeção interna',
        supervisores_entrada: [{ id: 'sup-1', nome: 'Carlos Supervisor' }],
        vigias: [{ id: 'vig-1', nome: 'Bruno Vigia' }],
        executantes: [
          { id: 'exec-1', nome: 'Marcos Silva', funcao: 'Soldador' },
        ],
        acessos: [
          {
            id: 'a-1',
            tipo: 'entrada',
            executante_id: 'exec-1',
            executante: { id: 'exec-1', nome: 'Marcos Silva' },
            registrado_por_id: 'vig-1',
            registrado_por: { id: 'vig-1', nome: 'Bruno Vigia' },
            registrado_em: '2026-06-15T12:05:00.000Z',
          },
          {
            id: 'a-2',
            tipo: 'abandono',
            motivo: 'Gás detectado acima do limite',
            registrado_por_id: 'vig-1',
            registrado_por: { id: 'vig-1', nome: 'Bruno Vigia' },
            registrado_em: '2026-06-15T13:15:00.000Z',
          },
          {
            id: 'a-3',
            tipo: 'saida',
            executante_id: 'exec-1',
            executante: { id: 'exec-1', nome: 'Marcos Silva' },
            registrado_por_id: 'vig-1',
            registrado_por: { id: 'vig-1', nome: 'Bruno Vigia' },
            registrado_em: '2026-06-15T13:18:00.000Z',
          },
        ],
      },
      [],
      'PET-ABANDONO-001',
      'https://example.com/validar/PET-ABANDONO-001?token=tok',
    );

    const closedSummary = drawStandardNarrativeSection.mock.calls.find(
      (call) => call[1] === 'Resumo de fechamento de acessos (NR-33)',
    );
    expect(closedSummary?.[2]).toContain('Abandono');
    expect(closedSummary?.[2]).toContain('Gás detectado acima do limite');
    expect(closedSummary?.[2]).not.toContain('em aberto');
    expect(closedSummary?.[2]).not.toContain('–');
    expect(closedSummary?.[2]).toContain(
      'Contagem final no espaço confinado: 0 trabalhadores.',
    );
  });
});
