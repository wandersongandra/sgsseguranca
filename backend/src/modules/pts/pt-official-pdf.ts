import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  PtChecklistFieldName,
  PtChecklistItemLike,
  summarizePtChecklistSection,
} from './pt-checklist-rules';
import {
  formatCountLabel,
  getPtReadinessDisplay,
  isClosedPtStatus,
} from './pt-display';
import {
  applyPtWinAnsiFallbackToDoc,
  buildPtPdfFilename,
  extractPtCompanyCnpj,
  formatPtPdfDate,
  formatPtPdfDateTime,
  formatPtResidualRiskLabel,
  PtPdfDocLike,
  resolvePtCompanyNameWithoutCnpj,
  sanitizePtPdfText,
} from './pt-pdf-format';
import {
  applyPtFooterAndWatermark,
  applyPtInstitutionalHeader,
  createPtPdfContext,
  drawPtChecklistTable,
  drawPtEvidenceGallery,
  drawPtMetadataGrid,
  drawPtNarrativeSection,
  drawPtParticipantTable,
  drawPtSemanticTable,
  PtAutoTableFn,
  PtMetadataField,
  PtPdfContext,
} from './pt-pdf-primitives';
import {
  drawPtGovernanceClosingBlock,
  PtAuthoritySignature,
} from './pt-pdf-closing';

export type PtPdfChecklistItem = PtChecklistItemLike & {
  secao?: 'basica' | 'adicional';
};

export type PtPdfEvidencePhoto = {
  ref?: string;
  fase: string;
  legenda?: string;
  uploaded_at?: string | Date | null;
};

export type PtPdfAtmosphericReading = {
  id?: string;
  hora?: string;
  oxigenio?: number;
  inflamaveis_lel?: number;
  co?: number;
  h2s?: number;
  instrumento?: string;
  responsavel?: string;
};

export type PtPdfSignatureInput = {
  id?: string;
  user_id?: string | null;
  type?: string | null;
  signature_data?: string | null;
  signature_hash?: string | null;
  signed_at?: string | Date | null;
  created_at?: string | Date | null;
  user?: {
    nome?: string | null;
    funcao?: string | null;
  } | null;
};

export type PtPdfSource = {
  id: string;
  numero?: string | null;
  titulo?: string | null;
  descricao?: string | null;
  data_hora_inicio?: string | Date | null;
  data_hora_fim?: string | Date | null;
  status?: string | null;
  company_id?: string | null;
  company?: {
    razao_social?: string | null;
    cnpj?: string | null;
    logo_url?: string | null;
  } | null;
  site_id?: string | null;
  site?: { nome?: string | null } | null;
  apr_id?: string | null;
  apr?: { numero?: string | null; titulo?: string | null } | null;
  responsavel_id?: string | null;
  responsavel?: { nome?: string | null } | null;
  executantes?: Array<{
    id?: string | null;
    nome?: string | null;
    funcao?: string | null;
  }> | null;
  trabalho_altura?: boolean;
  espaco_confinado?: boolean;
  trabalho_quente?: boolean;
  eletricidade?: boolean;
  escavacao?: boolean;
  initial_risk?: string | number | null;
  residual_risk?: string | null;
  probability?: number | null;
  severity?: number | null;
  exposure?: number | null;
  control_evidence?: boolean;
  control_description?: string | null;
  contato_emergencia?: string | null;
  ponto_encontro?: string | null;
  vigia?: { nome?: string | null } | null;
  vigia_nome?: string | null;
  plano_resgate?: string | null;
  epis_obrigatorios?: string[] | null;
  analise_risco_rapida_checklist?: PtPdfChecklistItem[] | null;
  analise_risco_rapida_observacoes?: string | null;
  recomendacoes_gerais_checklist?: PtPdfChecklistItem[] | null;
  trabalho_altura_checklist?: PtPdfChecklistItem[] | null;
  trabalho_eletrico_checklist?: PtPdfChecklistItem[] | null;
  trabalho_quente_checklist?: PtPdfChecklistItem[] | null;
  trabalho_espaco_confinado_checklist?: PtPdfChecklistItem[] | null;
  trabalho_escavacao_checklist?: PtPdfChecklistItem[] | null;
  medicoes_atmosfericas?: PtPdfAtmosphericReading[] | null;
  fotos_evidencia?: PtPdfEvidencePhoto[] | null;
  encerrado_por?: { nome?: string | null } | null;
  data_hora_real_fim?: string | Date | null;
  condicao_area_encerramento?: string | null;
  observacoes_encerramento?: string | null;
  aprovado_por_id?: string | null;
  aprovado_em?: string | Date | null;
  aprovado_motivo?: string | null;
  reprovado_por_id?: string | null;
  reprovado_em?: string | Date | null;
  reprovado_motivo?: string | null;
  auditado_por_id?: string | null;
  auditado_por?: { nome?: string | null } | null;
  data_auditoria?: string | Date | null;
  resultado_auditoria?: string | null;
  notas_auditoria?: string | null;
  final_pdf_hash_sha256?: string | null;
  created_at?: string | Date | null;
};

export type PtBlueprintOptions = {
  resolveEvidencePhotoDataUrl?: (photoIndex: number) => Promise<string | null>;
  finalPdfHash?: string | null;
};

export type OfficialPtPdfOptions = PtBlueprintOptions & {
  code?: string;
  validationCode?: string;
  validationUrl?: string;
  isDraft?: boolean;
  logoDataUrl?: string | null;
  generatedAt?: Date | string;
  docFactory?: () => PtPdfDocLike;
  onDocCreated?: (doc: PtPdfDocLike) => void;
};

type PtChecklistGroup = {
  title: string;
  field: PtChecklistFieldName;
  enabled: boolean;
  items?: PtPdfChecklistItem[];
};

type PtReadinessBlocker = {
  issue: string;
  action: string;
};

type PtReadinessSummary = {
  blockers: PtReadinessBlocker[];
  unanswered: number;
  adverse: number;
  pendingSignatures: number;
  requiredSignatureCount: number;
  signedCount: number;
  beforeEvidenceCount: number;
  atmosphericReadingsCount: number;
  selectedActivities: string[];
  ready: boolean;
  monitoringLabel: string;
};

const PT_EVIDENCE_FASE_LABELS: Record<string, string> = {
  antes: 'Antes da atividade',
  durante: 'Durante a atividade',
  depois: 'Depois da atividade',
};

export function buildPtDocumentCode(
  pt: Pick<
    PtPdfSource,
    'id' | 'numero' | 'titulo' | 'data_hora_inicio' | 'created_at'
  >,
): string {
  const numero = String(pt.numero ?? '').trim();
  if (numero) {
    return numero;
  }

  const rawDate = pt.data_hora_inicio ?? pt.created_at;
  const candidateDate = rawDate ? new Date(rawDate) : new Date();
  const year = Number.isNaN(candidateDate.getTime())
    ? new Date().getFullYear()
    : candidateDate.getFullYear();
  const reference = String(pt.id || pt.titulo || 'PT')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-8)
    .toUpperCase();

  return `PT-${year}-${reference || String(Date.now()).slice(-6)}`;
}

function hasMeaningfulChecklistContent(items?: PtPdfChecklistItem[]): boolean {
  return (
    items?.some(
      (item) => Boolean(item.resposta) || Boolean(item.justificativa?.trim()),
    ) ?? false
  );
}

function buildCriticality(pt: PtPdfSource): string {
  const hazardCount = [
    pt.trabalho_altura,
    pt.espaco_confinado,
    pt.trabalho_quente,
    pt.eletricidade,
    pt.escavacao,
  ].filter(Boolean).length;

  if (hazardCount >= 2) return 'Crítica (atividades simultâneas)';
  if (hazardCount === 1) return 'Alta';
  return 'Padrão';
}

function resolveVisibleChecklistGroups(pt: PtPdfSource): PtChecklistGroup[] {
  const groups: PtChecklistGroup[] = [
    {
      title: 'Checklist trabalho em altura',
      field: 'trabalho_altura_checklist',
      enabled: Boolean(pt.trabalho_altura),
      items: pt.trabalho_altura_checklist ?? undefined,
    },
    {
      title: 'Checklist trabalho elétrico',
      field: 'trabalho_eletrico_checklist',
      enabled: Boolean(pt.eletricidade),
      items: pt.trabalho_eletrico_checklist ?? undefined,
    },
    {
      title: 'Checklist trabalho a quente',
      field: 'trabalho_quente_checklist',
      enabled: Boolean(pt.trabalho_quente),
      items: pt.trabalho_quente_checklist ?? undefined,
    },
    {
      title: 'Checklist espaço confinado',
      field: 'trabalho_espaco_confinado_checklist',
      enabled: Boolean(pt.espaco_confinado),
      items: pt.trabalho_espaco_confinado_checklist ?? undefined,
    },
    {
      title: 'Checklist escavação',
      field: 'trabalho_escavacao_checklist',
      enabled: Boolean(pt.escavacao),
      items: pt.trabalho_escavacao_checklist ?? undefined,
    },
  ];
  const hasSelectedActivity = groups.some((group) => group.enabled);
  return groups.filter((group) => {
    if (!group.items?.length) return false;
    if (group.enabled) return true;
    return !hasSelectedActivity && hasMeaningfulChecklistContent(group.items);
  });
}

function normalizeAnswer(value?: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function resolveAtmosphericMonitoringLabel(items?: PtPdfChecklistItem[]): string {
  const checklist = items || [];
  const findAnswer = (id: string) =>
    normalizeAnswer(checklist.find((item) => item.id === id)?.resposta);

  if (findAnswer('monitoramento_continuo') === 'sim') return 'Contínuo';
  if (findAnswer('monitoramento_periodico') === 'sim') return 'Periódico';
  if (findAnswer('monitoramento_durante') === 'sim') {
    return 'Durante a atividade';
  }
  return 'Não definido no checklist';
}

function collectSelectedActivities(pt: PtPdfSource): string[] {
  const labels: Array<[boolean | undefined, string]> = [
    [pt.trabalho_altura, 'Trabalho em altura'],
    [pt.espaco_confinado, 'Espaço confinado'],
    [pt.trabalho_quente, 'Trabalho a quente'],
    [pt.eletricidade, 'Eletricidade'],
    [pt.escavacao, 'Escavação'],
  ];
  return labels.filter(([enabled]) => Boolean(enabled)).map(([, label]) => label);
}

function countSignatureProgress(
  pt: PtPdfSource,
  signatures: PtPdfSignatureInput[],
): { required: number; signed: number; pending: number } {
  const workerIds = [
    pt.responsavel_id,
    ...(pt.executantes || []).map((executante) => executante.id),
  ].filter(Boolean) as string[];
  const uniqueWorkerIds = Array.from(new Set(workerIds));
  const signedIds = new Set(
    signatures
      .map((signature) => signature.user_id)
      .filter((userId): userId is string => Boolean(userId)),
  );
  const signed = uniqueWorkerIds.filter((userId) => signedIds.has(userId)).length;
  return {
    required: uniqueWorkerIds.length,
    signed,
    pending: Math.max(0, uniqueWorkerIds.length - signed),
  };
}

function appendCoreFieldBlockers(
  pt: PtPdfSource,
  selectedActivities: string[],
  pendingSignatures: number,
  beforeEvidenceCount: number,
  blockers: PtReadinessBlocker[],
): void {
  const rules: Array<[boolean, string, string]> = [
    [
      !String(pt.numero || '').trim(),
      'Número da PT ausente.',
      'Definir o número operacional antes da emissão.',
    ],
    [
      !String(pt.titulo || '').trim(),
      'Título da atividade ausente.',
      'Informar um título claro para a frente de serviço.',
    ],
    [
      !pt.site_id,
      'Obra/site não definido.',
      'Vincular a PT a uma obra válida do tenant.',
    ],
    [
      !pt.responsavel_id,
      'Responsável de liberação ausente.',
      'Definir o responsável que autoriza a atividade.',
    ],
    [
      selectedActivities.length === 0,
      'Nenhum tipo de trabalho crítico selecionado.',
      'Marcar os tipos de trabalho aplicáveis ou classificar a PT como geral.',
    ],
    [
      (pt.executantes?.length || 0) === 0,
      'Sem executantes vinculados.',
      'Vincular a equipe executante antes da liberação.',
    ],
    [
      pendingSignatures > 0,
      `${formatCountLabel(pendingSignatures, 'assinatura pendente', 'assinaturas pendentes')}.`,
      'Coletar todas as assinaturas obrigatórias da equipe e do responsável.',
    ],
    [
      beforeEvidenceCount === 0,
      'Sem evidência fotográfica da condição inicial.',
      'Anexar ao menos uma evidência da área antes do início.',
    ],
  ];

  for (const [condition, issue, action] of rules) {
    if (condition) blockers.push({ issue, action });
  }
}

function appendNr33AndChecklistBlockers(
  pt: PtPdfSource,
  atmosphericReadingsCount: number,
  rapidRiskSummary: { unanswered: number; adverse: number },
  unanswered: number,
  adverse: number,
  blockers: PtReadinessBlocker[],
): void {
  const vigiaName = String(pt.vigia?.nome || pt.vigia_nome || '').trim();
  const rules: Array<[boolean, string, string]> = [
    [
      Boolean(pt.espaco_confinado) && atmosphericReadingsCount === 0,
      'Espaço confinado sem leitura atmosférica registrada.',
      'Registrar medições antes da entrada e manter monitoramento durante a atividade.',
    ],
    [
      Boolean(pt.espaco_confinado) && !String(pt.contato_emergencia || '').trim(),
      'Contato de emergência ausente para NR-33.',
      'Informar brigada, telefone ou ramal de acionamento.',
    ],
    [
      Boolean(pt.espaco_confinado) && !String(pt.plano_resgate || '').trim(),
      'Plano de resgate ausente para NR-33.',
      'Descrever o método de resgate e a equipe de apoio.',
    ],
    [
      Boolean(pt.espaco_confinado) && !vigiaName,
      'Vigia NR-33 não identificado.',
      'Definir vigia dedicado sem atividade concorrente.',
    ],
    [
      rapidRiskSummary.adverse > 0 || rapidRiskSummary.unanswered > 0,
      'Há pendências ou respostas bloqueantes na análise rápida.',
      'Corrigir os itens impeditivos ou registrar a medida de controle no próprio item.',
    ],
    [
      unanswered > 0,
      `${formatCountLabel(unanswered, 'item de checklist sem resposta', 'itens de checklist sem resposta')}.`,
      'Concluir os itens pendentes antes da liberação final.',
    ],
    [
      adverse > 0,
      `${formatCountLabel(adverse, 'resposta bloqueante exige revisão', 'respostas bloqueantes exigem revisão')} (medida de controle ou motivo de N/A).`,
      "Revisar os itens marcados com bloqueio, preencher a medida de controle ou justificar 'Não aplicável'.",
    ],
  ];

  for (const [condition, issue, action] of rules) {
    if (condition) blockers.push({ issue, action });
  }
}

function buildReadinessSummary(
  pt: PtPdfSource,
  visibleChecklistGroups: PtChecklistGroup[],
  signatures: PtPdfSignatureInput[],
): PtReadinessSummary {
  const selectedActivities = collectSelectedActivities(pt);
  const summarize = (field: PtChecklistFieldName, items?: PtPdfChecklistItem[]) =>
    summarizePtChecklistSection(field, items, pt, {
      includeMissingCatalogItems: false,
    });

  const checklistSummaries = visibleChecklistGroups.map((group) =>
    summarize(group.field, group.items),
  );
  const rapidRiskSummary = summarize(
    'analise_risco_rapida_checklist',
    pt.analise_risco_rapida_checklist ?? undefined,
  );
  const recommendationSummary = summarize(
    'recomendacoes_gerais_checklist',
    pt.recomendacoes_gerais_checklist ?? undefined,
  );

  const unanswered =
    rapidRiskSummary.unanswered +
    recommendationSummary.unanswered +
    checklistSummaries.reduce((total, item) => total + item.unanswered, 0);
  const adverse =
    rapidRiskSummary.adverse +
    recommendationSummary.adverse +
    checklistSummaries.reduce((total, item) => total + item.adverse, 0);

  const signatureProgress = countSignatureProgress(pt, signatures);
  const beforeEvidenceCount =
    pt.fotos_evidencia?.filter((photo) => photo.fase === 'antes').length || 0;
  const atmosphericReadingsCount = pt.medicoes_atmosfericas?.length || 0;
  const blockers: PtReadinessBlocker[] = [];

  appendCoreFieldBlockers(
    pt,
    selectedActivities,
    signatureProgress.pending,
    beforeEvidenceCount,
    blockers,
  );
  appendNr33AndChecklistBlockers(
    pt,
    atmosphericReadingsCount,
    rapidRiskSummary,
    unanswered,
    adverse,
    blockers,
  );

  return {
    blockers,
    unanswered,
    adverse,
    pendingSignatures: signatureProgress.pending,
    requiredSignatureCount: signatureProgress.required,
    signedCount: signatureProgress.signed,
    beforeEvidenceCount,
    atmosphericReadingsCount,
    selectedActivities,
    ready: blockers.length === 0,
    monitoringLabel: resolveAtmosphericMonitoringLabel(
      pt.trabalho_espaco_confinado_checklist ?? undefined,
    ),
  };
}

function renderRapidRiskAndRecommendations(
  ctx: PtPdfContext,
  autoTableFn: PtAutoTableFn,
  pt: PtPdfSource,
): void {
  const rapidRiskItems = pt.analise_risco_rapida_checklist ?? [];
  const rapidRiskSections: Array<{
    title: string;
    secao: 'basica' | 'adicional';
  }> = [
    { title: 'Análise de risco rápida — Verificações', secao: 'basica' },
    {
      title: 'Análise de risco rápida — Verificações adicionais',
      secao: 'adicional',
    },
  ];
  for (const section of rapidRiskSections) {
    const items = rapidRiskItems.filter((item) => item.secao === section.secao);
    if (!items.length) continue;
    drawPtChecklistTable(
      ctx,
      autoTableFn,
      section.title,
      items.map((item) => ({
        question: item.pergunta,
        answer: item.resposta,
        justification: item.justificativa,
      })),
    );
  }
  if (pt.analise_risco_rapida_observacoes) {
    drawPtNarrativeSection(ctx, {
      title: 'Análise de risco rápida — Observações',
      content: pt.analise_risco_rapida_observacoes,
    });
  }

  const recomendacoesItems = pt.recomendacoes_gerais_checklist ?? [];
  if (recomendacoesItems.length) {
    drawPtChecklistTable(
      ctx,
      autoTableFn,
      'Recomendações gerais',
      recomendacoesItems.map((item) => ({
        question: item.pergunta,
        answer: item.resposta,
        justification: item.justificativa,
      })),
    );
  }
}

function renderChecklistGroups(
  ctx: PtPdfContext,
  autoTableFn: PtAutoTableFn,
  visibleChecklistGroups: PtChecklistGroup[],
): void {
  for (const group of visibleChecklistGroups) {
    const items = group.items ?? [];
    const sections = Array.from(
      new Set(items.map((item) => item.section).filter(Boolean)),
    ) as string[];

    if (!sections.length) {
      drawPtChecklistTable(
        ctx,
        autoTableFn,
        group.title,
        items.map((item) => ({
          question: item.pergunta,
          answer: item.resposta,
          justification: item.justificativa,
        })),
      );
      continue;
    }

    for (const section of sections) {
      drawPtChecklistTable(
        ctx,
        autoTableFn,
        `${group.title} — ${sanitizePtPdfText(section)}`,
        items
          .filter((item) => item.section === section)
          .map((item) => ({
            question: item.pergunta,
            answer: item.resposta,
            justification: item.justificativa,
          })),
      );
    }

    const unsectioned = items.filter((item) => !item.section);
    if (unsectioned.length) {
      drawPtChecklistTable(
        ctx,
        autoTableFn,
        group.title,
        unsectioned.map((item) => ({
          question: item.pergunta,
          answer: item.resposta,
          justification: item.justificativa,
        })),
      );
    }
  }
}

function renderEmergencySection(ctx: PtPdfContext, pt: PtPdfSource): void {
  const vigiaLabel = pt.vigia?.nome || pt.vigia_nome;
  const fireWatchLabel = pt.trabalho_quente
    ? 'Previsto pelo checklist de trabalho a quente'
    : undefined;
  const hasEmergencyInfo = Boolean(
    pt.trabalho_altura ||
      pt.contato_emergencia ||
      pt.ponto_encontro ||
      vigiaLabel ||
      fireWatchLabel ||
      pt.epis_obrigatorios?.length ||
      pt.plano_resgate,
  );
  if (!hasEmergencyInfo) return;

  drawPtMetadataGrid(ctx, {
    title: 'Emergência, resgate e EPIs',
    columns: 2,
    fields: [
      { label: 'Contato de emergência', value: pt.contato_emergencia },
      { label: 'Ponto de encontro', value: pt.ponto_encontro },
      { label: 'Vigia NR-33', value: vigiaLabel },
      { label: 'Vigia de incêndio', value: fireWatchLabel },
      {
        label: 'EPIs obrigatórios',
        value: pt.epis_obrigatorios?.length
          ? pt.epis_obrigatorios.join(' • ')
          : undefined,
      },
    ],
  });
  if (pt.plano_resgate) {
    drawPtNarrativeSection(ctx, {
      title: 'Plano de resgate',
      content: pt.plano_resgate,
    });
  }
}

function renderAtmosphericSection(
  ctx: PtPdfContext,
  autoTableFn: PtAutoTableFn,
  pt: PtPdfSource,
  monitoringLabel: string,
): void {
  if (!pt.espaco_confinado || !pt.medicoes_atmosfericas?.length) return;
  const readings = pt.medicoes_atmosfericas;
  const firstReading = readings[0];
  const lastReading = readings[readings.length - 1];
  const tableWidth = ctx.contentWidth;

  drawPtMetadataGrid(ctx, {
    title: 'Controle atmosférico e monitoramento',
    columns: 2,
    fields: [
      { label: 'Leituras registradas', value: readings.length },
      { label: 'Regime de monitoramento', value: monitoringLabel },
      {
        label: 'Primeira leitura',
        value: firstReading
          ? `${sanitizePtPdfText(firstReading.hora)} • ${sanitizePtPdfText(firstReading.responsavel)}`
          : undefined,
      },
      {
        label: 'Última leitura',
        value: lastReading
          ? `${sanitizePtPdfText(lastReading.hora)} • ${sanitizePtPdfText(lastReading.responsavel)}`
          : undefined,
      },
    ],
  });

  drawPtSemanticTable(ctx, {
    title: 'Medições atmosféricas (NR-33)',
    autoTable: autoTableFn,
    head: [
      [
        '#',
        'Hora',
        'O2 (%)',
        'LEL (%)',
        'CO (ppm)',
        'H2S (ppm)',
        'Instrumento',
        'Responsável',
      ],
    ],
    body: readings.map((reading, index) => [
      index + 1,
      sanitizePtPdfText(reading.hora),
      reading.oxigenio ?? '-',
      reading.inflamaveis_lel ?? '-',
      reading.co ?? '-',
      reading.h2s ?? '-',
      sanitizePtPdfText(reading.instrumento),
      sanitizePtPdfText(reading.responsavel),
    ]),
    semanticColumns: false,
    overrides: {
      tableWidth,
      styles: { fontSize: 7.4, cellPadding: 2 },
      columnStyles: {
        0: { cellWidth: 7 },
        1: { cellWidth: 13 },
        2: { cellWidth: 14 },
        3: { cellWidth: 14 },
        4: { cellWidth: 18 },
        5: { cellWidth: 18 },
        6: { cellWidth: 43 },
        7: { cellWidth: tableWidth - 127 },
      },
    },
  });

  drawPtNarrativeSection(ctx, {
    title: 'Critério operacional de parada',
    content:
      'Qualquer alteração de atmosfera, perda de ventilação, falha de comunicação ou mudança relevante de cenário exige interrupção imediata, evacuação segura e revalidação da PT/APR antes do reinício.',
  });
}

function renderClosureDetails(ctx: PtPdfContext, pt: PtPdfSource): void {
  if (pt.status !== 'Encerrada') return;

  drawPtMetadataGrid(ctx, {
    title: 'Encerramento e devolução da área',
    columns: 2,
    fields: [
      { label: 'Encerrado por', value: pt.encerrado_por?.nome },
      {
        label: 'Término real',
        value: pt.data_hora_real_fim
          ? formatPtPdfDateTime(pt.data_hora_real_fim)
          : undefined,
      },
      {
        label: 'Condição da área',
        value: pt.condicao_area_encerramento,
      },
    ],
  });
  if (pt.observacoes_encerramento) {
    drawPtNarrativeSection(ctx, {
      title: 'Observações de encerramento',
      content: pt.observacoes_encerramento,
    });
  }
}

function renderApprovalChainSection(
  ctx: PtPdfContext,
  pt: PtPdfSource,
): void {
  if (!pt.aprovado_por_id && !pt.reprovado_por_id) return;

  const entries: Array<[boolean, PtMetadataField]> = [
    [
      Boolean(pt.aprovado_por_id),
      { label: 'Aprovado por (ID)', value: pt.aprovado_por_id },
    ],
    [
      Boolean(pt.aprovado_em),
      { label: 'Aprovado em', value: formatPtPdfDateTime(pt.aprovado_em) },
    ],
    [
      Boolean(pt.aprovado_motivo),
      { label: 'Motivo da aprovação', value: pt.aprovado_motivo },
    ],
    [
      Boolean(pt.reprovado_por_id),
      { label: 'Reprovado por (ID)', value: pt.reprovado_por_id },
    ],
    [
      Boolean(pt.reprovado_em),
      { label: 'Reprovado em', value: formatPtPdfDateTime(pt.reprovado_em) },
    ],
    [
      Boolean(pt.reprovado_motivo),
      { label: 'Motivo da reprovação', value: pt.reprovado_motivo },
    ],
  ];

  const approvalFields = entries
    .filter(([present]) => present)
    .map(([, field]) => field);

  if (approvalFields.length) {
    drawPtMetadataGrid(ctx, {
      title: 'Cadeia de aprovação',
      columns: 2,
      fields: approvalFields,
    });
  }
}

function renderSecurityAuditSection(ctx: PtPdfContext, pt: PtPdfSource): void {
  if (!pt.auditado_por_id && !pt.data_auditoria) return;

  const auditor = pt.auditado_por?.nome || pt.auditado_por_id;
  const entries: Array<[boolean, PtMetadataField]> = [
    [Boolean(auditor), { label: 'Auditado por', value: auditor }],
    [
      Boolean(pt.data_auditoria),
      { label: 'Data da auditoria', value: formatPtPdfDate(pt.data_auditoria) },
    ],
    [
      Boolean(pt.resultado_auditoria),
      { label: 'Resultado', value: pt.resultado_auditoria },
    ],
  ];

  const auditFields = entries
    .filter(([present]) => present)
    .map(([, field]) => field);

  if (auditFields.length) {
    drawPtMetadataGrid(ctx, {
      title: 'Auditoria de segurança',
      columns: 2,
      fields: auditFields,
    });
  }
  if (pt.notas_auditoria) {
    drawPtNarrativeSection(ctx, {
      title: 'Notas de auditoria',
      content: pt.notas_auditoria,
    });
  }
}

function renderClosureAndAuditSections(
  ctx: PtPdfContext,
  pt: PtPdfSource,
): void {
  renderClosureDetails(ctx, pt);
  renderApprovalChainSection(ctx, pt);
  renderSecurityAuditSection(ctx, pt);
}

function mapSignatureEntries(
  signatures: PtPdfSignatureInput[],
): PtAuthoritySignature[] {
  const typeLabels: Record<string, string> = {
    hmac: 'Assinatura eletrônica por PIN',
    drawn: 'Assinatura desenhada',
    draw: 'Assinatura desenhada',
    upload: 'Assinatura anexada',
    acknowledgement: 'Aceite eletrônico',
    simple: 'Aceite eletrônico',
    facial: 'Registro facial',
    digital: 'Assinatura eletrônica',
    cpf_pin: 'Assinatura eletrônica',
  };

  return signatures.map((signature) => {
    const key = String(signature.type || '')
      .trim()
      .toLowerCase();
    const role = String(signature.user?.funcao || '').trim();
    return {
      label: typeLabels[key] ?? 'Assinatura eletrônica',
      name: sanitizePtPdfText(signature.user?.nome || 'Signatário'),
      role: role ? sanitizePtPdfText(role) : '',
      date: formatPtPdfDateTime(signature.signed_at || signature.created_at),
      image: signature.signature_data ?? null,
      signatureType: signature.type ?? undefined,
      signatureHash: signature.signature_hash ?? null,
    };
  });
}

function renderIdentificationAndReadinessSections(
  ctx: PtPdfContext,
  autoTableFn: PtAutoTableFn,
  pt: PtPdfSource,
  readiness: PtReadinessSummary,
  checklistTotal: number,
): void {
  const isClosed = isClosedPtStatus(pt.status);
  const readinessDisplay = getPtReadinessDisplay(pt.status, readiness.ready);
  const validityWindow = `${formatPtPdfDateTime(pt.data_hora_inicio)} até ${formatPtPdfDateTime(pt.data_hora_fim)}`;

  drawPtMetadataGrid(ctx, {
    title: 'Identificação e liberação',
    columns: 2,
    fields: [
      {
        label: 'Empresa',
        value:
          resolvePtCompanyNameWithoutCnpj(
            pt.company?.razao_social,
            pt.company?.cnpj,
          ) || '-',
      },
      {
        label: 'CNPJ',
        value:
          extractPtCompanyCnpj(pt.company?.razao_social, pt.company?.cnpj) ||
          '-',
      },
      { label: 'Número', value: pt.numero },
      { label: 'Título', value: pt.titulo },
      { label: 'Site/Obra', value: pt.site?.nome },
      { label: 'Responsável', value: pt.responsavel?.nome },
      { label: 'Criticidade', value: buildCriticality(pt) },
      { label: 'Vigência', value: validityWindow },
      { label: 'Status', value: pt.status },
      ...(isClosed
        ? []
        : [{ label: 'Prontidão', value: readinessDisplay.statusLabel }]),
      {
        label: 'Assinaturas',
        value: `${readiness.signedCount}/${readiness.requiredSignatureCount || 0}`,
      },
    ],
  });

  drawPtMetadataGrid(ctx, {
    title: 'Prontidão operacional',
    columns: 3,
    fields: [
      {
        label: 'Atividades críticas',
        value: readiness.selectedActivities.length
          ? readiness.selectedActivities.join(' • ')
          : 'PT geral',
      },
      {
        label: 'Checklist respondido',
        value: `${checklistTotal - readiness.unanswered}/${checklistTotal || 0}`,
      },
      { label: 'Respostas críticas', value: readiness.adverse },
      { label: 'Assinaturas pendentes', value: readiness.pendingSignatures },
      { label: 'Evidências fase inicial', value: readiness.beforeEvidenceCount },
      { label: 'Leituras NR-33', value: readiness.atmosphericReadingsCount },
    ],
  });

  if (!readinessDisplay.suppressBlockers && readiness.blockers.length) {
    drawPtSemanticTable(ctx, {
      title: 'Bloqueios antes da liberação',
      autoTable: autoTableFn,
      head: [['Pendência', 'Ação requerida']],
      body: readiness.blockers.map((blocker) => [blocker.issue, blocker.action]),
      semanticColumns: false,
      overrides: {
        tableWidth: ctx.contentWidth,
        styles: { fontSize: 7.6, cellPadding: 2.1 },
        columnStyles: {
          0: { cellWidth: ctx.contentWidth * 0.36 },
          1: { cellWidth: ctx.contentWidth * 0.64 },
        },
      },
    });
  }
}

function renderCategoriesGrid(ctx: PtPdfContext, pt: PtPdfSource): void {
  const fields: Array<[string, boolean | undefined]> = [
    ['Trabalho em altura', pt.trabalho_altura],
    ['Espaço confinado', pt.espaco_confinado],
    ['Trabalho a quente', pt.trabalho_quente],
    ['Eletricidade', pt.eletricidade],
    ['Escavação', pt.escavacao],
  ];
  drawPtMetadataGrid(ctx, {
    title: 'Categorias de trabalho autorizadas',
    columns: 3,
    fields: fields.map(([label, enabled]) => ({
      label,
      value: enabled ? 'Sim' : 'Não',
    })),
  });
}

function renderRiskAndCategorySections(
  ctx: PtPdfContext,
  pt: PtPdfSource,
): void {
  const aprReference = sanitizePtPdfText(pt.apr?.numero || pt.apr_id);
  const riskInitial =
    typeof pt.initial_risk === 'string'
      ? formatPtResidualRiskLabel(pt.initial_risk)
      : (pt.initial_risk ?? '-');

  drawPtMetadataGrid(ctx, {
    title: 'Risco, APR e controles',
    columns: 2,
    fields: [
      { label: 'APR vinculada', value: aprReference },
      { label: 'Executantes', value: pt.executantes?.length || 0 },
      { label: 'Risco inicial', value: riskInitial },
      {
        label: 'Risco residual',
        value: formatPtResidualRiskLabel(pt.residual_risk),
      },
      { label: 'Probabilidade', value: pt.probability ?? '-' },
      { label: 'Severidade', value: pt.severity ?? '-' },
      { label: 'Exposição', value: pt.exposure ?? '-' },
      {
        label: 'Evidência de controle',
        value: pt.control_evidence ? 'Registrada' : 'Não registrada',
      },
    ],
  });

  if (pt.control_description) {
    drawPtNarrativeSection(ctx, {
      title: 'Controles críticos e condições de liberação',
      content: pt.control_description,
    });
  }

  renderCategoriesGrid(ctx, pt);
}

export async function drawPtBlueprint(
  ctx: PtPdfContext,
  autoTableFn: PtAutoTableFn,
  pt: PtPdfSource,
  signatures: PtPdfSignatureInput[],
  code: string,
  validationUrl: string,
  options?: PtBlueprintOptions,
): Promise<void> {
  const visibleChecklistGroups = resolveVisibleChecklistGroups(pt);
  const checklistTotal = visibleChecklistGroups.reduce(
    (total, group) => total + (group.items?.length || 0),
    0,
  );
  const readiness = buildReadinessSummary(
    pt,
    visibleChecklistGroups,
    signatures,
  );

  renderIdentificationAndReadinessSections(
    ctx,
    autoTableFn,
    pt,
    readiness,
    checklistTotal,
  );
  renderRiskAndCategorySections(ctx, pt);
  renderEmergencySection(ctx, pt);
  drawPtNarrativeSection(ctx, {
    title: 'Escopo da atividade autorizada',
    content: pt.descricao,
  });
  renderRapidRiskAndRecommendations(ctx, autoTableFn, pt);

  drawPtParticipantTable(
    ctx,
    autoTableFn,
    `Equipe executante (${pt.executantes?.length || 0})`,
    (pt.executantes || []).map((executor) => ({
      name: executor.nome,
      role: executor.funcao,
    })),
  );

  renderChecklistGroups(ctx, autoTableFn, visibleChecklistGroups);
  renderAtmosphericSection(
    ctx,
    autoTableFn,
    pt,
    readiness.monitoringLabel,
  );

  const evidencePhotos = pt.fotos_evidencia ?? [];
  if (evidencePhotos.length) {
    await drawPtEvidenceGallery(ctx, {
      title: 'Evidências fotográficas da área',
      items: evidencePhotos.map((photo) => ({
        title: PT_EVIDENCE_FASE_LABELS[photo.fase] ?? photo.fase,
        description: photo.legenda,
        meta: photo.uploaded_at
          ? formatPtPdfDateTime(photo.uploaded_at)
          : undefined,
      })),
      resolveImageDataUrl: options?.resolveEvidencePhotoDataUrl
        ? (_item, index) => options.resolveEvidencePhotoDataUrl!(index)
        : undefined,
    });
  }

  renderClosureAndAuditSections(ctx, pt);

  await drawPtGovernanceClosingBlock(ctx, {
    signatures: mapSignatureEntries(signatures),
    code,
    hash: options?.finalPdfHash ?? undefined,
    url: validationUrl,
    title: 'Autenticidade e assinaturas',
    subtitle: 'Confira esta PT pelo QR Code ou pelo link.',
    draft: Boolean(ctx.isDraft),
  });
}

function createPtDoc(options?: OfficialPtPdfOptions): PtPdfDocLike {
  if (options?.docFactory) {
    return options.docFactory();
  }
  return new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  }) as unknown as PtPdfDocLike;
}

function resolveOfficialPtParams(
  pt: PtPdfSource,
  options?: OfficialPtPdfOptions,
) {
  const isDraft = options?.isDraft === true;
  const headerCode = options?.code?.trim() || buildPtDocumentCode(pt);
  const validationCode = options?.validationCode?.trim() || headerCode;
  const validationUrl = isDraft
    ? ''
    : String(options?.validationUrl ?? '').trim();

  if (!isDraft && !validationUrl) {
    throw new Error(
      'URL de validação pública obrigatória para gerar o PDF oficial da PT.',
    );
  }

  const companyName =
    resolvePtCompanyNameWithoutCnpj(
      pt.company?.razao_social,
      pt.company?.cnpj,
    ) || 'Empresa';

  return {
    isDraft,
    headerCode,
    validationCode,
    validationUrl,
    companyName,
    finalPdfHash: isDraft
      ? null
      : (options?.finalPdfHash ?? pt.final_pdf_hash_sha256 ?? null),
  };
}

export async function generateOfficialPtPdf(
  pt: PtPdfSource,
  signatures: PtPdfSignatureInput[],
  options?: OfficialPtPdfOptions,
): Promise<{ buffer: Buffer; filename: string }> {
  const resolved = resolveOfficialPtParams(pt, options);
  const doc = createPtDoc(options);
  options?.onDocCreated?.(doc);
  applyPtWinAnsiFallbackToDoc(doc);

  const ctx = createPtPdfContext(doc);
  ctx.isDraft = resolved.isDraft;

  ctx.y = applyPtInstitutionalHeader(ctx, {
    title: 'PERMISSÃO DE TRABALHO',
    code: resolved.headerCode,
    codeLabel: 'Número da PT',
    date: formatPtPdfDateTime(pt.data_hora_inicio),
    status: sanitizePtPdfText(pt.status),
    version: '1',
    company: resolved.companyName,
    logoUrl: options?.logoDataUrl ?? null,
  });

  await drawPtBlueprint(
    ctx,
    autoTable as unknown as PtAutoTableFn,
    pt,
    signatures,
    resolved.validationCode,
    resolved.validationUrl,
    {
      resolveEvidencePhotoDataUrl: options?.resolveEvidencePhotoDataUrl,
      finalPdfHash: resolved.finalPdfHash,
    },
  );

  applyPtFooterAndWatermark(ctx, {
    code: resolved.validationCode,
    generatedAt: formatPtPdfDateTime(options?.generatedAt ?? new Date()),
    draft: ctx.isDraft,
  });

  const filename = buildPtPdfFilename(
    sanitizePtPdfText(pt.numero || resolved.headerCode),
    pt.data_hora_inicio,
  );
  const buffer = Buffer.from((doc as unknown as jsPDF).output('arraybuffer'));
  return { buffer, filename };
}
