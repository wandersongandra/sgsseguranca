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

export function drawRiskTable(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  rows: RiskRow[],
  options?: { semanticRules?: boolean | SemanticRulesConfig },
) {
  if (!rows.length) return;
  void options;
  const { doc, margin, theme } = ctx;
  const standard = Boolean(ctx.standardLayout);
  const tableWidth = standard ? ctx.contentWidth : ctx.contentWidth - 4;
  const weight = standard
    ? [14, 11, 13, 13, 13, 7.5, 7.5, 9, 22]
    : [15, 12, 14, 14, 14, 5, 5, 8, 23];
  const weightSum = weight.reduce((sum, value) => sum + value, 0);
  const toCellWidth = (index: number) =>
    Number(((tableWidth * weight[index]!) / weightSum).toFixed(2));
  const industrialBlue: [number, number, number] = [31, 78, 121];
  const gridBorder: [number, number, number] = [203, 213, 225];
  const inkDark: [number, number, number] = [15, 23, 42];
  const teal: [number, number, number] = standard ? industrialBlue : [0, 128, 128];
  const paleYellow: [number, number, number] = [255, 230, 153];
  const headerGray: [number, number, number] = [217, 217, 217];
  const acceptable: [number, number, number] = [21, 128, 61];
  const attention: [number, number, number] = [29, 91, 141];
  const substantial: [number, number, number] = [217, 119, 6];
  const critical: [number, number, number] = [179, 38, 30];
  const white: [number, number, number] = [255, 255, 255];
  const dark: [number, number, number] = standard ? inkDark : [0, 0, 0];
  const softBlue: [number, number, number] = [244, 249, 255];
  const softGreen: [number, number, number] = [238, 247, 238];
  const softYellow: [number, number, number] = [255, 248, 220];

  if (standard) {
    ensureSpace(ctx, 26);
    doc.setFillColor(...industrialBlue);
    doc.setDrawColor(...industrialBlue);
    doc.setLineWidth(0.18);
    doc.rect(margin, ctx.y, ctx.contentWidth, 7.6, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...white);
    doc.text("RECONHECIMENTO DE RISCOS", margin + 3.5, ctx.y + 5.2);
  } else {
    doc.setDrawColor(120, 120, 120);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(margin, ctx.y, tableWidth + 4, 9.5, 1.6, 1.6, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(theme.typography.headingSm);
    doc.setTextColor(...dark);
    doc.text(
      "APR - Reconhecimento, avaliação de riscos e medidas de prevenção",
      margin + 4,
      ctx.y + 6.2,
    );
  }

  const groupAltFill: [number, number, number] = standard
    ? industrialBlue
    : paleYellow;
  const groupAltText: [number, number, number] = standard ? white : dark;
  const subHeaderFill: [number, number, number] = standard
    ? industrialBlue
    : headerGray;
  const subHeaderText: [number, number, number] = standard ? white : dark;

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
      lineColor: standard ? gridBorder : [0, 0, 0],
      lineWidth: standard ? 0.18 : 0.12,
      textColor: standard ? inkDark : [26, 26, 26],
      valign: "top",
      overflow: "linebreak",
    },
    head: [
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
            textColor: white,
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
            textColor: white,
            halign: "center",
            valign: "middle",
            fontStyle: "bold",
          },
        },
      ],
      [
        { content: "Agente\nAmbiental", styles: { fillColor: subHeaderFill, textColor: subHeaderText, halign: "center", fontStyle: "bold" } },
        { content: "Condição perigosa", styles: { fillColor: subHeaderFill, textColor: subHeaderText, halign: "center", fontStyle: "bold" } },
        { content: "Fontes ou\ncircunstâncias", styles: { fillColor: subHeaderFill, textColor: subHeaderText, halign: "center", fontStyle: "bold" } },
        { content: "Possíveis lesões ou\nagravos à saúde", styles: { fillColor: subHeaderFill, textColor: subHeaderText, halign: "center", fontStyle: "bold" } },
        { content: "Probabilidade", styles: { fillColor: subHeaderFill, textColor: subHeaderText, halign: "center", fontStyle: "bold" } },
        { content: "Severidade", styles: { fillColor: subHeaderFill, textColor: subHeaderText, halign: "center", fontStyle: "bold" } },
        { content: "Categoria\nde Risco", styles: { fillColor: subHeaderFill, textColor: subHeaderText, halign: "center", fontStyle: "bold" } },
      ],
    ],
    body: rows.map((r) => [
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
    ]),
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
      fillColor: standard ? white : softBlue,
    },
    willDrawPage: standard
      ? (data: { pageNumber?: number }) => {
          if ((data.pageNumber || 1) <= 1) return;
          decorateCurrentPage(ctx);
        }
      : undefined,
    didParseCell: (hookData: CellHookData) => {
      if (hookData.section !== "body") return;
      if (!standard) {
        if (hookData.column.index === 0) {
          hookData.cell.styles.fillColor = [249, 247, 240];
        }
        if (hookData.column.index === 8) {
          hookData.cell.styles.fillColor = softGreen;
        }
        if (hookData.column.index === 5 || hookData.column.index === 6) {
          hookData.cell.styles.fontStyle = "bold";
          hookData.cell.styles.fillColor = softYellow;
        }
      }
      if (hookData.column.index === 7) {
        const value = String(hookData.cell.raw || "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase();
        if (value.includes("aceit")) {
          hookData.cell.styles.fillColor = acceptable;
          hookData.cell.styles.textColor = white;
        } else if (value.includes("aten")) {
          hookData.cell.styles.fillColor = attention;
          hookData.cell.styles.textColor = white;
        } else if (value.includes("subst") || value.includes("alto")) {
          hookData.cell.styles.fillColor = substantial;
          hookData.cell.styles.textColor = dark;
        } else if (value.includes("crit")) {
          hookData.cell.styles.fillColor = critical;
          hookData.cell.styles.textColor = white;
        }
      }
      if (!standard && (hookData.column.index === 5 || hookData.column.index === 6)) {
        const value = Number(String(hookData.cell.raw || "").replace(",", "."));
        if (Number.isFinite(value)) {
          if (value <= 1) hookData.cell.styles.textColor = acceptable;
          if (value === 2) hookData.cell.styles.textColor = attention;
          if (value >= 3) hookData.cell.styles.textColor = critical;
        }
      }
      if (!standard && hookData.column.index === 1) {
        const value = String(hookData.cell.raw || "").toLowerCase();
        if (value.includes("fís")) hookData.cell.styles.textColor = [0, 166, 81];
        if (value.includes("quím")) hookData.cell.styles.textColor = [220, 20, 60];
        if (value.includes("biológ")) hookData.cell.styles.textColor = [102, 51, 0];
        if (value.includes("acidente")) hookData.cell.styles.textColor = attention;
      }
    },
    didDrawPage: (hookData: HookData) => {
      ctx.y = hookData.cursor?.y ? hookData.cursor.y + 4 : ctx.y + 4;
    },
  });
}
