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
  extractInlineLogoDataUrl,
  formatBrDate,
  formatBrDateTime,
  PT_PDF_LAYOUT,
  resolveCompanyNameWithoutCnpj,
  resolveSafeDisplayName,
  resolveStandardPdfLayout,
  type Rgb,
  type StandardHeaderOptions,
  type StandardPdfContext,
  type StandardSignatureEntry,
} from '../../shared/services/pdf-standard-jspdf';

type AutoTableFn = typeof autoTable;

// Espelho exato de operationalTheme + baseTone do navegador para paridade visual 0%
const RDO_TONE_BRAND: Rgb = [24, 81, 124];
const RDO_TONE_DANGER: Rgb = [185, 28, 28];
const RDO_TONE_WARNING: Rgb = [180, 83, 9];

export const RDO_STATUS_LABEL: Record<string, string> = {
  rascunho: 'Rascunho',
  enviado: 'Enviado',
  aprovado: 'Aprovado',
  cancelado: 'Cancelado',
};

const RDO_CLIMATE_LABEL: Record<string, string> = {
  ensolarado: 'Ensolarado',
  nublado: 'Nublado',
  chuvoso: 'Chuvoso',
  parcialmente_nublado: 'Parcialmente nublado',
};

const RDO_TURNO_LABEL: Record<string, string> = {
  manha: 'Manhã',
  tarde: 'Tarde',
  noite: 'Noite',
};

const RDO_OCORRENCIA_LABEL: Record<string, string> = {
  acidente: 'Acidente',
  incidente: 'Incidente',
  visita: 'Visita',
  paralisacao: 'Paralisação',
  outro: 'Outro',
};

type RdoLaborLike = {
  quantidade?: number | null;
  funcao?: string | null;
  turno?: string | null;
  horas?: number | string | null;
};

type RdoEquipmentLike = {
  nome?: string | null;
  quantidade?: number | null;
  horas_trabalhadas?: number | null;
  horas_ociosas?: number | null;
  observacao?: string | null;
};

type RdoMaterialLike = {
  descricao?: string | null;
  unidade?: string | null;
  quantidade?: number | null;
  fornecedor?: string | null;
};

type RdoServiceLike = {
  descricao?: string | null;
  percentual_concluido?: number | string | null;
  observacao?: string | null;
  fotos?: unknown[] | null;
};

type RdoOccurrenceLike = {
  tipo?: string | null;
  descricao?: string | null;
  hora?: string | null;
};

type ParsedSignature = {
  nome?: string;
  cpf?: string;
  signed_at?: string;
};

export type RdoPdfSource = {
  id?: string;
  numero?: string | null;
  data?: string | Date | null;
  status?: string | null;
  version?: number | null;
  company_id?: string | null;
  site_id?: string | null;
  responsavel_id?: string | null;
  clima_manha?: string | null;
  clima_tarde?: string | null;
  temperatura_min?: number | string | null;
  temperatura_max?: number | string | null;
  condicao_terreno?: string | null;
  mao_de_obra?: RdoLaborLike[] | null;
  equipamentos?: RdoEquipmentLike[] | null;
  materiais_recebidos?: RdoMaterialLike[] | null;
  servicos_executados?: RdoServiceLike[] | null;
  ocorrencias?: RdoOccurrenceLike[] | null;
  houve_acidente?: boolean | null;
  houve_paralisacao?: boolean | null;
  motivo_paralisacao?: string | null;
  observacoes?: string | null;
  programa_servicos_amanha?: string | null;
  assinatura_responsavel?: string | null;
  assinatura_engenheiro?: string | null;
  company?: {
    id?: string;
    razao_social?: string | null;
    cnpj?: string | null;
    logo_url?: string | null;
  } | null;
  site?: {
    id?: string;
    nome?: string | null;
    cidade?: string | null;
    estado?: string | null;
  } | null;
  responsavel?: {
    id?: string;
    nome?: string | null;
  } | null;
  created_at?: string | Date | null;
  updated_at?: string | Date | null;
};

export type RdoActivityPhotoResolver = (
  activityIndex: number,
  photoIndex: number,
  photoReference: string | null,
) => Promise<string | null>;

export type OfficialRdoPdfOptions = {
  code?: string;
  validationUrl?: string;
  isDraft?: boolean;
  logoDataUrl?: string | null;
  resolveActivityPhotoDataUrl?: RdoActivityPhotoResolver;
  generatedAt?: string | Date;
  docFactory?: () => jsPDF;
  onDocCreated?: (doc: jsPDF) => void;
};

export function maskCpfForPdf(value?: string | null): string {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length !== 11) {
    return '-';
  }

  return `***.***.***-${digits.slice(-2)}`;
}

function parseSignature(raw?: string | null): ParsedSignature | null {
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const nome =
      typeof parsed.nome === 'string'
        ? parsed.nome
        : typeof parsed.aceite_por === 'string'
          ? parsed.aceite_por
          : undefined;
    const cpf = typeof parsed.cpf === 'string' ? parsed.cpf : undefined;
    const signed_at =
      typeof parsed.signed_at === 'string'
        ? parsed.signed_at
        : typeof parsed.realizado_em === 'string'
          ? parsed.realizado_em
          : undefined;

    if (!nome || !cpf) {
      return null;
    }

    return { nome, cpf, signed_at };
  } catch {
    return null;
  }
}

function parseRdoDocumentDate(value?: string | Date | null): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const looksLikeDateColumn =
      value.getUTCHours() === 0 &&
      value.getUTCMinutes() === 0 &&
      value.getUTCSeconds() === 0 &&
      value.getUTCMilliseconds() === 0;

    if (looksLikeDateColumn) {
      return new Date(
        value.getUTCFullYear(),
        value.getUTCMonth(),
        value.getUTCDate(),
      );
    }

    return new Date(value.getTime());
  }

  if (typeof value === 'string') {
    const dateOnlyMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const [, year, month, day] = dateOnlyMatch;
      return new Date(Number(year), Number(month) - 1, Number(day));
    }

    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  return new Date();
}

function getIsoYear(date: Date): number {
  const target = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
  );
  target.setUTCDate(target.getUTCDate() + 4 - (target.getUTCDay() || 7));
  return target.getUTCFullYear();
}

function getIsoWeekNumber(date: Date): number {
  const target = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
  );
  target.setUTCDate(target.getUTCDate() + 4 - (target.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(
    ((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7,
  );
}

export function buildRdoDocumentCode(
  reference?: string | number | null,
  dateValue?: string | Date | null,
): string {
  const documentDate = parseRdoDocumentDate(dateValue);
  const ref = cleanWinAnsi(reference)
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 8)
    .toUpperCase();

  return `RDO-${getIsoYear(documentDate)}-${String(
    getIsoWeekNumber(documentDate),
  ).padStart(2, '0')}-${ref || `${Date.now()}`.slice(-8)}`;
}

function sanitizeFilenameSegment(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

export function buildRdoPdfFilename(
  numeroOrCode?: string | null,
  dateValue?: string | Date | null,
): string {
  const safeRef = sanitizeFilenameSegment(cleanWinAnsi(numeroOrCode)) || 'RDO';
  const safeDate = formatBrDate(dateValue).replace(/\//g, '-');
  return `RDO_${safeRef}_${safeDate}.pdf`;
}

function buildClimateLabel(value?: string | null): string {
  return cleanWinAnsi(RDO_CLIMATE_LABEL[value || ''] || value || '-');
}

function buildShiftLabel(value?: string | null): string {
  const key = String(value || '')
    .trim()
    .toLowerCase();
  return cleanWinAnsi(RDO_TURNO_LABEL[key] || value || '-');
}

function buildOccurrenceTypeLabel(value?: string | null): string {
  const key = String(value || '')
    .trim()
    .toLowerCase();
  return cleanWinAnsi(RDO_OCORRENCIA_LABEL[key] || value || '-');
}

function buildLocationLabel(rdo: RdoPdfSource): string {
  const city = rdo.site?.cidade?.trim();
  const state = rdo.site?.estado?.trim();

  if (city && state) return `${city}/${state}`;
  if (city) return city;
  if (state) return state;
  return '-';
}

function buildTemperatureRange(rdo: RdoPdfSource): string {
  if (rdo.temperatura_min == null && rdo.temperatura_max == null) {
    return '-';
  }

  const min = rdo.temperatura_min != null ? `${rdo.temperatura_min}°C` : '-';
  const max = rdo.temperatura_max != null ? `${rdo.temperatura_max}°C` : '-';
  return `${min} a ${max}`;
}

function buildRdoHeaderOptions(
  rdo: RdoPdfSource,
  code: string,
  options: OfficialRdoPdfOptions,
  isDraft: boolean,
): StandardHeaderOptions {
  const rdoNumber = cleanWinAnsi(rdo.numero);
  const hasRdoNumber = rdoNumber !== '-';
  const companyCnpj = extractCompanyCnpj(
    rdo.company?.razao_social,
    rdo.company?.cnpj,
  );
  const companyName = resolveCompanyNameWithoutCnpj(
    rdo.company?.razao_social,
    companyCnpj,
  );
  const inlineLogo = extractInlineLogoDataUrl(options.logoDataUrl);
  const rawDate =
    typeof rdo.data === 'string'
      ? rdo.data
      : parseRdoDocumentDate(rdo.data).toISOString();

  return {
    title: 'RELATÓRIO DIÁRIO DE OBRA',
    code: hasRdoNumber ? rdoNumber : code,
    isDocumentNumber: hasRdoNumber,
    version: rdo.version != null ? String(rdo.version) : '1',
    date: formatBrDate(rawDate),
    dateLabel: 'Data',
    status: RDO_STATUS_LABEL[rdo.status || ''] ?? cleanWinAnsi(rdo.status),
    companyName: cleanWinAnsi(companyName),
    logoBase64: inlineLogo?.base64 ?? null,
    logoFormat: inlineLogo?.format,
    isDraft,
    variant: 'pt',
  };
}

function buildRdoSignatures(rdo: RdoPdfSource): StandardSignatureEntry[] {
  const responsavel = parseSignature(rdo.assinatura_responsavel);
  const engineer = parseSignature(rdo.assinatura_engenheiro);
  const entries: StandardSignatureEntry[] = [];

  if (responsavel) {
    entries.push({
      label: 'Responsável pela obra',
      name: cleanWinAnsi(responsavel.nome || '-'),
      role: `CPF ${cleanWinAnsi(maskCpfForPdf(responsavel.cpf))}`,
      date: responsavel.signed_at,
      imageData: null,
      proofMode: 'operational_ack',
    });
  }

  if (engineer) {
    entries.push({
      label: 'Engenheiro responsável',
      name: cleanWinAnsi(engineer.nome || '-'),
      role: `CPF ${cleanWinAnsi(maskCpfForPdf(engineer.cpf))}`,
      date: engineer.signed_at,
      imageData: null,
      proofMode: 'operational_ack',
    });
  }

  return entries;
}

function drawRdoMetadataGrids(
  ctx: StandardPdfContext,
  rdo: RdoPdfSource,
): void {
  const companyCnpj = extractCompanyCnpj(
    rdo.company?.razao_social,
    rdo.company?.cnpj,
  );
  const companyName = resolveCompanyNameWithoutCnpj(
    rdo.company?.razao_social,
    companyCnpj,
  );

  drawStandardMetadataGrid(
    ctx,
    'Identificação do documento',
    [
      { label: 'Número do RDO', value: rdo.numero },
      { label: 'Data do registro', value: formatBrDate(rdo.data) },
      {
        label: 'Obra / Unidade',
        value: resolveSafeDisplayName(rdo.site?.nome),
      },
      { label: 'Cidade / UF', value: buildLocationLabel(rdo) },
      { label: 'Empresa', value: companyName || '-' },
      { label: 'CNPJ', value: companyCnpj || '-' },
      {
        label: 'Responsável',
        value: resolveSafeDisplayName(rdo.responsavel?.nome),
      },
      {
        label: 'Status operacional',
        value: RDO_STATUS_LABEL[rdo.status || ''] ?? cleanWinAnsi(rdo.status),
      },
      { label: 'Condição do terreno', value: rdo.condicao_terreno || '-' },
    ],
    2,
  );

  drawStandardMetadataGrid(
    ctx,
    'Condições operacionais do dia',
    [
      { label: 'Clima manhã', value: buildClimateLabel(rdo.clima_manha) },
      { label: 'Clima tarde', value: buildClimateLabel(rdo.clima_tarde) },
      { label: 'Temperatura', value: buildTemperatureRange(rdo) },
      {
        label: 'Acidente registrado',
        value: rdo.houve_acidente ? 'Sim' : 'Não',
        tone: rdo.houve_acidente ? 'danger' : 'default',
        textColor: rdo.houve_acidente ? RDO_TONE_DANGER : undefined,
      },
      {
        label: 'Paralisação',
        value: rdo.houve_paralisacao ? 'Sim' : 'Não',
        tone: rdo.houve_paralisacao ? 'warning' : 'default',
        textColor: rdo.houve_paralisacao ? RDO_TONE_WARNING : undefined,
      },
      { label: 'Motivo da paralisação', value: rdo.motivo_paralisacao || '-' },
    ],
    3,
  );
}

function drawRdoLaborTable(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  labor: RdoLaborLike[],
  contentWidth: number,
): void {
  if (!labor.length) return;
  const totalWorkers = labor.reduce(
    (sum, item) => sum + (item.quantidade || 0),
    0,
  );
  const workerUnit = totalWorkers === 1 ? 'trabalhador' : 'trabalhadores';
  drawStandardAutoTable(ctx, autoTableFn, {
    title: `Mão de obra mobilizada (${totalWorkers} ${workerUnit})`,
    head: [['Função', 'Quantidade', 'Turno', 'Horas']],
    body: labor.map((item) => [
      cleanWinAnsi(item.funcao),
      String(item.quantidade ?? 0),
      buildShiftLabel(item.turno),
      `${cleanWinAnsi(item.horas ?? 0)} h`,
    ]),
    overrides: {
      tableWidth: contentWidth,
      styles: { fontSize: 7.6, cellPadding: 2 },
      columnStyles: {
        0: { cellWidth: 56 },
        1: { cellWidth: 26 },
        2: { cellWidth: 28 },
        3: { cellWidth: contentWidth - 56 - 26 - 28 },
      },
    },
  });
}

function drawRdoEquipmentTable(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  equipment: RdoEquipmentLike[],
  contentWidth: number,
): void {
  if (!equipment.length) return;
  drawStandardAutoTable(ctx, autoTableFn, {
    title: `Equipamentos e disponibilidade (${equipment.length})`,
    head: [['Equipamento', 'Qtd.', 'H. trab.', 'H. ociosas', 'Observação']],
    body: equipment.map((item) => [
      cleanWinAnsi(item.nome),
      String(item.quantidade ?? 0),
      String(item.horas_trabalhadas ?? 0),
      String(item.horas_ociosas ?? 0),
      cleanWinAnsi(item.observacao || '-'),
    ]),
    overrides: {
      tableWidth: contentWidth,
      styles: { fontSize: 7.6, cellPadding: 2 },
      columnStyles: {
        0: { cellWidth: 46 },
        1: { cellWidth: 16 },
        2: { cellWidth: 20 },
        3: { cellWidth: 22 },
        4: { cellWidth: contentWidth - 46 - 16 - 20 - 22 },
      },
    },
  });
}

function drawRdoMaterialsTable(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  materials: RdoMaterialLike[],
  contentWidth: number,
): void {
  if (!materials.length) return;
  drawStandardAutoTable(ctx, autoTableFn, {
    title: `Materiais recebidos (${materials.length})`,
    head: [['Descrição', 'Unidade', 'Quantidade', 'Fornecedor']],
    body: materials.map((item) => [
      cleanWinAnsi(item.descricao),
      cleanWinAnsi(item.unidade),
      String(item.quantidade ?? 0),
      cleanWinAnsi(item.fornecedor || '-'),
    ]),
    overrides: {
      tableWidth: contentWidth,
      styles: { fontSize: 7.6, cellPadding: 2 },
      columnStyles: {
        0: { cellWidth: 60 },
        1: { cellWidth: 20 },
        2: { cellWidth: 26 },
        3: { cellWidth: contentWidth - 60 - 20 - 26 },
      },
    },
  });
}

function drawRdoServicesTable(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  services: RdoServiceLike[],
  contentWidth: number,
): void {
  if (!services.length) return;
  drawStandardAutoTable(ctx, autoTableFn, {
    title: `Frentes e serviços executados (${services.length})`,
    head: [['Serviço executado', '% concl.', 'Observação', 'Fotos']],
    body: services.map((item) => [
      cleanWinAnsi(item.descricao),
      `${cleanWinAnsi(item.percentual_concluido ?? 0)}%`,
      cleanWinAnsi(item.observacao || '-'),
      String(item.fotos?.length ?? 0),
    ]),
    overrides: {
      tableWidth: contentWidth,
      styles: { fontSize: 7.6, cellPadding: 2 },
      columnStyles: {
        0: { cellWidth: 60 },
        1: { cellWidth: 20 },
        2: { cellWidth: 44 },
        3: { cellWidth: contentWidth - 60 - 20 - 44 },
      },
    },
  });
}

function drawRdoOccurrencesTable(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  occurrences: RdoOccurrenceLike[],
  contentWidth: number,
): void {
  if (!occurrences.length) return;
  drawStandardAutoTable(ctx, autoTableFn, {
    title: `Ocorrências e registros do dia (${occurrences.length})`,
    head: [['Tipo', 'Descrição', 'Hora']],
    body: occurrences.map((item) => [
      buildOccurrenceTypeLabel(item.tipo),
      cleanWinAnsi(item.descricao),
      cleanWinAnsi(item.hora || '-'),
    ]),
    semanticColumns: [0],
    overrides: {
      tableWidth: contentWidth,
      styles: { fontSize: 7.6, cellPadding: 2 },
      columnStyles: {
        0: { cellWidth: 30 },
        1: { cellWidth: 110 },
        2: { cellWidth: contentWidth - 30 - 110 },
      },
    },
  });
}

function drawRdoOperationalTables(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  rdo: RdoPdfSource,
): void {
  const { contentWidth } = resolveStandardPdfLayout(ctx);
  drawRdoLaborTable(ctx, autoTableFn, rdo.mao_de_obra ?? [], contentWidth);
  drawRdoEquipmentTable(ctx, autoTableFn, rdo.equipamentos ?? [], contentWidth);
  drawRdoMaterialsTable(
    ctx,
    autoTableFn,
    rdo.materiais_recebidos ?? [],
    contentWidth,
  );
  drawRdoServicesTable(
    ctx,
    autoTableFn,
    rdo.servicos_executados ?? [],
    contentWidth,
  );
  drawRdoOccurrencesTable(
    ctx,
    autoTableFn,
    rdo.ocorrencias ?? [],
    contentWidth,
  );
}

async function drawRdoEvidenceGallery(
  ctx: StandardPdfContext,
  rdo: RdoPdfSource,
  strictEvidence: boolean,
  resolver?: RdoActivityPhotoResolver,
): Promise<void> {
  const evidenceReferences = (rdo.servicos_executados ?? []).flatMap(
    (service, activityIndex) =>
      (service.fotos ?? []).map((photoReference, photoIndex) => ({
        activityIndex,
        photoIndex,
        reference: typeof photoReference === 'string' ? photoReference : '',
        service,
      })),
  );

  if (!evidenceReferences.length) return;

  const evidenceItems = evidenceReferences.map(
    ({ activityIndex, photoIndex, reference, service }) => ({
      title: `Atividade ${activityIndex + 1} - Foto ${photoIndex + 1}`,
      description: cleanWinAnsi(
        service.descricao || 'Registro fotográfico de atividade.',
      ),
      meta: `Atividade ${activityIndex + 1} • Foto ${photoIndex + 1} • ${service.percentual_concluido ?? 0}% concluído`,
      source: reference || undefined,
    }),
  );

  await drawStandardEvidenceGallery(ctx, {
    title: `Galeria fotográfica das atividades (${evidenceItems.length})`,
    items: evidenceItems,
    strict: strictEvidence,
    resolveImageDataUrl: resolver
      ? async (_item, index) => {
          const target = evidenceReferences[index];
          if (!target) {
            return null;
          }
          return resolver(
            target.activityIndex,
            target.photoIndex,
            target.reference,
          );
        }
      : undefined,
  });
}

export async function generateOfficialRdoPdf(
  rdo: RdoPdfSource,
  options: OfficialRdoPdfOptions = {},
): Promise<{ buffer: Buffer; filename: string; documentCode: string }> {
  const isDraft = options.isDraft === true;
  const code =
    options.code?.trim() ||
    buildRdoDocumentCode(rdo.id || rdo.numero, rdo.data);
  const validationUrl = isDraft ? '' : (options.validationUrl ?? '');

  const doc = options.docFactory
    ? options.docFactory()
    : new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  applyStandardWinAnsiFallback(doc);
  options.onDocCreated?.(doc);

  const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);
  ctx.isDraft = isDraft;

  const headerOptions = buildRdoHeaderOptions(rdo, code, options, isDraft);
  ctx.y = applyStandardInstitutionalHeader(ctx, headerOptions);

  drawRdoMetadataGrids(ctx, rdo);
  drawRdoOperationalTables(ctx, autoTable, rdo);
  await drawRdoEvidenceGallery(
    ctx,
    rdo,
    !isDraft,
    options.resolveActivityPhotoDataUrl,
  );

  drawStandardNarrativeSection(ctx, 'Observações gerais', rdo.observacoes);
  drawStandardNarrativeSection(
    ctx,
    'Programação prevista para o próximo dia',
    rdo.programa_servicos_amanha,
  );

  await drawStandardClosingBlock(ctx, {
    signatures: buildRdoSignatures(rdo),
    code,
    validationUrl,
    title: 'Assinaturas e verificação',
    subtitle: 'Confira este RDO pelo QR Code ou pelo link.',
    isDraft,
    accentColor: RDO_TONE_BRAND,
  });

  applyStandardHeadersAndFooters(ctx, headerOptions, {
    code,
    generatedAt: formatBrDateTime(options.generatedAt ?? new Date()),
    isDraft,
    skipHeader: true,
    drawWatermark: isDraft,
  });

  const dateForFilename =
    typeof rdo.data === 'string'
      ? rdo.data
      : parseRdoDocumentDate(rdo.data).toISOString();
  const filename = buildRdoPdfFilename(rdo.numero || code, dateForFilename);
  const buffer = Buffer.from(doc.output('arraybuffer'));
  return { buffer, filename, documentCode: code };
}
