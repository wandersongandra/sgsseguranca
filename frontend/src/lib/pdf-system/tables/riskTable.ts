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
const RISK_ACCEPTABLE: RgbTuple = [21, 128, 61];
const RISK_ATTENTION: RgbTuple = [29, 91, 141];
const RISK_SUBSTANTIAL: RgbTuple = [217, 119, 6];
const RISK_CRITICAL: RgbTuple = [179, 38, 30];
const RISK_WHITE: RgbTuple = [255, 255, 255];

function drawRiskTableHeaderBanner(ctx: PdfContext) {
  const { doc, margin } = ctx;
  ensureSpace(ctx, 26);
  doc.setFillColor(...RISK_INDUSTRIAL_BLUE);
  doc.setDrawColor(...RISK_INDUSTRIAL_BLUE);
  doc.setLineWidth(0.18);
  doc.rect(margin, ctx.y, ctx.contentWidth, 7.6, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...RISK_WHITE);
  doc.text("RECONHECIMENTO DE RISCOS", margin + 3.5, ctx.y + 5.2);
}

function buildRiskTableHead() {
  const subStyle = {
    fillColor: RISK_INDUSTRIAL_BLUE,
    textColor: RISK_WHITE,
    halign: "center" as const,
    fontStyle: "bold" as const,
  };

  return [
    [
      {
        content: "Atividades /\nProcessos",
        rowSpan: 2,
        styles: {
          fillColor: RISK_INDUSTRIAL_BLUE,
          textColor: RISK_WHITE,
          halign: "center",
          valign: "middle",
          fontStyle: "bold",
        },
      },
      {
        content: "Reconhecimento de Riscos",
        colSpan: 4,
        styles: {
          fillColor: RISK_INDUSTRIAL_BLUE,
          textColor: RISK_WHITE,
          halign: "center",
          fontStyle: "bold",
        },
      },
      {
        content: "Avaliação de Riscos",
        colSpan: 3,
        styles: {
          fillColor: RISK_INDUSTRIAL_BLUE,
          textColor: RISK_WHITE,
          halign: "center",
          fontStyle: "bold",
        },
      },
      {
        content: "Medidas de Prevenção",
        rowSpan: 2,
        styles: {
          fillColor: RISK_INDUSTRIAL_BLUE,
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

function applyRiskLevelBadgeStyle(hookData: CellHookData) {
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
    hookData.cell.styles.textColor = RISK_INK_DARK;
  } else if (value.includes("crit")) {
    hookData.cell.styles.fillColor = RISK_CRITICAL;
    hookData.cell.styles.textColor = RISK_WHITE;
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
  const tableWidth = ctx.contentWidth;
  const weight = [14, 11, 13, 13, 13, 8.5, 7.5, 9, 21];
  const weightSum = weight.reduce((sum, value) => sum + value, 0);
  const toCellWidth = (index: number) =>
    Number(((tableWidth * weight[index]!) / weightSum).toFixed(2));

  drawRiskTableHeaderBanner(ctx);

  autoTable(doc, {
    startY: ctx.y + 7.6,
    tableWidth,
    rowPageBreak: "avoid",
    margin: {
      left: margin,
      right: margin,
      top: ctx.pageTop ?? margin,
      bottom: 20,
    },
    showHead: "everyPage",
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 7,
      cellPadding: 1.6,
      lineColor: RISK_GRID_BORDER,
      lineWidth: 0.18,
      textColor: RISK_INK_DARK,
      valign: "top",
      overflow: "linebreak",
    },
    head: buildRiskTableHead(),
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
      fillColor: RISK_WHITE,
    },
    willDrawPage: (data: { pageNumber?: number }) => {
      if ((data.pageNumber || 1) <= 1) return;
      decorateCurrentPage(ctx);
    },
    didParseCell: (hookData: CellHookData) => {
      if (hookData.section !== "body") return;
      if (hookData.column.index === 7) applyRiskLevelBadgeStyle(hookData);
    },
    didDrawPage: (hookData: HookData) => {
      ctx.y = hookData.cursor?.y ? hookData.cursor.y + 4 : ctx.y + 4;
    },
  });
}
