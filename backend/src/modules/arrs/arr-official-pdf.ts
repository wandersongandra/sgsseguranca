import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ArrStatus, type Arr } from './entities/arr.entity';
import {
  applyStandardHeadersAndFooters,
  cleanWinAnsi,
  drawStandardAutoTable,
  drawStandardClosingBlock,
  drawStandardMetadataGrid,
  drawStandardNarrativeSection,
  extractCompanyCnpj,
  extractInlineLogoDataUrl,
  formatBrDate,
  formatBrDateTime,
  resolveCompanyNameWithoutCnpj,
  STANDARD_PDF,
  type StandardPdfContext,
} from '../../shared/services/pdf-standard-jspdf';

const ARR_STATUS_LABEL: Record<string, string> = {
  tratada: 'Tratada',
  analisada: 'Analisada',
  rascunho: 'Rascunho',
  arquivada: 'Arquivada',
};

const ARR_RISK_LABEL: Record<string, string> = {
  critico: 'Crítico',
  alto: 'Alto',
  medio: 'Médio',
  baixo: 'Baixo',
};

const ARR_PROBABILITY_LABEL: Record<string, string> = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
};

const ARR_SEVERITY_LABEL: Record<string, string> = {
  leve: 'Leve',
  moderada: 'Moderada',
  grave: 'Grave',
  critica: 'Crítica',
};

export type OfficialArrPdfOptions = {
  logoBase64?: string | null;
  logoFormat?: 'PNG' | 'JPEG';
};

export async function generateOfficialArrPdf(
  arr: Arr,
  code: string,
  validationUrl: string,
  generatedAt: string,
  options?: OfficialArrPdfOptions,
): Promise<Buffer> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const ctx: StandardPdfContext = { doc, y: STANDARD_PDF.contentTopY };

  const company = arr.company as
    | (Arr['company'] & { cnpj?: string | null; logo_url?: string | null })
    | undefined;
  const companyCnpj = extractCompanyCnpj(company?.razao_social, company?.cnpj);
  const companyName = resolveCompanyNameWithoutCnpj(
    company?.razao_social || arr.company_id,
    companyCnpj,
  );
  const inlineLogo = !options?.logoBase64
    ? extractInlineLogoDataUrl(company?.logo_url)
    : null;
  const logoBase64 = options?.logoBase64 ?? inlineLogo?.base64 ?? null;
  const logoFormat = options?.logoFormat ?? inlineLogo?.format ?? 'PNG';

  const participants = Array.isArray(arr.participants) ? arr.participants : [];
  const statusLabel = ARR_STATUS_LABEL[arr.status] ?? cleanWinAnsi(arr.status);
  const criticalityLabel =
    arr.status === ArrStatus.ARQUIVADA
      ? 'Arquivado'
      : (ARR_RISK_LABEL[arr.nivel_risco] ?? 'Baixo');
  const criticalityTone =
    arr.status === ArrStatus.ARQUIVADA
      ? ('default' as const)
      : arr.nivel_risco === 'critico' || arr.nivel_risco === 'alto'
        ? ('danger' as const)
        : arr.nivel_risco === 'medio'
          ? ('warning' as const)
          : ('success' as const);

  drawStandardMetadataGrid(ctx, 'Identificação e avaliação de risco', [
    { label: 'Código', value: code },
    { label: 'Título', value: arr.titulo },
    { label: 'Empresa', value: companyName || arr.company_id },
    { label: 'CNPJ', value: companyCnpj || '-' },
    { label: 'Data', value: formatBrDate(arr.data) },
    { label: 'Status', value: statusLabel },
    {
      label: 'Criticidade',
      value: criticalityLabel,
      tone: criticalityTone,
    },
    { label: 'Site / Obra', value: arr.site?.nome || arr.site_id },
    { label: 'Frente de trabalho', value: arr.frente_trabalho },
    { label: 'Atividade principal', value: arr.atividade_principal },
    {
      label: 'Responsável',
      value: arr.responsavel?.nome || arr.responsavel_id,
    },
    {
      label: 'Nível de risco',
      value: ARR_RISK_LABEL[arr.nivel_risco] ?? cleanWinAnsi(arr.nivel_risco),
    },
    {
      label: 'Probabilidade',
      value:
        ARR_PROBABILITY_LABEL[arr.probabilidade] ??
        cleanWinAnsi(arr.probabilidade),
    },
    {
      label: 'Severidade',
      value: ARR_SEVERITY_LABEL[arr.severidade] ?? cleanWinAnsi(arr.severidade),
    },
    { label: 'Participantes', value: participants.length },
    { label: 'Data do documento', value: formatBrDate(arr.data) },
    { label: 'Última atualização', value: formatBrDateTime(arr.updated_at) },
  ]);

  if (
    arr.document_code ||
    arr.final_pdf_hash_sha256 ||
    arr.pdf_generated_at ||
    arr.emitted_by
  ) {
    drawStandardMetadataGrid(ctx, 'Rastreabilidade do PDF final', [
      { label: 'Código documental', value: code },
      {
        label: 'Hash SHA-256 do PDF',
        value:
          arr.final_pdf_hash_sha256 ||
          'Gerado no registro governado após emissão',
      },
      {
        label: 'PDF gerado em',
        value: formatBrDateTime(arr.pdf_generated_at || generatedAt),
      },
      { label: 'Emitido por', value: arr.emitted_by?.nome },
    ]);
  }

  drawStandardNarrativeSection(ctx, 'Descrição / contexto', arr.descricao);
  drawStandardNarrativeSection(
    ctx,
    'Condição observada',
    arr.condicao_observada,
  );
  drawStandardNarrativeSection(
    ctx,
    'Risco identificado',
    arr.risco_identificado,
  );
  drawStandardNarrativeSection(
    ctx,
    'Controles imediatos',
    arr.controles_imediatos,
  );
  drawStandardNarrativeSection(ctx, 'Ação recomendada', arr.acao_recomendada);
  drawStandardNarrativeSection(
    ctx,
    'EPIs e EPCs aplicáveis',
    arr.epi_epc_aplicaveis,
  );
  drawStandardNarrativeSection(ctx, 'Observações', arr.observacoes);

  if (participants.length > 0) {
    drawStandardAutoTable(ctx, autoTable, {
      title: `Participantes (${participants.length})`,
      head: [['#', 'Nome', 'Função']],
      body: participants.map((participant, index) => [
        String(index + 1),
        cleanWinAnsi(participant.nome),
        cleanWinAnsi(participant.funcao),
      ]),
      columnStyles: {
        0: { cellWidth: 12 },
        1: { cellWidth: STANDARD_PDF.contentWidth - 64 },
        2: { cellWidth: 52 },
      },
    });
  }

  await drawStandardClosingBlock(ctx, {
    code,
    validationUrl,
    hash: arr.final_pdf_hash_sha256 || undefined,
    subtitle:
      'Valide o documento pelo QR Code, pelo código público ou pela URL abaixo.',
  });

  applyStandardHeadersAndFooters(
    doc,
    {
      title: 'ANÁLISE DE RISCO RÁPIDA',
      code,
      isDocumentNumber: false,
      version: '1',
      date: formatBrDate(arr.data),
      dateLabel: 'Data',
      status: statusLabel,
      companyName: companyName || arr.company_id,
      logoBase64,
      logoFormat,
      isDraft: arr.status === ArrStatus.RASCUNHO,
    },
    {
      code,
      generatedAt: formatBrDateTime(generatedAt),
      issuer: arr.emitted_by?.nome,
      isDraft: arr.status === ArrStatus.RASCUNHO,
    },
  );

  return Buffer.from(doc.output('arraybuffer'));
}
