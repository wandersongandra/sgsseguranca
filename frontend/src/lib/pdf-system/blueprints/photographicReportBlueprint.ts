import type {
  PhotographicReport,
  PhotographicReportDay,
  PhotographicReportImage,
} from "@/services/photographicReportsService";
import type { AutoTableFn, PdfContext } from "../core/types";
import {
  extractCompanyCnpj,
  formatDate,
  resolveCompanyNameWithoutCnpj,
  resolveSafeDisplayName,
  sanitize,
} from "../core/format";
import {
  drawEvidenceGallery,
  drawGovernanceClosingBlock,
  drawMetadataGrid,
  drawNarrativeSection,
  drawSemanticTable,
} from "../components";

export type ResolveEvidenceImage = (
  item: { source?: string },
  index: number,
) => Promise<string | null>;

type PhotographicReportGroup = {
  day: PhotographicReportDay | null;
  images: PhotographicReportImage[];
};

export const PHOTOGRAPHIC_REPORT_AI_NOTICE =
  "Nota de transparência (IA): textos descritivos e recomendações deste relatório foram assistidos por inteligência artificial e revisados sob responsabilidade técnica do emitente.";

function hasAiAssistedContent(report: PhotographicReport): boolean {
  if (report.ai_summary?.trim()) {
    return true;
  }
  return report.images.some(
    (image) =>
      Boolean(
        image.ai_title?.trim() ||
          image.ai_description?.trim() ||
          image.ai_technical_assessment?.trim() ||
          image.ai_condition_classification?.trim() ||
          (image.ai_positive_points && image.ai_positive_points.length > 0) ||
          (image.ai_recommendations && image.ai_recommendations.length > 0),
      ),
  );
}

function formatClockRange(startTime?: string | null, endTime?: string | null) {
  const start = sanitize(startTime);
  const end = sanitize(endTime);

  if (start && end && start !== end) {
    return `${start} às ${end}`;
  }

  return start || end || "-";
}

function buildActivityTone(report: PhotographicReport) {
  const tone = String(report.report_tone || "").toLowerCase();
  const area = String(report.area_status || "").toLowerCase();

  if (tone.includes("prevent")) return "Preventivo";
  if (tone.includes("téc") || tone.includes("tec")) return "Técnico";
  if (area.includes("fechada") || area.includes("controlada")) return "Controlado";
  return "Operacional";
}

function buildReportSummary(report: PhotographicReport, totalPhotos: number, totalDays: number) {
  const areaStatus = sanitize(report.area_status);
  const shift = sanitize(report.shift);
  const activity = sanitize(report.activity_type);

  const base =
    `Relatório fotográfico de ${activity}, com ${totalPhotos} foto(s) distribuída(s) em ${totalDays} data(s) de registro.`;
  const controlNote =
    areaStatus === "Loja fechada" || areaStatus === "Área controlada" || shift === "Noturno"
      ? "O contexto operacional indica ambiente mais controlado, com menor interferência externa e melhores condições para execução segura das atividades."
      : "O registro foi conduzido em contexto operacional ativo, com observação visual da frente de serviço e rastreabilidade por imagem.";

  return `${base} ${controlNote}`;
}

function buildGeneralConditions(report: PhotographicReport) {
  const conditions: string[] = [];

  conditions.push(
    `Condição da área: ${sanitize(report.area_status)}. Turno: ${sanitize(report.shift)}.`,
  );

  if (
    report.area_status === "Loja fechada" ||
    report.area_status === "Área controlada" ||
    report.area_status === "Área isolada" ||
    report.shift === "Noturno"
  ) {
    conditions.push(
      "Considerando o ambiente com controle operacional ampliado, a atividade apresentou menor interferência externa e favoreceu a execução organizada do trabalho.",
    );
  } else {
    conditions.push(
      "A atividade ocorreu em cenário operacional regular, com acompanhamento visual suficiente para registrar o andamento das frentes de serviço.",
    );
  }

  if (report.general_observations) {
    conditions.push(`Observações do cadastro: ${sanitize(report.general_observations)}.`);
  }

  return conditions.join(" ");
}

function buildReportObjective(
  report: PhotographicReport,
  clientName: string,
  contractorName: string,
) {
  return [
    `Registrar de forma fotográfica a atividade de ${sanitize(report.activity_type)} executada para ${clientName}.`,
    `Obra: ${resolveSafeDisplayName(report.project_name)}.`,
    report.unit_name ? `Unidade: ${sanitize(report.unit_name)}.` : "",
    report.location ? `Local específico: ${sanitize(report.location)}.` : "",
    `Responsável: ${resolveSafeDisplayName(report.responsible_name)}.`,
    `Empresa executora: ${contractorName}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

function buildConsolidatedAssessment(report: PhotographicReport, totalPhotos: number) {
  if (report.ai_summary) {
    return sanitize(report.ai_summary);
  }

  const plural = totalPhotos > 1 ? "registros fotográficos" : "registro fotográfico";
  return `O conjunto apresenta ${plural} organizado(s), com rastreabilidade documental preservada e aderência ao tipo de atividade informado (${sanitize(report.activity_type)}).`;
}

function buildTechnicalOpinion(report: PhotographicReport) {
  const activity = sanitize(report.activity_type);
  const area = sanitize(report.area_status);
  const tone = sanitize(report.report_tone);

  return [
    `O parecer técnico considera a atividade de ${activity} com abordagem compatível ao contexto informado pelo usuário.`,
    `A condição da área foi registrada como ${area}, com tom editorial ${tone}.`,
    "Os textos gerados e a seleção fotográfica podem ser ajustados manualmente antes da emissão final, mantendo linguagem objetiva e profissional.",
  ].join(" ");
}

function buildFinalConclusion(report: PhotographicReport) {
  if (report.final_conclusion) {
    return sanitize(report.final_conclusion);
  }

  return [
    `Conclui-se que o relatório fotográfico da atividade de ${sanitize(report.activity_type)} foi estruturado com organização, rastreabilidade e leitura técnica adequada.`,
    "O material reúne dados da obra, período, responsáveis e evidências visuais para apoiar o acompanhamento operacional e documental.",
  ].join(" ");
}

function buildPhotoDescription(image: PhotographicReportImage) {
  const positivePoints = (image.ai_positive_points || []).filter(Boolean);
  const recommendations = (image.ai_recommendations || []).filter(Boolean);

  const parts = [
    image.manual_caption ? `Legenda manual: ${sanitize(image.manual_caption)}` : "",
    image.ai_description ? `Descrição: ${sanitize(image.ai_description)}` : "",
    positivePoints.length
      ? `Pontos positivos: ${positivePoints.map((point) => sanitize(point)).join("; ")}`
      : "",
    image.ai_technical_assessment
      ? `Avaliação técnica: ${sanitize(image.ai_technical_assessment)}`
      : "",
    image.ai_condition_classification
      ? `Classificação: ${sanitize(image.ai_condition_classification)}`
      : "",
    recommendations.length
      ? `Recomendação preventiva: ${recommendations.map((item) => sanitize(item)).join("; ")}`
      : "",
  ].filter(Boolean);

  if (!parts.length) {
    return "Registro fotográfico da atividade executada em campo.";
  }

  return parts.join(" ");
}

function buildDaySummary(
  day: PhotographicReportDay | null,
  images: PhotographicReportImage[],
  report: PhotographicReport,
) {
  if (day?.day_summary) {
    return sanitize(day.day_summary);
  }

  const photoCount = images.length;
  const area = sanitize(report.area_status);
  return `Data com ${photoCount} foto(s) vinculada(s) à atividade de ${sanitize(report.activity_type)}, registrada sob condição ${area}.`;
}

function groupImagesByDay(report: PhotographicReport): PhotographicReportGroup[] {
  const dayMap = new Map<string, PhotographicReportGroup>();
  const unassigned: PhotographicReportImage[] = [];

  report.days.forEach((day) => {
    dayMap.set(day.id, { day, images: [] });
  });

  report.images.forEach((image) => {
    if (image.report_day_id && dayMap.has(image.report_day_id)) {
      dayMap.get(image.report_day_id)!.images.push(image);
      return;
    }

    unassigned.push(image);
  });

  const groups = report.days
    .map((day) => dayMap.get(day.id))
    .filter((group): group is PhotographicReportGroup => Boolean(group));

  if (unassigned.length) {
    groups.push({ day: null, images: unassigned });
  }

  return groups.filter((group) => group.images.length > 0);
}

export async function drawPhotographicReportBlueprint(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  report: PhotographicReport,
  code: string,
  validationUrl: string,
  resolveEvidenceImage: ResolveEvidenceImage,
) {
  ctx.standardLayout = true;

  const totalPhotos = report.images.length;
  const totalDays = report.days.length || (totalPhotos > 0 ? 1 : 0);
  const groups = groupImagesByDay(report);
  const clientCnpj = extractCompanyCnpj(report.client_name);
  const clientName =
    resolveCompanyNameWithoutCnpj(report.client_name, clientCnpj) ||
    resolveSafeDisplayName(report.client_name);
  const contractorCnpj = extractCompanyCnpj(report.contractor_company);
  const contractorName =
    resolveCompanyNameWithoutCnpj(report.contractor_company, contractorCnpj) ||
    resolveSafeDisplayName(report.contractor_company);
  const projectName = resolveSafeDisplayName(report.project_name);

  drawMetadataGrid(ctx, {
    title: "Dados da obra e atividade",
    columns: 2,
    fields: [
      { label: "Cliente", value: clientName },
      { label: "CNPJ", value: clientCnpj || contractorCnpj || "-" },
      { label: "Obra", value: projectName },
      { label: "Unidade", value: report.unit_name || "-" },
      { label: "Local específico", value: report.location || "-" },
      { label: "Data inicial", value: formatDate(report.start_date) },
      { label: "Data final", value: formatDate(report.end_date) || "-" },
      { label: "Horário", value: formatClockRange(report.start_time, report.end_time) },
      { label: "Turno", value: report.shift },
      { label: "Condição da área", value: report.area_status },
      { label: "Tipo de atividade", value: report.activity_type },
      { label: "Tom editorial", value: buildActivityTone(report) },
      { label: "Responsável", value: resolveSafeDisplayName(report.responsible_name) },
      { label: "Empresa executora", value: contractorName },
      { label: "Status", value: report.status },
      { label: "Fotos / Datas", value: `${totalPhotos} foto(s) em ${totalDays} data(s)` },
    ],
  });

  drawSemanticTable(ctx, {
    title: "Resumo do registro",
    tone: "default",
    autoTable,
    head: [["Indicador", "Valor"]],
    body: [
      ["Fotos registradas", String(totalPhotos)],
      ["Datas de execução", String(totalDays)],
      ["Síntese", buildReportSummary(report, totalPhotos, totalDays || 1)],
    ],
    overrides: {
      styles: { fontSize: 8, cellPadding: 2.2 },
      columnStyles: { 0: { cellWidth: 46 } },
    },
  });

  if (hasAiAssistedContent(report)) {
    drawNarrativeSection(ctx, {
      title: "Transparência de conteúdo",
      content: PHOTOGRAPHIC_REPORT_AI_NOTICE,
    });
  }

  drawNarrativeSection(ctx, {
    title: "Objetivo do relatório",
    content: buildReportObjective(report, clientName, contractorName),
  });

  drawNarrativeSection(ctx, {
    title: "Descrição geral da atividade",
    content: buildGeneralConditions(report),
  });

  if (report.general_observations) {
    drawNarrativeSection(ctx, {
      title: "Observações gerais",
      content: report.general_observations,
    });
  }

  drawNarrativeSection(ctx, {
    title: "Avaliação consolidada",
    content: buildConsolidatedAssessment(report, totalPhotos),
  });

  drawNarrativeSection(ctx, {
    title: "Parecer técnico",
    content: buildTechnicalOpinion(report),
  });

  for (const [index, group] of groups.entries()) {
    const label = group.day?.activity_date
      ? `Registro fotográfico - ${formatDate(group.day.activity_date)}`
      : "Registro fotográfico - sem data vinculada";

    drawNarrativeSection(ctx, {
      title: label,
      content: buildDaySummary(group.day, group.images, report),
    });

    await drawEvidenceGallery(ctx, {
      title: `Fotos da data ${group.day?.activity_date ? formatDate(group.day.activity_date) : "sem data"}`,
      items: group.images.map((image, imageIndex) => ({
        source: image.download_url || image.image_url,
        title:
          sanitize(image.ai_title) ||
          sanitize(image.manual_caption) ||
          `Foto ${imageIndex + 1}`,
        description: buildPhotoDescription(image),
        meta: [
          `Ordem ${image.image_order}`,
          group.day?.activity_date ? formatDate(group.day.activity_date) : "Data não vinculada",
        ].join(" - "),
      })),
      resolveImageDataUrl: resolveEvidenceImage,
    });

    if (index + 1 < groups.length) {
      drawNarrativeSection(ctx, {
        title: "Separação de data",
        content:
          "O relatório organiza o conjunto fotográfico por data de execução para manter sequência cronológica do serviço.",
      });
    }
  }

  drawNarrativeSection(ctx, {
    title: "Conclusão final",
    content: buildFinalConclusion(report),
  });

  await drawGovernanceClosingBlock(ctx, {
    code,
    url: validationUrl,
    title: "Validação e autenticidade",
    subtitle:
      "Documento fotográfico validado por código e QR Code para conferência pública e rastreabilidade.",
  });
}
