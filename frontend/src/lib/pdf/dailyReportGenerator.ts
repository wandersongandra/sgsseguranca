import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { format } from "date-fns";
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
  resolveSafeDisplayName,
} from "@/lib/pdf-system";
import type { MetadataFieldTone } from "@/lib/pdf-system";
import { pdfDocToBase64, type PdfOutputDoc } from "./pdfBase64";
import { resolveCompanyLogoDataUrl } from "./companyLogo";

export interface DailyReportPdfSource {
  companyName?: string | null;
  companyCnpj?: string | null;
  companyLogoUrl?: string | null;
  siteName?: string | null;
  userName?: string | null;
  generatedAt: string;
  summary: {
    total: number;
    critical: number;
    high: number;
    medium: number;
    documents: number;
    health: number;
    actions: number;
    slaBreached: number;
    slaDueToday: number;
  };
  complianceScore: number | null;
  pendingApprovals: {
    aprs: number;
    pts: number;
    checklists: number;
    nonconformities: number;
  };
  riskSummary: {
    alto: number;
    medio: number;
    baixo: number;
  };
  recentActivities: Array<{
    type?: string;
    title?: string;
    description?: string;
    timestamp?: string;
    user?: string;
  }>;
  siteCompliance: Array<{
    siteId?: string;
    siteName?: string;
    score?: number;
    label?: string;
  }>;
}

const MODULE_LABEL: Record<string, string> = {
  apr: "APR",
  pt: "PT",
  dds: "DDS",
  checklist: "Checklist",
  nonconformity: "NC",
  audit: "Auditoria",
  medical_exam: "Exame",
  training: "Treinamento",
  rdo: "RDO",
};

function resolveActivityType(type?: string): string {
  if (!type) return "Registro";
  return MODULE_LABEL[type] ?? type;
}

function resolveStatusSignal(score: number | null): {
  label: string;
  tone: MetadataFieldTone;
  message: string;
} {
  if (score == null) {
    return { label: "Calculando", tone: "default", message: "Dados sendo consolidados." };
  }
  if (score >= 85) {
    return {
      label: "Excelente",
      tone: "success",
      message: "Operação com excelente aderência operacional.",
    };
  }
  if (score >= 70) {
    return {
      label: "Controlado",
      tone: "default",
      message: "Pequenos ajustes elevarão o desempenho.",
    };
  }
  if (score >= 50) {
    return {
      label: "Atenção",
      tone: "warning",
      message: "Priorize regularizações para reduzir exposição.",
    };
  }
  return {
    label: "Crítico",
    tone: "danger",
    message: "Plano de ação imediato recomendado.",
  };
}

function resolveDailyCriticality(summary: DailyReportPdfSource["summary"]): {
  label: string;
  tone: MetadataFieldTone;
} {
  if (summary.critical > 0) {
    return { label: "Crítica", tone: "danger" };
  }
  if (summary.high > 0) {
    return { label: "Alta", tone: "warning" };
  }
  return { label: "Controlada", tone: "success" };
}

function buildCategoryRows(summary: DailyReportPdfSource["summary"]): string[][] {
  return [
    ["Críticos", String(summary.critical), summary.critical > 0 ? "Requer ação imediata" : "Sem ocorrências"],
    ["Altos", String(summary.high), summary.high > 0 ? "Prioridade alta" : "Sem ocorrências"],
    ["Médios", String(summary.medium), summary.medium > 0 ? "Monitoramento ativo" : "Sem ocorrências"],
    ["Documentação", String(summary.documents), summary.documents > 0 ? "Pendências documentais" : "Regularizado"],
    ["Saúde", String(summary.health), summary.health > 0 ? "Exames/EPIs pendentes" : "Regularizado"],
    ["Ações corretivas", String(summary.actions), summary.actions > 0 ? "Em andamento" : "Sem pendências"],
    ["SLA vencidos", String(summary.slaBreached), summary.slaBreached > 0 ? "Crítico - SLA extrapolado" : "Dentro do prazo"],
    ["Vencem hoje", String(summary.slaDueToday), summary.slaDueToday > 0 ? "Atenção imediata" : "Nenhum"],
  ];
}

export async function generateDailyReportPdf(
  source: DailyReportPdfSource,
  options: { save?: boolean; output?: "base64" } = { save: true },
) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, "compliance");
  ctx.standardLayout = true;

  const generatedDate = new Date(source.generatedAt);
  const today = format(generatedDate, "dd/MM/yyyy", { locale: ptBR });
  const generatedAtLabel = format(generatedDate, "dd/MM/yyyy 'às' HH:mm", { locale: ptBR });
  const dayLabel = format(generatedDate, "EEEE, d 'de' MMMM 'de' yyyy", { locale: ptBR });

  const companyCnpj = extractCompanyCnpj(source.companyName, source.companyCnpj);
  const company = resolveCompanyNameWithoutCnpj(source.companyName, companyCnpj) || "Empresa não informada";
  const site = resolveSafeDisplayName(source.siteName, "Todas as obras");
  const userName = resolveSafeDisplayName(source.userName, "Sistema");
  const code = buildDocumentCode("RDD", company, source.generatedAt.slice(0, 10));
  const statusSignal = resolveStatusSignal(source.complianceScore);
  const criticality = resolveDailyCriticality(source.summary);

  const logoUrl = await resolveCompanyLogoDataUrl({
    logo_url: source.companyLogoUrl,
  });

  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: "RELATÓRIO DIÁRIO DE OPERAÇÃO",
    subtitle: "",
    code,
    codeLabel: "Código",
    date: today,
    dateLabel: "Data",
    status: statusSignal.label,
    version: "1",
    company,
    site,
    logoUrl,
    compactOnRepeat: false,
  });

  drawMetadataGrid(ctx, {
    title: "Contexto do relatório",
    columns: 2,
    fields: [
      { label: "Empresa", value: company },
      { label: "CNPJ", value: companyCnpj || "-" },
      { label: "Obra / Setor", value: site },
      { label: "Referência", value: dayLabel },
      { label: "Emissão", value: generatedAtLabel },
      { label: "Emitido por", value: userName },
      { label: "Código", value: code },
      { label: "Conformidade", value: source.complianceScore != null ? `${source.complianceScore} pts` : "-" },
      { label: "Status", value: statusSignal.label, tone: statusSignal.tone },
      { label: "Criticidade", value: criticality.label, tone: criticality.tone },
      { label: "Pendências", value: String(source.summary.total) },
      { label: "Síntese operacional", value: statusSignal.message },
    ],
  });

  drawSemanticTable(ctx, {
    title: "Pendências por categoria",
    tone: "action",
    autoTable,
    head: [["Categoria", "Quantidade", "Status"]],
    body: buildCategoryRows(source.summary),
    semanticRules: { profile: "audit", columns: [2] },
    overrides: {
      styles: { fontSize: 8, cellPadding: 2.3 },
      columnStyles: { 0: { cellWidth: 55 }, 1: { cellWidth: 28 } },
    },
  });

  drawSemanticTable(ctx, {
    title: "Aprovações pendentes por módulo",
    tone: "default",
    autoTable,
    head: [["Módulo", "Aguardando aprovação"]],
    body: [
      ["APRs", String(source.pendingApprovals.aprs)],
      ["PTs", String(source.pendingApprovals.pts)],
      ["Checklists", String(source.pendingApprovals.checklists)],
      ["Não conformidades", String(source.pendingApprovals.nonconformities)],
    ],
    semanticRules: { profile: "audit", columns: [1] },
    overrides: {
      styles: { fontSize: 8, cellPadding: 2.3 },
      columnStyles: { 0: { cellWidth: 80 } },
    },
  });

  if (source.siteCompliance.length > 0) {
    drawSemanticTable(ctx, {
      title: "Conformidade por obra",
      tone: "action",
      autoTable,
      head: [["Obra / Setor", "Score", "Status"]],
      body: source.siteCompliance.map((s) => [
        resolveSafeDisplayName(s.siteName),
        s.score != null ? `${s.score} pts` : "-",
        s.label ?? "-",
      ]),
      semanticRules: { profile: "audit", columns: [2] },
      overrides: {
        styles: { fontSize: 8, cellPadding: 2.3 },
        columnStyles: { 0: { cellWidth: 80 }, 1: { cellWidth: 24 } },
      },
    });
  }

  if (source.recentActivities.length > 0) {
    drawSemanticTable(ctx, {
      title: "Atividades registradas no período",
      tone: "default",
      autoTable,
      head: [["Tipo", "Título", "Responsável", "Horário"]],
      body: source.recentActivities.slice(0, 15).map((a) => [
        resolveActivityType(a.type),
        a.title ?? a.description ?? "-",
        resolveSafeDisplayName(a.user),
        a.timestamp ? format(new Date(a.timestamp), "HH:mm", { locale: ptBR }) : "-",
      ]),
      semanticRules: { profile: "audit", columns: [1] },
      overrides: {
        styles: { fontSize: 7.5, cellPadding: 2 },
        columnStyles: { 0: { cellWidth: 20 }, 2: { cellWidth: 40 }, 3: { cellWidth: 18 } },
      },
    });
  }

  const riskTotal = source.riskSummary.alto + source.riskSummary.medio + source.riskSummary.baixo;
  drawNarrativeSection(ctx, {
    title: "Resumo de riscos ativos",
    content: riskTotal > 0
      ? `${source.riskSummary.alto} risco(s) alto(s), ${source.riskSummary.medio} médio(s) e ${source.riskSummary.baixo} baixo(s) catalogados no sistema. Total: ${riskTotal} riscos ativos.`
      : "Nenhum risco ativo registrado no sistema para o período analisado.",
  });

  applyFooterGovernance(ctx, {
    code,
    generatedAt: generatedAtLabel,
    draft: false,
  });

  const filename = `Relatorio_Diario_SGS_${source.generatedAt.slice(0, 10)}.pdf`;

  if (options.save) {
    doc.save(filename);
    return null;
  }

  if (options.output === "base64") {
    return {
      filename,
      base64: pdfDocToBase64(doc as unknown as PdfOutputDoc),
    };
  }

  return null;
}
