import type { AutoTableFn, PdfContext } from "../core/types";
import type { CellHookData, HookData } from "jspdf-autotable";
import type { SemanticRulesConfig } from "../components/SemanticTable";
import { decorateCurrentPage, ensureSpace } from "../core/grid";
import { sanitize } from "../core/format";

export type RiskRow = {
  activity?: string;
  agent?: string;
  condition?: string;
  hazard?: string;
  source?: string;
  injuries?: string;
  probability?: string | number;
  severity?: string | number;
  score?: string | number;
  level?: string;
  control?: string;
  owner?: string;
  dueAndStatus?: string;
};

type RgbTuple = [number, number, number];

const RISK_INDUSTRIAL_BLUE: RgbTuple = [31, 78, 121];
const RISK_GRID_BORDER: RgbTuple = [203, 213, 225];
const RISK_INK_DARK: RgbTuple = [15, 23, 42];
const RISK_LEGACY_TEAL: RgbTuple = [0, 128, 128];
const RISK_PALE_YELLOW: RgbTuple = [255, 230, 153];
const RISK_HEADER_GRAY: RgbTuple = [217, 217, 217];
const RISK_ACCEPTABLE: RgbTuple = [21, 128, 61];
const RISK_ATTENTION: RgbTuple = [29, 91, 141];
const RISK_SUBSTANTIAL: RgbTuple = [217, 119, 6];
const RISK_CRITICAL: RgbTuple = [179, 38, 30];
const RISK_WHITE: RgbTuple = [255, 255, 255];
const RISK_SOFT_BLUE: RgbTuple = [244, 249, 255];
const RISK_SOFT_GREEN: RgbTuple = [238, 247, 238];
const RISK_SOFT_YELLOW: RgbTuple = [255, 248, 220];

function drawRiskTableHeaderBanner(
  ctx: PdfContext,
  standard: boolean,
  tableWidth: number,
) {
  const { doc, margin, theme } = ctx;
  if (standard) {
    ensureSpace(ctx, 26);
    doc.setFillColor(...RISK_INDUSTRIAL_BLUE);
    doc.setDrawColor(...RISK_INDUSTRIAL_BLUE);
    doc.setLineWidth(0.18);
    doc.rect(margin, ctx.y, ctx.contentWidth, 7.6, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...RISK_WHITE);
    doc.text("RECONHECIMENTO DE RISCOS", margin + 3.5, ctx.y + 5.2);
    return;
  }
  doc.setDrawColor(120, 120, 120);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(margin, ctx.y, tableWidth + 4, 9.5, 1.6, 1.6, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(theme.typography.headingSm);
  doc.setTextColor(0, 0, 0);
  doc.text(
    "APR - Reconhecimento, avaliação de riscos e medidas de prevenção",
    margin + 4,
    ctx.y + 6.2,
  );
}

function buildRiskTableHead(standard: boolean) {
  const dark: RgbTuple = standard ? RISK_INK_DARK : [0, 0, 0];
  const teal: RgbTuple = standard ? RISK_INDUSTRIAL_BLUE : RISK_LEGACY_TEAL;
  const groupAltFill: RgbTuple = standard
    ? RISK_INDUSTRIAL_BLUE
    : RISK_PALE_YELLOW;
  const groupAltText: RgbTuple = standard ? RISK_WHITE : dark;
  const subFill: RgbTuple = standard ? RISK_INDUSTRIAL_BLUE : RISK_HEADER_GRAY;
  const subText: RgbTuple = standard ? RISK_WHITE : dark;
  const subStyle = {
    fillColor: subFill,
    textColor: subText,
    halign: "center" as const,
    fontStyle: "bold" as const,
  };

  return [
    [
      {
        content: "Atividades /\nProcessos",
        rowSpan: 2,
        styles: {
          fillColor: groupAltFill,
          textColor: groupAltText,
          halign: "center",
          valign: "middle",
          fontStyle: "bold",
        },
      },
      {
        content: "Reconhecimento de Riscos",
        colSpan: 4,
        styles: {
          fillColor: teal,
          textColor: RISK_WHITE,
          halign: "center",
          fontStyle: "bold",
        },
      },
      {
        content: "Avaliação de Riscos",
        colSpan: 3,
        styles: {
          fillColor: groupAltFill,
          textColor: groupAltText,
          halign: "center",
          fontStyle: "bold",
        },
      },
      {
        content: "Medidas de Prevenção",
        rowSpan: 2,
        styles: {
          fillColor: teal,
          textColor: RISK_WHITE,
          halign: "center",
          valign: "middle",
          fontStyle: "bold",
        },
      },
    ],
    [
      { content: "Agente\nAmbiental", styles: subStyle },
      { content: "Condição perigosa", styles: subStyle },
      { content: "Fontes ou\ncircunstâncias", styles: subStyle },
      { content: "Possíveis lesões ou\nagravos à saúde", styles: subStyle },
      { content: "Probabilidade", styles: subStyle },
      { content: "Severidade", styles: subStyle },
      { content: "Categoria\nde Risco", styles: subStyle },
    ],
  ];
}

function applyRiskLevelBadgeStyle(hookData: CellHookData, dark: RgbTuple) {
  const value = String(hookData.cell.raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (value.includes("aceit")) {
    hookData.cell.styles.fillColor = RISK_ACCEPTABLE;
    hookData.cell.styles.textColor = RISK_WHITE;
  } else if (value.includes("aten")) {
    hookData.cell.styles.fillColor = RISK_ATTENTION;
    hookData.cell.styles.textColor = RISK_WHITE;
  } else if (value.includes("subst") || value.includes("alto")) {
    hookData.cell.styles.fillColor = RISK_SUBSTANTIAL;
    hookData.cell.styles.textColor = dark;
  } else if (value.includes("crit")) {
    hookData.cell.styles.fillColor = RISK_CRITICAL;
    hookData.cell.styles.textColor = RISK_WHITE;
  }
}

function applyLegacyRiskCellHighlights(hookData: CellHookData) {
  const col = hookData.column.index;
  if (col === 0) {
    hookData.cell.styles.fillColor = [249, 247, 240];
    return;
  }
  if (col === 8) {
    hookData.cell.styles.fillColor = RISK_SOFT_GREEN;
    return;
  }
  if (col === 5 || col === 6) {
    hookData.cell.styles.fontStyle = "bold";
    hookData.cell.styles.fillColor = RISK_SOFT_YELLOW;
    const num = Number(String(hookData.cell.raw || "").replace(",", "."));
    if (Number.isFinite(num)) {
      hookData.cell.styles.textColor =
        num <= 1 ? RISK_ACCEPTABLE : num === 2 ? RISK_ATTENTION : RISK_CRITICAL;
    }
    return;
  }
  if (col === 1) {
    const value = String(hookData.cell.raw || "").toLowerCase();
    if (value.includes("fís")) hookData.cell.styles.textColor = [0, 166, 81];
    else if (value.includes("quím"))
      hookData.cell.styles.textColor = [220, 20, 60];
    else if (value.includes("biológ"))
      hookData.cell.styles.textColor = [102, 51, 0];
    else if (value.includes("acidente"))
      hookData.cell.styles.textColor = RISK_ATTENTION;
  }
}

function buildRiskBodyRow(r: RiskRow): string[] {
  return [
    sanitize(r.activity),
    sanitize(r.agent || r.hazard),
    sanitize(r.condition),
    sanitize(r.source),
    sanitize(r.injuries),
    sanitize(r.probability),
    sanitize(r.severity),
    sanitize(r.level),
    sanitize(
      [
        r.control,
        r.owner ? `Responsável: ${r.owner}` : "",
        r.dueAndStatus ? `Prazo/Status: ${r.dueAndStatus}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  ];
}

export function drawRiskTable(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  rows: RiskRow[],
  options?: { semanticRules?: boolean | SemanticRulesConfig },
) {
  if (!rows.length) return;
  void options;
  const { doc, margin } = ctx;
  const standard = Boolean(ctx.standardLayout);
  const tableWidth = standard ? ctx.contentWidth : ctx.contentWidth - 4;
  const weight = standard
    ? [14, 11, 13, 13, 13, 8.5, 7.5, 9, 21]
    : [15, 12, 14, 14, 14, 5, 5, 8, 23];
  const weightSum = weight.reduce((sum, value) => sum + value, 0);
  const toCellWidth = (index: number) =>
    Number(((tableWidth * weight[index]!) / weightSum).toFixed(2));
  const dark: RgbTuple = standard ? RISK_INK_DARK : [0, 0, 0];

  drawRiskTableHeaderBanner(ctx, standard, tableWidth);

  autoTable(doc, {
    startY: ctx.y + (standard ? 7.6 : 10.8),
    margin: {
      left: margin,
      right: margin,
      top: ctx.pageTop ?? margin,
      bottom: standard ? 20 : undefined,
    },
    ...(standard ? { showHead: "everyPage" } : {}),
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 7,
      cellPadding: 1.6,
      lineColor: standard ? RISK_GRID_BORDER : [0, 0, 0],
      lineWidth: standard ? 0.18 : 0.12,
      textColor: standard ? RISK_INK_DARK : [26, 26, 26],
      valign: "top",
      overflow: "linebreak",
    },
    head: buildRiskTableHead(standard),
    body: rows.map(buildRiskBodyRow),
    columnStyles: {
      0: { cellWidth: toCellWidth(0), halign: "left", fontStyle: "bold" },
      1: { cellWidth: toCellWidth(1) },
      2: { cellWidth: toCellWidth(2) },
      3: { cellWidth: toCellWidth(3) },
      4: { cellWidth: toCellWidth(4) },
      5: { cellWidth: toCellWidth(5), halign: "center", fontStyle: "bold" },
      6: { cellWidth: toCellWidth(6), halign: "center", fontStyle: "bold" },
      7: { cellWidth: toCellWidth(7), halign: "center", fontStyle: "bold" },
      8: { cellWidth: toCellWidth(8) },
    },
    alternateRowStyles: {
      fillColor: standard ? RISK_WHITE : RISK_SOFT_BLUE,
    },
    willDrawPage: standard
      ? (data: { pageNumber?: number }) => {
          if ((data.pageNumber || 1) <= 1) return;
          decorateCurrentPage(ctx);
        }
      : undefined,
    didParseCell: (hookData: CellHookData) => {
      if (hookData.section !== "body") return;
      if (!standard) applyLegacyRiskCellHighlights(hookData);
      if (hookData.column.index === 7) applyRiskLevelBadgeStyle(hookData, dark);
    },
    didDrawPage: (hookData: HookData) => {
      ctx.y = hookData.cursor?.y ? hookData.cursor.y + 4 : ctx.y + 4;
    },
  });
}
