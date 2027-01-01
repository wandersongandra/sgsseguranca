import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  applyStandardHeadersAndFooters,
  applyStandardInstitutionalHeader,
  applyStandardWinAnsiFallback,
  cleanWinAnsi,
  createStandardPdfContext,
  drawStandardClosingBlock,
  drawStandardMetadataGrid,
  drawStandardNarrativeSection,
  drawStandardParticipantTable,
  extractCompanyCnpj,
  extractInlineLogoDataUrl,
  formatBrDate,
  formatBrDateTime,
  PT_PDF_LAYOUT,
  resolveCompanyNameWithoutCnpj,
  resolveSafeDisplayName,
  type Rgb,
  type StandardHeaderOptions,
  type StandardMetadataField,
  type StandardPdfContext,
} from '../../shared/services/pdf-standard-jspdf';

type AutoTableFn = typeof autoTable;

// Espelho exato de operationalTheme + baseTone do navegador para paridade visual 0%
const DID_TONE_BRAND: Rgb = [24, 81, 124];

export const DID_STATUS_LABEL: Record<string, string> = {
  rascunho: 'Rascunho',
  alinhado: 'Alinhado',
  executado: 'Executado',
  arquivado: 'Arquivado',
};

export const DID_TURNO_LABEL: Record<string, string> = {
  manha: 'Manhã',
  tarde: 'Tarde',
  noite: 'Noite',
  integral: 'Integral',
};

export type DidParticipantPdfLike = {
  id?: string;
  nome?: string | null;
  funcao?: string | null;
};

export type DidPdfSource = {
  id?: string;
  titulo?: string | null;
  descricao?: string | null;
  data?: string | Date | null;
  turno?: string | null;
  frente_trabalho?: string | null;
  atividade_principal?: string | null;
  atividades_planejadas?: string | null;
  riscos_operacionais?: string | null;
  controles_planejados?: string | null;
  epi_epc_aplicaveis?: string | null;
  observacoes?: string | null;
  status?: string | null;
  company_id?: string | null;
  site_id?: string | null;
  responsavel_id?: string | null;
  created_at?: string | Date | null;
  updated_at?: string | Date | null;
  company?: {
    id?: string;
    razao_social?: string | null;
    cnpj?: string | null;
    logo_url?: string | null;
  } | null;
  site?: {
    id?: string;
    nome?: string | null;
  } | null;
  responsavel?: {
    id?: string;
    nome?: string | null;
  } | null;
  participants?: DidParticipantPdfLike[] | null;
};

export type OfficialDidPdfOptions = {
  code?: string;
  validationUrl?: string;
  isDraft?: boolean;
  logoDataUrl?: string | null;
  generatedAt?: string | Date;
  docFactory?: () => jsPDF;
  onDocCreated?: (doc: jsPDF) => void;
};

export function getDidStatusLabel(status?: string | null): string {
  const key = String(status || '').trim();
  return DID_STATUS_LABEL[key] ?? (key || '-');
}

export function getDidTurnoLabel(turno?: string | null): string {
  if (!turno) {
    return 'Não informado';
  }
  return DID_TURNO_LABEL[turno] || turno;
}

function resolveDidText(
  value?: string | number | null,
  fallback = 'Não informado',
): string {
  const normalized = cleanWinAnsi(value);
  return normalized === '-' ? fallback : normalized;
}

export function buildDidDocumentCode(
  did: Pick<DidPdfSource, 'id' | 'titulo' | 'data' | 'created_at'>,
): string {
  const candidateDate = did.data
    ? new Date(did.data)
    : did.created_at
      ? new Date(did.created_at)
      : new Date();
  const year = Number.isNaN(candidateDate.getTime())
    ? new Date().getFullYear()
    : candidateDate.getFullYear();
  const reference = String(did.id || did.titulo || 'DID')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-8)
    .toUpperCase();

  return `DID-${year}-${reference || String(Date.now()).slice(-6)}`;
}

function sanitizeFilenameSegment(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

export function buildDidPdfFilename(
  titulo?: string | null,
  date?: string | Date | null,
): string {
  const safeTitle = sanitizeFilenameSegment(cleanWinAnsi(titulo)) || 'DID';
  const safeDate = formatBrDate(date).replace(/\//g, '-');
  return `DID_${safeTitle}_${safeDate}.pdf`;
}

function buildDidHeaderOptions(
  did: DidPdfSource,
  code: string,
  options: OfficialDidPdfOptions,
  isDraft: boolean,
): StandardHeaderOptions {
  const companyCnpj = extractCompanyCnpj(
    did.company?.razao_social,
    did.company?.cnpj,
  );
  const companyName = resolveCompanyNameWithoutCnpj(
    did.company?.razao_social,
    companyCnpj,
  );
  const inlineLogo = extractInlineLogoDataUrl(options.logoDataUrl);

  return {
    title: 'DIÁLOGO DO INÍCIO DO DIA',
    code,
    isDocumentNumber: false,
    version: '1',
    date: formatBrDate(did.data),
    dateLabel: 'Data',
    status: cleanWinAnsi(getDidStatusLabel(did.status)),
    companyName: cleanWinAnsi(companyName),
    logoBase64: inlineLogo?.base64 ?? null,
    logoFormat: inlineLogo?.format,
    isDraft,
    variant: 'pt',
  };
}

function buildDidMetadataFields(
  did: DidPdfSource,
  code: string,
): StandardMetadataField[] {
  const participantCount = did.participants?.length ?? 0;
  const companyCnpj = extractCompanyCnpj(
    did.company?.razao_social,
    did.company?.cnpj,
  );
  const companyName = resolveCompanyNameWithoutCnpj(
    did.company?.razao_social,
    companyCnpj,
  );

  return [
    { label: 'Código', value: code },
    { label: 'Título do DID', value: did.titulo },
    { label: 'Empresa', value: resolveDidText(companyName) },
    { label: 'CNPJ', value: resolveDidText(companyCnpj) },
    { label: 'Status', value: cleanWinAnsi(getDidStatusLabel(did.status)) },
    { label: 'Data do alinhamento', value: formatBrDate(did.data) },
    {
      label: 'Turno previsto',
      value: resolveDidText(getDidTurnoLabel(did.turno), 'A definir'),
    },
    {
      label: 'Site / Obra',
      value: resolveSafeDisplayName(did.site?.nome, 'Não informado'),
    },
    { label: 'Frente de trabalho', value: resolveDidText(did.frente_trabalho) },
    {
      label: 'Responsável pelo alinhamento',
      value: resolveDidText(did.responsavel?.nome),
    },
    { label: 'Participantes previstos', value: participantCount },
    { label: 'Criado em', value: formatBrDateTime(did.created_at) },
    { label: 'Última atualização', value: formatBrDateTime(did.updated_at) },
  ];
}

function drawDidNarratives(ctx: StandardPdfContext, did: DidPdfSource): void {
  drawStandardNarrativeSection(
    ctx,
    'Descrição e objetivo do alinhamento',
    did.descricao,
  );
  drawStandardNarrativeSection(
    ctx,
    'Atividade principal do turno',
    did.atividade_principal,
  );
  drawStandardNarrativeSection(
    ctx,
    'Atividades planejadas',
    did.atividades_planejadas,
  );
  drawStandardNarrativeSection(
    ctx,
    'Riscos operacionais prioritários',
    did.riscos_operacionais,
  );
  drawStandardNarrativeSection(
    ctx,
    'Barreiras e controles definidos',
    did.controles_planejados,
  );
  drawStandardNarrativeSection(
    ctx,
    'EPIs / EPCs aplicáveis',
    did.epi_epc_aplicaveis,
  );
  drawStandardNarrativeSection(
    ctx,
    'Observações e recados finais',
    did.observacoes,
  );
}

async function drawDidContent(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  did: DidPdfSource,
  code: string,
  validationUrl: string,
  isDraft: boolean,
): Promise<void> {
  const participants = did.participants ?? [];
  drawStandardMetadataGrid(
    ctx,
    'Identificação e contexto do turno',
    buildDidMetadataFields(did, code),
    2,
  );
  drawDidNarratives(ctx, did);
  drawStandardParticipantTable(
    ctx,
    autoTableFn,
    `Participantes (${participants.length})`,
    participants.map((participant) => ({
      name: participant.nome,
      role: participant.funcao,
    })),
  );
  await drawStandardClosingBlock(ctx, {
    signatures: [],
    code,
    validationUrl,
    title: 'Autenticidade e verificação',
    subtitle: 'Confira este DID pelo QR Code ou pelo link.',
    isDraft,
    accentColor: DID_TONE_BRAND,
  });
}

export async function generateOfficialDidPdf(
  did: DidPdfSource,
  options: OfficialDidPdfOptions = {},
): Promise<{ buffer: Buffer; filename: string; documentCode: string }> {
  const isDraft = options.isDraft === true;
  const code = options.code?.trim() || buildDidDocumentCode(did);
  const validationUrl = isDraft ? '' : (options.validationUrl ?? '');

  const doc = options.docFactory
    ? options.docFactory()
    : new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true,
      });
  applyStandardWinAnsiFallback(doc);
  options.onDocCreated?.(doc);

  const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);
  ctx.isDraft = isDraft;

  const headerOptions = buildDidHeaderOptions(did, code, options, isDraft);
  ctx.y = applyStandardInstitutionalHeader(ctx, headerOptions);

  await drawDidContent(ctx, autoTable, did, code, validationUrl, isDraft);

  applyStandardHeadersAndFooters(ctx, headerOptions, {
    code,
    generatedAt: formatBrDateTime(options.generatedAt ?? new Date()),
    isDraft,
    skipHeader: true,
    drawWatermark: isDraft,
  });

  const filename = buildDidPdfFilename(did.titulo, did.data);
  const buffer = Buffer.from(doc.output('arraybuffer'));
  return { buffer, filename, documentCode: code };
}
