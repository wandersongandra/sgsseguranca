import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { ptBR } from "date-fns/locale";
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  buildDocumentCode,
  createPdfContext,
  drawMetadataGrid,
  drawNarrativeSection,
  drawSemanticTable,
  extractCompanyCnpj,
  resolveCompanyNameWithoutCnpj,
} from "@/lib/pdf-system";
import type { MetadataFieldTone } from "@/lib/pdf-system";
import { pdfDocToBase64, type PdfOutputDoc } from "./pdfBase64";
import { safeFormatDate } from "@/lib/date/safeFormat";

export interface MonthlyReportPdfSource {
  id: string;
  titulo: string;
  mes: number;
  ano: number;
  companyName?: string | null;
  companyCnpj?: string | null;
  companyLogoUrl?: string | null;
  estatisticas: {
    aprs_count: number;
    pts_count: number;
    dds_count: number;
    checklists_count: number;
    trainings_count: number;
    epis_expired_count?: number;
  };
  analise_gandra: string;
  created_at: string;
}

export interface MonthlyReportMetadataItem {
  label: string;
  value: string;
}

function buildReportPeriod(report: MonthlyReportPdfSource) {
  return `${String(report.mes).padStart(2, "0")}/${report.ano}`;
}

function buildGeneratedAt(value: string) {
  return safeFormatDate(value, "dd/MM/yyyy 'às' HH:mm", { locale: ptBR }, "-");
}

function buildMonthlyReportFilename(report: MonthlyReportPdfSource) {
  return `Relatorio_SGS_Gestao_Seguranca_Trabalho_${report.mes}_${report.ano}.pdf`;
}

function resolveStatusSignal(report: MonthlyReportPdfSource): {
  label: string;
  tone: MetadataFieldTone;
} {
  const expiredEpis = report.estatisticas.epis_expired_count ?? 0;
  const totalRecords =
    report.estatisticas.aprs_count +
    report.estatisticas.pts_count +
    report.estatisticas.dds_count +
    report.estatisticas.checklists_count;

  if (expiredEpis > 0) {
    return { label: "Atenção", tone: "danger" };
  }

  if (totalRecords >= 25) {
    return { label: "Ativa", tone: "success" };
  }

  return { label: "Estável", tone: "default" };
}

function formatMonthlyCountStatus(
  count: number,
  singular: string,
  plural: string,
  emptyLabel: string,
): string {
  if (count <= 0) return emptyLabel;
  return `${count} ${count === 1 ? singular : plural}`;
}

function buildIndicatorRows(report: MonthlyReportPdfSource) {
  const expiredEpis = report.estatisticas.epis_expired_count ?? 0;
  return [
    {
      indicador: "APRs emitidas",
      quantidade: report.estatisticas.aprs_count,
      leitura: formatMonthlyCountStatus(
        report.estatisticas.aprs_count,
        "registrada",
        "registradas",
        "Sem registros",
      ),
    },
    {
      indicador: "PTs emitidas",
      quantidade: report.estatisticas.pts_count,
      leitura: formatMonthlyCountStatus(
        report.estatisticas.pts_count,
        "emitida",
        "emitidas",
        "Sem registros",
      ),
    },
    {
      indicador: "DDS realizados",
      quantidade: report.estatisticas.dds_count,
      leitura: formatMonthlyCountStatus(
        report.estatisticas.dds_count,
        "realizado",
        "realizados",
        "Sem registros",
      ),
    },
    {
      indicador: "Checklists executados",
      quantidade: report.estatisticas.checklists_count,
      leitura: formatMonthlyCountStatus(
        report.estatisticas.checklists_count,
        "executado",
        "executados",
        "Sem registros",
      ),
    },
    {
      indicador: "Treinamentos",
      quantidade: report.estatisticas.trainings_count,
      leitura: formatMonthlyCountStatus(
        report.estatisticas.trainings_count,
        "realizado",
        "realizados",
        "Sem registros",
      ),
    },
    {
      indicador: "EPIs vencidos",
      quantidade: expiredEpis,
      leitura: formatMonthlyCountStatus(
        expiredEpis,
        "vencido",
        "vencidos",
        "Sem pendências",
      ),
    },
  ];
}

export function buildMonthlyReportMetadata(
  report: MonthlyReportPdfSource,
  generatedAt: string,
): MonthlyReportMetadataItem[] {
  const companyCnpj = extractCompanyCnpj(report.companyName, report.companyCnpj);
  const companyName =
    resolveCompanyNameWithoutCnpj(report.companyName, companyCnpj) ||
    "Empresa não informada";
  return [
    { label: "Empresa", value: companyName },
    { label: "CNPJ", value: companyCnpj || "-" },
    {
      label: "Documento",
      value: report.titulo || "Fechamento mensal de conformidade",
    },
    { label: "Período", value: buildReportPeriod(report) },
    { label: "Emissão", value: generatedAt },
  ];
}

export function paginateMonthlyReportLines(
  lines: string[],
  firstPageLineCapacity: number,
  nextPageLineCapacity: number,
) {
  const safeFirstCapacity = Math.max(1, firstPageLineCapacity);
  const safeNextCapacity = Math.max(1, nextPageLineCapacity);
  const pages: string[][] = [];
  let cursor = 0;
  let capacity = safeFirstCapacity;

  while (cursor < lines.length) {
    pages.push(lines.slice(cursor, cursor + capacity));
    cursor += capacity;
    capacity = safeNextCapacity;
  }

  if (pages.length === 0) {
    pages.push(["-"]);
  }

  return pages;
}

export function generateMonthlyReportPdf(
  report: MonthlyReportPdfSource,
  options: {
    save?: boolean;
    output?: "base64";
    draftWatermark?: boolean;
  } = { save: true },
) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, "compliance");
  const isDraft = Boolean(options.draftWatermark);
  ctx.isDraft = isDraft;
  ctx.standardLayout = true;

  const period = buildReportPeriod(report);
  const code = buildDocumentCode(
    "REL",
    report.id || report.titulo,
    `${report.ano}-${String(report.mes).padStart(2, "0")}-01`,
  );
  const generatedAt = buildGeneratedAt(report.created_at);
  const companyCnpj = extractCompanyCnpj(report.companyName, report.companyCnpj);
  const companyName =
    resolveCompanyNameWithoutCnpj(report.companyName, companyCnpj) ||
    "Empresa não informada";
  const statusSignal = resolveStatusSignal(report);
  const totalRecords =
    report.estatisticas.aprs_count +
    report.estatisticas.pts_count +
    report.estatisticas.dds_count +
    report.estatisticas.checklists_count;

  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: "RELATÓRIO MENSAL DE SST",
    subtitle: "",
    code,
    codeLabel: "Código",
    date: period,
    dateLabel: "Período",
    status: statusSignal.label,
    version: "1",
    company: companyName,
    site: "Consolidado da empresa",
    logoUrl: report.companyLogoUrl || null,
    compactOnRepeat: false,
  });

  drawMetadataGrid(ctx, {
    title: "Identificação do relatório",
    columns: 2,
    fields: [
      ...buildMonthlyReportMetadata(report, generatedAt).map((item) => ({
        label: item.label,
        value: item.value,
      })),
      { label: "Status", value: statusSignal.label, tone: statusSignal.tone },
      { label: "Registros operacionais", value: String(totalRecords) },
      {
        label: "EPIs vencidos",
        value: String(report.estatisticas.epis_expired_count ?? 0),
        tone: (report.estatisticas.epis_expired_count ?? 0) > 0 ? "danger" : "success",
      },
    ],
  });

  drawSemanticTable(ctx, {
    title: "Indicadores consolidados do período",
    tone: "action",
    autoTable,
    head: [["Indicador", "Quantidade", "Situação"]],
    body: buildIndicatorRows(report).map((row) => [
      row.indicador,
      String(row.quantidade),
      row.leitura,
    ]),
    semanticRules: { profile: "audit", columns: [2] },
    overrides: {
      styles: { fontSize: 8, cellPadding: 2.3 },
      columnStyles: {
        0: { cellWidth: 48 },
        1: { cellWidth: 24 },
      },
    },
  });

  drawNarrativeSection(ctx, {
    title: "Análise do período",
    content: report.analise_gandra,
  });

  const validationContent = isDraft
    ? `Rascunho — prévia local não oficial (${code}) para ${companyName}, consolidando o período ${period}. A emissão oficial exige o PDF governado no SGS.`
    : `Documento ${code} emitido pelo sistema SGS para ${companyName}, consolidando o período ${period}.`;

  drawNarrativeSection(ctx, {
    title: "Validação e autenticidade",
    content: validationContent,
  });

  applyFooterGovernance(ctx, {
    code,
    generatedAt,
    draft: isDraft,
  });

  const filename = buildMonthlyReportFilename(report);

  if (options.save) {
    doc.save(filename);
  }

  if (options.output === "base64") {
    return {
      filename,
      base64: pdfDocToBase64(doc as unknown as PdfOutputDoc),
    };
  }

  return null;
}
