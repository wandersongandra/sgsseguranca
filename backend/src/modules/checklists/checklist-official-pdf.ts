import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  applyStandardHeadersAndFooters,
  applyStandardInstitutionalHeader,
  applyStandardWinAnsiFallback,
  cleanWinAnsi,
  createStandardPdfContext,
  drawStandardAutoTable,
  drawStandardClosingBlock,
  drawStandardMetadataGrid,
  drawStandardNarrativeSection,
  extractCompanyCnpj,
  formatBrDate,
  formatBrDateTime,
  PT_PDF_LAYOUT,
  resolveCompanyNameWithoutCnpj,
  resolveSafeDisplayName,
  resolveStandardPdfLayout,
  type Rgb,
  type StandardHeaderOptions,
  type StandardPdfContext,
} from '../../shared/services/pdf-standard-jspdf';
import { resolveServerSignatureTypeLabel } from '../../shared/services/pdf-signature-labels';

type AutoTableFn = typeof autoTable;

// Espelho exato de operationalTheme + baseTone do navegador para paridade visual 0%
const CHECKLIST_TONE_BRAND: Rgb = [24, 81, 124];
const CHECKLIST_TONE_SUCCESS: Rgb = [27, 94, 62];
const CHECKLIST_TONE_WARNING: Rgb = [180, 83, 9];
const CHECKLIST_TONE_DANGER: Rgb = [185, 28, 28];
const CHECKLIST_TONE_MUTED: Rgb = [100, 116, 139];

const CHECKLIST_FILL_DANGER: Rgb = [254, 242, 242];
const CHECKLIST_FILL_WARNING: Rgb = [255, 247, 237];
const CHECKLIST_FILL_SUCCESS: Rgb = [240, 253, 244];
const CHECKLIST_FILL_MUTED: Rgb = [248, 250, 252];

const CHECKLIST_DOCUMENT_STATUS_MAP: Record<string, string> = {
  'nao conforme': 'Não Conforme',
  nao_conforme: 'Não Conforme',
  conforme: 'Conforme',
  pendente: 'Pendente',
  rascunho: 'Rascunho',
  'em andamento': 'Em andamento',
  em_andamento: 'Em andamento',
  concluido: 'Concluído',
  concluida: 'Concluído',
};

const SEMANTIC_DANGER_TOKENS = [
  'nao conforme',
  'não conforme',
  'critico',
  'crítico',
  'alto risco',
  'reprovado',
  'bloqueado',
  'cancelado',
  'vencido',
  'em atraso',
  'grave',
  'fatal',
  'inaceitavel',
  'inaceitável',
];

const SEMANTIC_WARNING_TOKENS = [
  'alto',
  'moderado',
  'medio',
  'médio',
  'em validacao',
  'em validação',
  'parcial',
  'parcialmente',
  'vence hoje',
  'vence em',
  'pendente',
  'em andamento',
  'aguardando',
  'condicionada',
  'condicionado',
];

const SEMANTIC_SUCCESS_TOKENS = [
  'conforme',
  'aprovado',
  'encerrado',
  'baixo',
  'risco baixo',
  'regularizado',
  'ok',
  'sim',
  'valido',
  'válido',
  'concluido',
  'concluído',
  'liberada',
  'liberado',
];

type ChecklistSubitemLike = { texto?: string | null };

export type ChecklistPdfItemLike = {
  topico_id?: string | null;
  topico_titulo?: string | null;
  status?: boolean | string | null;
  subitens?: ChecklistSubitemLike[] | null;
  ordem_item?: number | null;
  item?: string | null;
  tipo_resposta?: string | null;
  observacao?: string | null;
};

export type ChecklistPdfTopicLike = {
  titulo?: string | null;
  itens?: ChecklistPdfItemLike[] | null;
};

type ChecklistGroupLike = {
  titulo: string;
  itens: ChecklistPdfItemLike[];
};

export type ChecklistPdfSource = {
  id?: string;
  titulo?: string | null;
  descricao?: string | null;
  categoria?: string | null;
  periodicidade?: string | null;
  equipamento?: string | null;
  maquina?: string | null;
  data?: string | Date | null;
  status?: string | null;
  company_id?: string | null;
  site_id?: string | null;
  inspetor_id?: string | null;
  company?: {
    razao_social?: string | null;
    cnpj?: string | null;
  } | null;
  site?: { nome?: string | null } | null;
  inspetor?: { nome?: string | null } | null;
  itens?: ChecklistPdfItemLike[] | null;
  topicos?: ChecklistPdfTopicLike[] | null;
};

export type ChecklistPdfSignatureInput = {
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

export type OfficialChecklistPdfOptions = {
  code?: string;
  validationUrl?: string;
  isDraft?: boolean;
  logoDataUrl?: string | null;
  generatedAt?: string | Date;
  docFactory?: () => jsPDF;
  onDocCreated?: (doc: jsPDF) => void;
};

type CellHookLike = {
  section?: string;
  column: { index: number };
  cell: {
    raw?: unknown;
    styles: {
      textColor?: Rgb;
      fillColor?: Rgb;
      fontStyle?: string;
    };
  };
};

function normalizeLookupKey(value?: string | null): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function slugifySegment(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
}

export function formatChecklistDocumentStatus(status?: string | null): string {
  const raw = cleanWinAnsi(status);
  if (raw === '-') return 'Pendente';
  return CHECKLIST_DOCUMENT_STATUS_MAP[normalizeLookupKey(raw)] ?? raw;
}

export function formatChecklistResponseType(value?: string | null): string {
  switch (value) {
    case 'sim_nao':
      return 'Sim / Não';
    case 'sim_nao_na':
      return 'Sim / Não / N/A';
    case 'conforme':
      return 'Conforme';
    case 'texto':
      return 'Texto';
    case 'foto':
      return 'Foto';
    default:
      return cleanWinAnsi(value?.replace(/_/g, ' ') ?? 'Sim / Não');
  }
}

export function buildChecklistDocumentCode(
  checklist: Pick<ChecklistPdfSource, 'id' | 'titulo' | 'data'>,
): string {
  const candidateDate = checklist.data ? new Date(checklist.data) : new Date();
  const year = Number.isNaN(candidateDate.getTime())
    ? new Date().getFullYear()
    : candidateDate.getFullYear();
  const reference = String(checklist.id || checklist.titulo || 'CHK')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-8)
    .toUpperCase();
  return `CHK-${year}-${reference || `${Date.now()}`.slice(-6)}`;
}

export function buildChecklistPdfFilename(
  titulo?: string | null,
  date?: string | Date | null,
): string {
  const safeTitle =
    slugifySegment(cleanWinAnsi(titulo || 'CHECKLIST')).slice(0, 44) ||
    'CHECKLIST';
  const safeDate = formatBrDate(date).replace(/\//g, '-');
  return `CHECKLIST_${safeTitle}_${safeDate}.pdf`;
}

function toAlphabeticalLabel(index: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let current = Math.max(index, 0);
  let label = '';
  do {
    label = alphabet[current % 26] + label;
    current = Math.floor(current / 26) - 1;
  } while (current >= 0);
  return `${label})`;
}

function isConforme(status: unknown): boolean {
  return (
    status === true ||
    status === 'ok' ||
    status === 'sim' ||
    status === 'conforme'
  );
}

function isNaoConforme(status: unknown): boolean {
  return status === false || status === 'nok' || status === 'nao';
}

function formatItemStatusLabel(status?: boolean | string | null): string {
  if (isConforme(status)) return 'Conforme';
  if (isNaoConforme(status)) return 'Não Conforme';
  if (status === 'na') return 'N/A';
  return cleanWinAnsi(status == null ? undefined : String(status));
}

function groupChecklistItems(
  checklist: ChecklistPdfSource,
): ChecklistGroupLike[] {
  if (Array.isArray(checklist.topicos) && checklist.topicos.length > 0) {
    return checklist.topicos.map((topico) => ({
      titulo: cleanWinAnsi(topico.titulo || 'Tópico'),
      itens: Array.isArray(topico.itens) ? topico.itens : [],
    }));
  }

  const items = Array.isArray(checklist.itens) ? checklist.itens : [];
  const groups = new Map<string, ChecklistGroupLike>();
  items.forEach((item) => {
    const key = item.topico_id || item.topico_titulo || 'legacy-topic';
    if (!groups.has(key)) {
      groups.set(key, {
        titulo: cleanWinAnsi(item.topico_titulo || 'Estrutura principal'),
        itens: [],
      });
    }
    groups.get(key)?.itens.push(item);
  });
  return Array.from(groups.values());
}

function resolveChecklistSemanticCellStyle(rawValue: string): {
  textColor: Rgb;
  fillColor: Rgb;
  fontStyle: 'bold' | 'normal';
} | null {
  const token = normalizeLookupKey(rawValue);
  if (
    SEMANTIC_DANGER_TOKENS.some((t) => token.includes(normalizeLookupKey(t)))
  ) {
    return {
      textColor: CHECKLIST_TONE_DANGER,
      fillColor: CHECKLIST_FILL_DANGER,
      fontStyle: 'bold',
    };
  }
  if (
    SEMANTIC_WARNING_TOKENS.some((t) => token.includes(normalizeLookupKey(t)))
  ) {
    return {
      textColor: CHECKLIST_TONE_WARNING,
      fillColor: CHECKLIST_FILL_WARNING,
      fontStyle: 'bold',
    };
  }
  if (
    SEMANTIC_SUCCESS_TOKENS.some((t) => token.includes(normalizeLookupKey(t)))
  ) {
    return {
      textColor: CHECKLIST_TONE_SUCCESS,
      fillColor: CHECKLIST_FILL_SUCCESS,
      fontStyle: 'bold',
    };
  }
  if (token === 'n/a' || token === 'na' || token === '-') {
    return {
      textColor: CHECKLIST_TONE_MUTED,
      fillColor: CHECKLIST_FILL_MUTED,
      fontStyle: 'normal',
    };
  }
  return null;
}

function buildChecklistMetadataFields(
  checklist: ChecklistPdfSource,
  code: string,
  groupCount: number,
  flattenedItems: ChecklistPdfItemLike[],
) {
  const totalItems = flattenedItems.length;
  const conformes = flattenedItems.filter((item) =>
    isConforme(item.status),
  ).length;
  const naoConformes = flattenedItems.filter((item) =>
    isNaoConforme(item.status),
  ).length;
  const score = totalItems > 0 ? Math.round((conformes / totalItems) * 100) : 0;
  const companyCnpj = extractCompanyCnpj(
    checklist.company?.razao_social,
    checklist.company?.cnpj,
  );
  const companyName = resolveCompanyNameWithoutCnpj(
    checklist.company?.razao_social,
    companyCnpj,
  );

  return [
    { label: 'Código', value: code },
    { label: 'Título', value: checklist.titulo },
    { label: 'Empresa', value: companyName || '-' },
    { label: 'CNPJ', value: companyCnpj || '-' },
    { label: 'Categoria', value: checklist.categoria },
    { label: 'Status', value: formatChecklistDocumentStatus(checklist.status) },
    {
      label: 'Criticidade',
      value: naoConformes > 0 ? 'Alta' : 'Baixa',
      tone: naoConformes > 0 ? ('danger' as const) : ('success' as const),
      textColor:
        naoConformes > 0 ? CHECKLIST_TONE_DANGER : CHECKLIST_TONE_SUCCESS,
    },
    { label: 'Data', value: formatBrDate(checklist.data) },
    { label: 'Inspetor', value: checklist.inspetor?.nome },
    {
      label: 'Site / Obra',
      value: resolveSafeDisplayName(checklist.site?.nome),
    },
    {
      label: 'Equipamento',
      value: checklist.equipamento || checklist.maquina,
    },
    { label: 'Periodicidade', value: checklist.periodicidade },
    { label: 'Tópicos', value: groupCount || 1 },
    {
      label: 'Conformidade',
      value: `${score}% (${conformes}/${totalItems} conformes, ${naoConformes} não conformes)`,
    },
  ];
}

function buildItemLabel(item: ChecklistPdfItemLike, index: number): string {
  const subitems = Array.isArray(item.subitens) ? item.subitens : [];
  return [
    `${item.ordem_item || index + 1}. ${cleanWinAnsi(item.item)}`,
    ...subitems.map(
      (subitem, subIndex) =>
        `${toAlphabeticalLabel(subIndex)} ${cleanWinAnsi(subitem.texto)}`,
    ),
  ]
    .filter((value) => value.trim().length > 0)
    .join('\n');
}

function drawChecklistTopicTables(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  groupedItems: ChecklistGroupLike[],
): void {
  const layout = resolveStandardPdfLayout(ctx);
  const col0 = 78;
  const col1 = 30;
  const col2 = 24;
  const col3 = Math.max(30, layout.contentWidth - col0 - col1 - col2);

  groupedItems.forEach((group, groupIndex) => {
    const groupItems = Array.isArray(group.itens) ? group.itens : [];
    if (!groupItems.length) return;
    const groupConformes = groupItems.filter((item) =>
      isConforme(item.status),
    ).length;

    drawStandardAutoTable(ctx, autoTableFn, {
      title: `${group.titulo || `Tópico ${groupIndex + 1}`} (${groupConformes}/${groupItems.length} conformes)`,
      head: [['Item avaliado', 'Tipo', 'Status', 'Observação']],
      body: groupItems.map((item, index) => [
        buildItemLabel(item, index),
        formatChecklistResponseType(item.tipo_resposta),
        formatItemStatusLabel(item.status),
        cleanWinAnsi(item.observacao),
      ]),
      semanticColumns: false,
      overrides: {
        tableWidth: layout.contentWidth,
        styles: {
          font: 'helvetica',
          fontSize: 7.7,
          textColor: [15, 23, 42] as Rgb,
          lineColor: [203, 213, 225] as Rgb,
          lineWidth: 0.18,
          cellPadding: 2.1,
          overflow: 'linebreak',
          valign: 'top',
        },
        columnStyles: {
          0: { cellWidth: col0 },
          1: { cellWidth: col1 },
          2: { cellWidth: col2 },
          3: { cellWidth: col3 },
        },
        didParseCell: (data: CellHookLike) => {
          if (data.section !== 'body' || data.column.index !== 2) return;
          const raw = typeof data.cell.raw === 'string' ? data.cell.raw : '';
          const style = resolveChecklistSemanticCellStyle(raw);
          if (!style) return;
          data.cell.styles.textColor = style.textColor;
          data.cell.styles.fillColor = style.fillColor;
          data.cell.styles.fontStyle = style.fontStyle;
        },
      },
    });
  });
}

export async function drawChecklistBlueprint(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  checklist: ChecklistPdfSource,
  signatures: ChecklistPdfSignatureInput[],
  code: string,
  validationUrl: string,
): Promise<void> {
  const groupedItems = groupChecklistItems(checklist);
  const flattenedItems = groupedItems.flatMap((group) => group.itens);

  drawStandardMetadataGrid(
    ctx,
    'Identificação e resumo do checklist',
    buildChecklistMetadataFields(
      checklist,
      code,
      groupedItems.length,
      flattenedItems,
    ),
    2,
  );

  drawStandardNarrativeSection(
    ctx,
    'Escopo e observações gerais',
    checklist.descricao,
  );

  if (flattenedItems.length) {
    drawChecklistTopicTables(ctx, autoTableFn, groupedItems);
  }

  await drawStandardClosingBlock(ctx, {
    signatures: signatures.map((signature) => ({
      label: resolveServerSignatureTypeLabel(signature.type),
      name: cleanWinAnsi(signature.user?.nome || '-'),
      role: cleanWinAnsi(signature.user?.funcao || ''),
      date: formatBrDateTime(signature.signed_at || signature.created_at, {
        defaultMidnightForDateOnly: true,
      }),
      imageData: signature.signature_data ?? null,
      signatureType: signature.type,
      signatureHash: signature.signature_hash ?? null,
    })),
    code,
    validationUrl,
    title: 'Autenticidade e verificação',
    subtitle: 'Confira este checklist pelo QR Code ou pelo link.',
    accentColor: CHECKLIST_TONE_BRAND,
    isDraft: Boolean(ctx.isDraft),
  });
}

export async function generateOfficialChecklistPdf(
  checklist: ChecklistPdfSource,
  signatures: ChecklistPdfSignatureInput[],
  options?: OfficialChecklistPdfOptions,
): Promise<{ buffer: Buffer; filename: string }> {
  const isDraft = options?.isDraft === true;
  const code =
    options?.code?.trim() || buildChecklistDocumentCode(checklist);
  const validationUrl = isDraft
    ? ''
    : String(options?.validationUrl ?? '').trim();

  if (!isDraft && !validationUrl) {
    throw new Error(
      'URL de validação pública obrigatória para gerar o PDF oficial do checklist.',
    );
  }

  const doc = options?.docFactory
    ? options.docFactory()
    : new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  options?.onDocCreated?.(doc);
  applyStandardWinAnsiFallback(doc);

  const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);
  ctx.isDraft = isDraft;
  const layout = resolveStandardPdfLayout(ctx);

  const companyName = resolveCompanyNameWithoutCnpj(
    checklist.company?.razao_social,
    checklist.company?.cnpj,
  );
  const headerOptions: StandardHeaderOptions = {
    title: 'CHECKLIST DE INSPEÇÃO',
    code,
    isDocumentNumber: false,
    date: formatBrDate(checklist.data),
    dateLabel: 'Data',
    status: formatChecklistDocumentStatus(checklist.status),
    version: '1',
    companyName: cleanWinAnsi(companyName),
    logoBase64: options?.logoDataUrl ?? null,
    isDraft: ctx.isDraft,
    margin: layout.margin,
    contentWidth: layout.contentWidth,
    variant: 'pt',
  };
  ctx.y = applyStandardInstitutionalHeader(ctx, headerOptions);

  await drawChecklistBlueprint(
    ctx,
    autoTable,
    checklist,
    signatures,
    code,
    validationUrl,
  );

  applyStandardHeadersAndFooters(ctx, headerOptions, {
    code,
    generatedAt: formatBrDateTime(options?.generatedAt ?? new Date(), {
      defaultMidnightForDateOnly: true,
    }),
    isDraft: ctx.isDraft,
    skipHeader: true,
    drawWatermark: ctx.isDraft,
  });

  const filename = buildChecklistPdfFilename(checklist.titulo, checklist.data);
  const buffer = Buffer.from(doc.output('arraybuffer'));
  return { buffer, filename };
}
