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
  drawStandardEvidenceGallery,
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

const TEAM_PHOTO_REUSE_JUSTIFICATION_TYPE = 'team_photo_reuse_justification';
const TEAM_PHOTO_SIGNATURE_PATTERN = /^team_photo_\d+$/i;

const APPROVAL_BASE_WIDTHS = [36, 42, 20, 28, 28, 26];
const ATTENDANCE_SIGNED_BASE_WIDTHS = [10, 64, 44, 34, 28];
const ATTENDANCE_UNSIGNED_BASE_WIDTHS = [10, 102, 68];

// Espelho exato de operationalTheme + baseTone do navegador para paridade visual 0%
const DDS_TONE_BRAND: Rgb = [24, 81, 124];
const DDS_TONE_SUCCESS: Rgb = [27, 94, 62];
const DDS_TONE_WARNING: Rgb = [180, 83, 9];
const DDS_TONE_DANGER: Rgb = [185, 28, 28];
const DDS_TONE_MUTED: Rgb = [100, 116, 139];

const DDS_STATUS_LABELS: Record<string, string> = {
  rascunho: 'Rascunho',
  publicado: 'Publicado',
  auditado: 'Auditado',
  arquivado: 'Arquivado',
};

const AUDIT_RESULT_LABELS: Record<string, string> = {
  Conforme: 'Conforme',
  'Não Conforme': 'Não Conforme',
  Observação: 'Observação',
  CONFORME: 'Conforme',
  NAO_CONFORME: 'Não Conforme',
  OBSERVACAO: 'Observação',
};

const APPROVAL_STATUS_LABELS: Record<string, string> = {
  pending: 'Pendente',
  approved: 'Aprovado',
  rejected: 'Reprovado',
  canceled: 'Cancelado',
  reopened: 'Reaberto',
};

const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Administrador',
};

export type DdsPdfParticipant = {
  id?: string;
  nome?: string | null;
  funcao?: string | null;
};

export type DdsPdfApprovalStep = {
  level_order: number;
  title?: string | null;
  approver_role?: string | null;
  status?: string | null;
  decided_at?: string | Date | null;
  actor_signature_hash?: string | null;
};

export type DdsPdfApprovalEvent = {
  cycle?: number | null;
  level_order: number;
  action?: string | null;
  actor_user_id?: string | null;
  actor?: { nome?: string | null } | null;
  event_at?: string | Date | null;
};

export type DdsPdfApprovalFlow = {
  activeCycle?: number | null;
  steps: DdsPdfApprovalStep[];
  events: DdsPdfApprovalEvent[];
};

export type DdsPdfSource = {
  id?: string;
  tema?: string | null;
  conteudo?: string | null;
  data?: string | Date | null;
  status?: string | null;
  version?: number | null;
  document_code?: string | null;
  final_pdf_hash_sha256?: string | null;
  pdf_generated_at?: string | Date | null;
  company_id?: string | null;
  site_id?: string | null;
  facilitador_id?: string | null;
  company?: {
    razao_social?: string | null;
    cnpj?: string | null;
  } | null;
  site?: { nome?: string | null } | null;
  facilitador?: { nome?: string | null } | null;
  participants?: DdsPdfParticipant[] | null;
  participant_count?: number | null;
  auditado_por?: { nome?: string | null } | null;
  data_auditoria?: string | Date | null;
  resultado_auditoria?: string | null;
  notas_auditoria?: string | null;
  photo_reuse_justification?: string | null;
  approval_flow?: DdsPdfApprovalFlow | null;
};

export type DdsPdfSignatureInput = {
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

export type DdsPdfVideoInput = {
  original_name?: string | null;
  mime_type?: string | null;
  size_bytes?: number | null;
  uploaded_at?: string | Date | null;
  created_at?: string | Date | null;
  file_hash?: string | null;
  availability?: string | null;
};

export type OfficialDdsPdfOptions = {
  code?: string;
  validationUrl?: string;
  finalPdfHash?: string | null;
  isDraft?: boolean;
  logoDataUrl?: string | null;
  generatedAt?: string | Date;
  docFactory?: () => jsPDF;
  onDocCreated?: (doc: jsPDF) => void;
};

type TeamPhotoEvidence = {
  imageData?: string;
  capturedAt?: string | Date | null;
  hash?: string;
  metadata?: {
    latitude?: number;
    longitude?: number;
    accuracy?: number;
  };
};

type CellHookLike = {
  section?: string;
  row: { index: number };
  column: { index: number };
  cell: {
    raw?: unknown;
    x: number;
    y: number;
    width: number;
    height: number;
    styles: { textColor?: Rgb; fontStyle?: string };
  };
};

function normalizeLookupKey(value?: string | null): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function formatRoleLabel(value?: string | null): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '-';
  return ROLE_LABELS[normalizeLookupKey(raw)] ?? cleanWinAnsi(raw);
}

function formatDdsDateTime(value?: string | Date | null): string {
  return formatBrDateTime(value, { defaultMidnightForDateOnly: true });
}

function formatVideoBytes(sizeBytes?: number | null): string {
  const size = Number(sizeBytes || 0);
  if (!Number.isFinite(size) || size <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(
    Math.floor(Math.log(size) / Math.log(1024)),
    units.length - 1,
  );
  const value = size / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exponent]}`;
}

function slugifyDdsPdfSegment(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
}

export function buildDdsDocumentCode(
  dds: Pick<DdsPdfSource, 'id' | 'tema' | 'data'>,
): string {
  const candidateDate = dds.data ? new Date(dds.data) : new Date();
  const year = Number.isNaN(candidateDate.getTime())
    ? new Date().getFullYear()
    : candidateDate.getFullYear();
  const reference = String(dds.id || dds.tema || 'DDS')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-8)
    .toUpperCase();
  return `DDS-${year}-${reference || `${Date.now()}`.slice(-6)}`;
}

export function buildDdsPdfFilename(
  tema?: string | null,
  date?: string | Date | null,
): string {
  const safeTitle =
    slugifyDdsPdfSegment(cleanWinAnsi(tema || 'DDS')).slice(0, 44) || 'DDS';
  const safeDate = formatBrDate(date).replace(/\//g, '-');
  return `DDS_${safeTitle}_${safeDate}.pdf`;
}

function scaleColumnWidths(base: number[], contentWidth: number): number[] {
  const baseSum = base.reduce((sum, w) => sum + w, 0);
  if (Math.abs(contentWidth - baseSum) < 0.01) {
    return [...base];
  }
  const factor = contentWidth / baseSum;
  const scaled = base.map((w) => Number((w * factor).toFixed(2)));
  const currentSum = scaled.reduce((sum, w) => sum + w, 0);
  scaled[scaled.length - 1] = Number(
    (scaled[scaled.length - 1] + (contentWidth - currentSum)).toFixed(2),
  );
  return scaled;
}

function toColumnStyles(
  widths: number[],
): Record<number, { cellWidth: number }> {
  const styles: Record<number, { cellWidth: number }> = {};
  widths.forEach((cellWidth, idx) => {
    styles[idx] = { cellWidth };
  });
  return styles;
}

function isTeamPhotoSignature(type?: string | null): boolean {
  return Boolean(type && TEAM_PHOTO_SIGNATURE_PATTERN.test(type));
}

function parseTeamPhotoMetadata(
  metadata: TeamPhotoEvidence['metadata'],
): TeamPhotoEvidence['metadata'] | undefined {
  if (!metadata) return undefined;
  return {
    latitude:
      typeof metadata.latitude === 'number' ? metadata.latitude : undefined,
    longitude:
      typeof metadata.longitude === 'number' ? metadata.longitude : undefined,
    accuracy:
      typeof metadata.accuracy === 'number' ? metadata.accuracy : undefined,
  };
}

function parseTeamPhoto(
  signature: DdsPdfSignatureInput,
): TeamPhotoEvidence | null {
  const payload = String(signature.signature_data || '').trim();
  if (!payload) return null;
  try {
    const parsed = JSON.parse(payload) as
      | (TeamPhotoEvidence & { image_data?: string; captured_at?: string })
      | null;
    if (!parsed) return null;
    const imageData = String(
      parsed.imageData || parsed.image_data || '',
    ).trim();
    if (!imageData) return null;
    const capturedAt =
      typeof parsed.capturedAt === 'string'
        ? parsed.capturedAt
        : typeof parsed.captured_at === 'string'
          ? parsed.captured_at
          : signature.created_at;
    return {
      imageData,
      capturedAt,
      hash: typeof parsed.hash === 'string' ? parsed.hash : undefined,
      metadata: parseTeamPhotoMetadata(parsed.metadata),
    };
  } catch {
    if (payload.startsWith('data:image/')) {
      return { imageData: payload, capturedAt: signature.created_at };
    }
    return null;
  }
}

function isHmacSignatureRecord(signature: DdsPdfSignatureInput): boolean {
  if (signature.type === 'hmac') return true;
  const raw = String(signature.signature_data || '').trim();
  return !raw.startsWith('data:image') && /^[a-f0-9]{64}$/i.test(raw);
}

function inferImageFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  const lower = dataUrl.slice(0, 40).toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'JPEG';
  if (lower.includes('webp')) return 'WEBP';
  return 'PNG';
}

function resolveClosingSignerLabel(
  dds: DdsPdfSource,
  signature: DdsPdfSignatureInput,
): string {
  if (dds.facilitador_id && signature.user_id === dds.facilitador_id) {
    return 'Facilitador';
  }
  return resolveServerSignatureTypeLabel(signature.type);
}

function resolveApprovalStatusStyle(
  rawText: string,
): { textColor: Rgb; fontStyle: 'bold' | 'normal' } | null {
  const key = normalizeLookupKey(rawText);
  if (key === '-' || key === 'n/a' || key === 'na') {
    return { textColor: DDS_TONE_MUTED, fontStyle: 'normal' };
  }
  if (key.includes('cancelad') || key.includes('reprov')) {
    return { textColor: DDS_TONE_DANGER, fontStyle: 'bold' };
  }
  if (key.includes('pendente')) {
    return { textColor: DDS_TONE_WARNING, fontStyle: 'bold' };
  }
  if (key.includes('aprovad')) {
    return { textColor: DDS_TONE_SUCCESS, fontStyle: 'bold' };
  }
  return null;
}

function findDecisionEvent(
  events: DdsPdfApprovalEvent[],
  cycle: number | null | undefined,
  levelOrder: number,
): DdsPdfApprovalEvent | undefined {
  return [...events]
    .reverse()
    .find(
      (event) =>
        event.cycle === cycle &&
        event.level_order === levelOrder &&
        ['approved', 'rejected', 'canceled'].includes(String(event.action)),
    );
}

function drawApprovalsTable(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  approvalFlow: DdsPdfApprovalFlow,
): void {
  if (approvalFlow.activeCycle == null || approvalFlow.steps.length === 0) {
    return;
  }
  const layout = resolveStandardPdfLayout(ctx);
  const widths = scaleColumnWidths(APPROVAL_BASE_WIDTHS, layout.contentWidth);

  drawStandardAutoTable(ctx, autoTableFn, {
    title: 'Aprovações',
    head: [
      ['Etapa', 'Perfil', 'Status', 'Responsável', 'Data e hora', 'Assinatura'],
    ],
    body: approvalFlow.steps.map((step) => {
      const decisionEvent = findDecisionEvent(
        approvalFlow.events,
        approvalFlow.activeCycle,
        step.level_order,
      );
      const decidedAt = decisionEvent?.event_at || step.decided_at;
      const statusText = step.status
        ? (APPROVAL_STATUS_LABELS[step.status] ?? cleanWinAnsi(step.status))
        : 'Não registrado';
      const actorLabel = decisionEvent
        ? cleanWinAnsi(
            decisionEvent.actor?.nome || decisionEvent.actor_user_id || '-',
          )
        : '-';
      return [
        cleanWinAnsi(step.title),
        formatRoleLabel(step.approver_role),
        statusText,
        actorLabel,
        decidedAt ? formatDdsDateTime(decidedAt) : '-',
        step.actor_signature_hash ? 'PIN confirmado' : '-',
      ];
    }),
    semanticColumns: false,
    overrides: {
      tableWidth: layout.contentWidth,
      styles: {
        font: 'helvetica',
        fontSize: 7.5,
        textColor: [15, 23, 42] as Rgb,
        lineColor: [203, 213, 225] as Rgb,
        lineWidth: 0.18,
        cellPadding: 1.5,
        overflow: 'linebreak',
        valign: 'middle',
      },
      columnStyles: toColumnStyles(widths),
      didParseCell: (data: CellHookLike) => {
        if (data.section !== 'body' || data.column.index !== 2) return;
        const style = resolveApprovalStatusStyle(
          typeof data.cell.raw === 'string' ? data.cell.raw : '',
        );
        if (!style) return;
        data.cell.styles.textColor = style.textColor;
        data.cell.styles.fontStyle = style.fontStyle;
      },
    },
  });
}

function classifyAttendanceSignature(signature?: DdsPdfSignatureInput): {
  text: string;
  inlineImage: string | null;
  dateText: string;
} {
  if (!signature) {
    return { text: 'Não assinou', inlineImage: null, dateText: '-' };
  }
  const dateText = formatDdsDateTime(
    signature.signed_at || signature.created_at,
  );
  if (isHmacSignatureRecord(signature)) {
    return { text: 'PIN confirmado', inlineImage: null, dateText };
  }
  const rawData = String(signature.signature_data || '').trim();
  if (rawData.startsWith('data:image/')) {
    return { text: '', inlineImage: rawData, dateText };
  }
  const normalizedType = String(signature.type || '')
    .trim()
    .toLowerCase();
  if (normalizedType === 'acknowledgement' || normalizedType === 'simple') {
    return { text: 'Aceite eletrônico', inlineImage: null, dateText };
  }
  return { text: 'Assinatura registrada', inlineImage: null, dateText };
}

function drawAttendanceInlineSignature(
  ctx: StandardPdfContext,
  imageData: string,
  cell: { x: number; y: number; width: number; height: number },
): void {
  const { doc } = ctx;
  const maxW = Math.min(28, Math.max(4, cell.width - 3));
  const maxH = Math.min(7, Math.max(3, cell.height - 1.6));

  try {
    let drawW = maxW;
    let drawH = maxH;
    try {
      const props = doc.getImageProperties(imageData);
      const ratio = Math.min(
        maxW / Math.max(1, props.width),
        maxH / Math.max(1, props.height),
      );
      drawW = props.width * ratio;
      drawH = props.height * ratio;
    } catch {
      // Mantém caixa máxima segura caso o parser não extraia dimensões.
    }
    const imgX = cell.x + (cell.width - drawW) / 2;
    const imgY = cell.y + (cell.height - drawH) / 2;
    doc.addImage(
      imageData,
      inferImageFormat(imageData),
      imgX,
      imgY,
      drawW,
      drawH,
    );
  } catch {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...DDS_TONE_MUTED);
    doc.text(
      'Assinatura registrada',
      cell.x + cell.width / 2,
      cell.y + cell.height / 2 + 1,
      { align: 'center' },
    );
  }
}

function applyAttendanceStatusCellStyle(data: CellHookLike): void {
  if (data.section !== 'body' || data.column.index !== 3) return;
  const text = typeof data.cell.raw === 'string' ? data.cell.raw : '';
  if (text === 'Não assinou') {
    data.cell.styles.textColor = DDS_TONE_DANGER;
    data.cell.styles.fontStyle = 'bold';
  } else if (text === 'PIN confirmado' || text === 'Aceite eletrônico') {
    data.cell.styles.textColor = DDS_TONE_BRAND;
    data.cell.styles.fontStyle = 'bold';
  } else if (text === 'Assinatura registrada') {
    data.cell.styles.textColor = DDS_TONE_MUTED;
  }
}

function drawAttendanceTable(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  participants: DdsPdfParticipant[],
  participantCount: number,
  signatureByUserId: Map<string, DdsPdfSignatureInput>,
): void {
  if (participants.length === 0) return;
  const layout = resolveStandardPdfLayout(ctx);
  const anySigned = participants.some((p) =>
    Boolean(p.id && signatureByUserId.has(p.id)),
  );
  const title = `Lista de presença (${participantCount})`;

  if (!anySigned) {
    const widths = scaleColumnWidths(
      ATTENDANCE_UNSIGNED_BASE_WIDTHS,
      layout.contentWidth,
    );
    drawStandardAutoTable(ctx, autoTableFn, {
      title,
      head: [['#', 'Nome', 'Função']],
      body: participants.map((participant, index) => [
        index + 1,
        cleanWinAnsi(participant.nome),
        cleanWinAnsi(participant.funcao),
      ]),
      semanticColumns: false,
      overrides: {
        tableWidth: layout.contentWidth,
        styles: {
          font: 'helvetica',
          fontSize: 7.6,
          textColor: [15, 23, 42] as Rgb,
          lineColor: [203, 213, 225] as Rgb,
          lineWidth: 0.18,
          cellPadding: 1.8,
          minCellHeight: 8.6,
          overflow: 'linebreak',
          valign: 'middle',
        },
        columnStyles: toColumnStyles(widths),
      },
    });
    return;
  }

  const widths = scaleColumnWidths(
    ATTENDANCE_SIGNED_BASE_WIDTHS,
    layout.contentWidth,
  );
  const inlineImages = new Map<number, string>();
  const body = participants.map((participant, index) => {
    const sig = participant.id
      ? signatureByUserId.get(participant.id)
      : undefined;
    const classified = classifyAttendanceSignature(sig);
    if (classified.inlineImage) {
      inlineImages.set(index, classified.inlineImage);
    }
    return [
      index + 1,
      cleanWinAnsi(participant.nome),
      cleanWinAnsi(participant.funcao),
      classified.text,
      classified.dateText,
    ];
  });

  drawStandardAutoTable(ctx, autoTableFn, {
    title,
    head: [['#', 'Nome', 'Função', 'Assinatura', 'Data e hora']],
    body,
    semanticColumns: false,
    overrides: {
      tableWidth: layout.contentWidth,
      styles: {
        font: 'helvetica',
        fontSize: 7.4,
        textColor: [15, 23, 42] as Rgb,
        lineColor: [203, 213, 225] as Rgb,
        lineWidth: 0.18,
        cellPadding: 1.5,
        minCellHeight: 8.6,
        overflow: 'linebreak',
        valign: 'middle',
      },
      columnStyles: {
        ...toColumnStyles(widths),
        3: { cellWidth: widths[3], halign: 'center' },
      },
      didParseCell: applyAttendanceStatusCellStyle,
      didDrawCell: (data: CellHookLike) => {
        if (data.section !== 'body' || data.column.index !== 3) return;
        const imageData = inlineImages.get(data.row.index);
        if (!imageData) return;
        drawAttendanceInlineSignature(ctx, imageData, data.cell);
      },
    },
  });
}

function buildTeamPhotoGalleryItems(teamPhotos: TeamPhotoEvidence[]) {
  return teamPhotos.map((photo, index) => {
    const metaParts = [
      photo.capturedAt
        ? `Capturada em: ${formatDdsDateTime(photo.capturedAt)}`
        : undefined,
      photo.hash ? `Hash: ${cleanWinAnsi(photo.hash)}` : undefined,
      photo.metadata?.latitude != null && photo.metadata?.longitude != null
        ? `GPS: ${photo.metadata.latitude.toFixed(4)}° / ${photo.metadata.longitude.toFixed(4)}°${photo.metadata.accuracy ? ` (±${photo.metadata.accuracy}m)` : ''}`
        : undefined,
    ];
    return {
      title: `Foto da equipe ${index + 1}`,
      description:
        'Evidência fotográfica registrada no DDS para comprovar participação da equipe e contexto de campo.',
      meta: metaParts.filter(Boolean).join(' | '),
      source: photo.imageData,
    };
  });
}

function buildDdsMetadataRows(
  dds: DdsPdfSource,
  code: string,
  teamPhotosCount: number,
  participantCount: number,
) {
  const companyCnpj = extractCompanyCnpj(
    dds.company?.razao_social,
    dds.company?.cnpj,
  );
  const companyName = resolveCompanyNameWithoutCnpj(
    dds.company?.razao_social,
    companyCnpj,
  );
  const statusLabel =
    DDS_STATUS_LABELS[String(dds.status || '')] ?? cleanWinAnsi(dds.status);
  return [
    { label: 'Código', value: code },
    { label: 'Status', value: statusLabel },
    { label: 'Empresa', value: companyName || '-' },
    { label: 'CNPJ', value: companyCnpj || '-' },
    { label: 'Data do DDS', value: formatBrDate(dds.data) },
    { label: 'Site / Obra', value: resolveSafeDisplayName(dds.site?.nome) },
    { label: 'Facilitador', value: dds.facilitador?.nome },
    { label: 'Participantes', value: participantCount },
    { label: 'Fotos registradas', value: teamPhotosCount },
    { label: 'Revisão', value: `v${dds.version ?? 1}` },
  ];
}

function drawDdsAuditSection(ctx: StandardPdfContext, dds: DdsPdfSource): void {
  const hasAuditDetails = Boolean(
    dds.resultado_auditoria || dds.data_auditoria || dds.auditado_por,
  );
  if (dds.status !== 'auditado' || !hasAuditDetails) return;
  drawStandardMetadataGrid(ctx, 'Resultado da auditoria', [
    { label: 'Auditado por', value: dds.auditado_por?.nome },
    { label: 'Data da auditoria', value: formatBrDate(dds.data_auditoria) },
    {
      label: 'Resultado',
      value:
        AUDIT_RESULT_LABELS[String(dds.resultado_auditoria || '')] ??
        cleanWinAnsi(dds.resultado_auditoria),
    },
  ]);
  if (dds.notas_auditoria) {
    drawStandardNarrativeSection(
      ctx,
      'Notas da auditoria',
      dds.notas_auditoria,
    );
  }
}

function drawDdsVideosTable(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  videoAttachments: DdsPdfVideoInput[],
): void {
  const availableVideos = (videoAttachments ?? []).filter(
    (video) =>
      video.availability === 'stored' ||
      video.availability === 'registered_without_signed_url',
  );
  if (availableVideos.length === 0) return;
  const layout = resolveStandardPdfLayout(ctx);
  drawStandardAutoTable(ctx, autoTableFn, {
    title: `Vídeos governados (${availableVideos.length})`,
    head: [['Arquivo', 'Tipo', 'Tamanho', 'Enviado em', 'Hash']],
    body: availableVideos.map((video) => [
      cleanWinAnsi(video.original_name || 'video'),
      cleanWinAnsi(video.mime_type || '-'),
      formatVideoBytes(video.size_bytes),
      formatDdsDateTime(video.uploaded_at || video.created_at),
      video.file_hash ? cleanWinAnsi(video.file_hash) : '-',
    ]),
    overrides: {
      tableWidth: layout.contentWidth,
      columnStyles: {
        0: { cellWidth: 50 },
        1: { cellWidth: 24 },
        2: { cellWidth: 22 },
        3: { cellWidth: 38 },
        4: { cellWidth: layout.contentWidth - 134 },
      },
    },
  });
}

async function drawDdsClosingSection(
  ctx: StandardPdfContext,
  dds: DdsPdfSource,
  participantSignatures: DdsPdfSignatureInput[],
  participantUserIds: Set<string>,
  code: string,
  validationUrl: string,
): Promise<void> {
  const closingSignatures = participantSignatures.filter(
    (signature) =>
      !(signature.user_id && participantUserIds.has(signature.user_id)),
  );
  await drawStandardClosingBlock(ctx, {
    signatures: closingSignatures.map((signature) => ({
      label: resolveClosingSignerLabel(dds, signature),
      name: cleanWinAnsi(signature.user?.nome || '-'),
      role: cleanWinAnsi(signature.user?.funcao || ''),
      date: formatDdsDateTime(signature.signed_at || signature.created_at),
      imageData: signature.signature_data ?? null,
      signatureType: signature.type,
      signatureHash: signature.signature_hash ?? null,
    })),
    code,
    validationUrl,
    hash: dds.final_pdf_hash_sha256 || undefined,
    title: 'Autenticidade e verificação',
    subtitle: 'Confira este DDS pelo QR Code ou pelo link.',
    accentColor: DDS_TONE_BRAND,
    isDraft: Boolean(ctx.isDraft),
  });
}

export async function drawDdsBlueprint(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  dds: DdsPdfSource,
  signatures: DdsPdfSignatureInput[],
  videoAttachments: DdsPdfVideoInput[],
  code: string,
  validationUrl: string,
): Promise<void> {
  const participants = dds.participants ?? [];
  const participantCount = dds.participant_count ?? participants.length;
  const teamPhotos = signatures
    .filter((signature) => isTeamPhotoSignature(signature.type))
    .map((signature) => parseTeamPhoto(signature))
    .filter((photo): photo is TeamPhotoEvidence => Boolean(photo));
  const participantSignatures = signatures.filter(
    (signature) =>
      !isTeamPhotoSignature(signature.type) &&
      signature.type !== TEAM_PHOTO_REUSE_JUSTIFICATION_TYPE,
  );

  drawStandardNarrativeSection(ctx, 'Tema', dds.tema);
  drawStandardNarrativeSection(ctx, 'Conteúdo', dds.conteudo);
  drawStandardMetadataGrid(
    ctx,
    'Identificação',
    buildDdsMetadataRows(dds, code, teamPhotos.length, participantCount),
  );
  drawDdsAuditSection(ctx, dds);

  if (dds.approval_flow) {
    drawApprovalsTable(ctx, autoTableFn, dds.approval_flow);
  }
  if (dds.photo_reuse_justification) {
    drawStandardNarrativeSection(
      ctx,
      'Justificativa de reutilização de fotos',
      dds.photo_reuse_justification,
    );
  }

  const signatureByUserId = new Map<string, DdsPdfSignatureInput>();
  for (const sig of participantSignatures) {
    if (sig.user_id && !signatureByUserId.has(sig.user_id)) {
      signatureByUserId.set(sig.user_id, sig);
    }
  }
  const participantUserIds = new Set<string>(
    participants
      .map((participant) => participant.id)
      .filter((id): id is string => Boolean(id)),
  );

  drawAttendanceTable(
    ctx,
    autoTableFn,
    participants,
    participantCount,
    signatureByUserId,
  );

  await drawStandardEvidenceGallery(ctx, {
    title: 'Registro fotográfico da equipe',
    items: buildTeamPhotoGalleryItems(teamPhotos),
  });

  drawDdsVideosTable(ctx, autoTableFn, videoAttachments);
  await drawDdsClosingSection(
    ctx,
    dds,
    participantSignatures,
    participantUserIds,
    code,
    validationUrl,
  );
}

export async function generateOfficialDdsPdf(
  dds: DdsPdfSource,
  signatures: DdsPdfSignatureInput[],
  videoAttachments: DdsPdfVideoInput[] = [],
  options?: OfficialDdsPdfOptions,
): Promise<{ buffer: Buffer; filename: string }> {
  const isDraft = options?.isDraft === true;
  const code =
    options?.code?.trim() ||
    dds.document_code?.trim() ||
    buildDdsDocumentCode(dds);
  const validationUrl = isDraft
    ? ''
    : String(options?.validationUrl ?? '').trim();

  if (!isDraft && !validationUrl) {
    throw new Error(
      'URL de validação pública obrigatória para gerar o PDF oficial do DDS.',
    );
  }

  const doc = options?.docFactory
    ? options.docFactory()
    : new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true,
      });
  options?.onDocCreated?.(doc);
  applyStandardWinAnsiFallback(doc);

  const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);
  ctx.isDraft = isDraft;
  const ctxLayout = resolveStandardPdfLayout(ctx);

  const companyName = resolveCompanyNameWithoutCnpj(
    dds.company?.razao_social,
    dds.company?.cnpj,
  );
  const statusLabel =
    DDS_STATUS_LABELS[String(dds.status || '')] ?? cleanWinAnsi(dds.status);

  const headerOptions: StandardHeaderOptions = {
    title: 'DIÁLOGO DIÁRIO DE SEGURANÇA',
    code,
    isDocumentNumber: false,
    date: formatBrDate(dds.data),
    dateLabel: 'Data',
    status: statusLabel,
    version: dds.version != null ? String(dds.version) : '1',
    companyName: cleanWinAnsi(companyName),
    logoBase64: options?.logoDataUrl ?? null,
    isDraft: ctx.isDraft,
    margin: ctxLayout.margin,
    contentWidth: ctxLayout.contentWidth,
    variant: 'pt',
  };
  ctx.y = applyStandardInstitutionalHeader(ctx, headerOptions);

  const ddsWithHash: DdsPdfSource =
    options?.finalPdfHash !== undefined
      ? { ...dds, final_pdf_hash_sha256: options.finalPdfHash }
      : dds;

  await drawDdsBlueprint(
    ctx,
    autoTable,
    ddsWithHash,
    signatures,
    videoAttachments,
    code,
    validationUrl,
  );

  applyStandardHeadersAndFooters(ctx, headerOptions, {
    code,
    generatedAt: formatDdsDateTime(
      options?.generatedAt ?? dds.pdf_generated_at ?? new Date(),
    ),
    isDraft: ctx.isDraft,
    skipHeader: true,
    drawWatermark: ctx.isDraft,
  });

  const filename = buildDdsPdfFilename(dds.tema, dds.data);
  const buffer = Buffer.from(doc.output('arraybuffer'));
  return { buffer, filename };
}
