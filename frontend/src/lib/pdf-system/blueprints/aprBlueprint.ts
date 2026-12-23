import type { Apr } from "@/services/aprsService";
import type { Signature } from "@/services/signaturesService";
import type { CellHookData, HookData } from "jspdf-autotable";
import type { AutoTableFn, PdfContext } from "../core/types";
import { formatDate, sanitize } from "../core/format";
import { decorateCurrentPage, ensureSpace, moveY } from "../core/grid";
import { drawEvidenceGallery, drawGovernanceClosingBlock } from "../components";
import { drawRiskTable } from "../tables";
import {
  extractCompanyCnpjForPdf,
  formatBrDateForPdf,
  formatBrDateTimeForPdf,
  formatCnpjForPdf,
  resolveCompanyNameForPdf,
  resolveSafeDisplayNameForPdf,
  sortSignaturesDeterministically,
} from "../aprFormatHelpers";
import {
  resolveSignatureSignerName,
  resolveSignatureSignerRole,
  resolveSignatureTypeLabel,
} from "../signaturePresentation";

type AprPdfEvidence = {
  id: string;
  apr_risk_item_id: string;
  original_name?: string;
  uploaded_at: string;
  captured_at?: string;
  url?: string;
  watermarked_url?: string;
  risk_item_ordem?: number;
};

type AprRiskRowSource = {
  atividade?: string;
  atividade_processo?: string;
  agente_ambiental?: string;
  condicao_perigosa?: string;
  fonte_circunstancia?: string;
  fontes_circunstancias?: string;
  lesao?: string;
  possiveis_lesoes?: string;
  medidas_prevencao?: string;
  responsavel?: string;
  prazo?: string;
  status_acao?: string;
  probabilidade?: string | number;
  severidade?: string | number;
  score_risco?: string | number;
  categoria_risco?: string;
  prioridade?: string;
};

type AprStructuredRiskRow = {
  atividade?: string | null;
  etapa?: string | null;
  agente_ambiental?: string | null;
  condicao_perigosa?: string | null;
  fonte_circunstancia?: string | null;
  lesao?: string | null;
  probabilidade?: string | number;
  severidade?: string | number;
  score_risco?: string | number;
  categoria_risco?: string | null;
  prioridade?: string | null;
  medidas_prevencao?: string | null;
  epc?: string | null;
  epi?: string | null;
  permissao_trabalho?: string | null;
  normas_relacionadas?: string | null;
  hierarquia_controle?: string | null;
  responsavel?: string | null;
  prazo?: string | null;
  status_acao?: string | null;
};

type AprParticipantLike = {
  id?: string;
  nome?: string;
  funcao?: string | null;
  profile?: { nome?: string | null } | null;
};

const INDUSTRIAL_BLUE: [number, number, number] = [31, 78, 121];
const GRID_BORDER: [number, number, number] = [203, 213, 225];
const INK_DARK: [number, number, number] = [15, 23, 42];
const APR_HEADER_GRAY: [number, number, number] = [238, 242, 247];
const APR_ACCEPTABLE: [number, number, number] = [21, 128, 61];
const APR_ATTENTION: [number, number, number] = [29, 91, 141];
const APR_SUBSTANTIAL: [number, number, number] = [217, 119, 6];
const APR_CRITICAL: [number, number, number] = [179, 38, 30];
const APR_DARK: [number, number, number] = INK_DARK;
const APR_WHITE: [number, number, number] = [255, 255, 255];

function autoTableWillDrawPage(ctx: PdfContext) {
  return (data: { pageNumber?: number }) => {
    if ((data.pageNumber || 1) <= 1) return;
    decorateCurrentPage(ctx);
  };
}

function autoTableBaseStyles() {
  return {
    font: "helvetica",
    fontSize: 7.4,
    cellPadding: 1.5,
    lineColor: GRID_BORDER,
    lineWidth: 0.18,
    textColor: INK_DARK,
    overflow: "linebreak",
    valign: "top",
  };
}

function autoTableHeadStyles() {
  return {
    fillColor: INDUSTRIAL_BLUE,
    textColor: APR_WHITE,
    lineColor: GRID_BORDER,
    lineWidth: 0.18,
    fontStyle: "bold",
    fontSize: 7.4,
  };
}

function normalizeRiskLabel(value: unknown): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function formatResidualRiskLabel(value?: string | null): string {
  const key = normalizeRiskLabel(value);
  const labels: Record<string, string> = {
    low: "Baixo",
    baixo: "Baixo",
    medium: "Médio",
    medio: "Médio",
    high: "Alto",
    alto: "Alto",
    critical: "Crítico",
    critico: "Crítico",
    aceitavel: "Aceitável",
    atencao: "Atenção",
    substancial: "Substancial",
  };
  return labels[key] ?? sanitize(value);
}

function optionalText(value?: string | null) {
  return value || undefined;
}

function buildAprExtraOperationalPairs(apr: Apr): [string, string][] {
  const candidates: Array<[string, string | null | undefined]> = [
    ["Tipo de atividade:", apr.tipo_atividade],
    ["Frente de trabalho:", apr.frente_trabalho],
    ["Área de risco:", apr.area_risco],
    ["Turno:", apr.turno],
    ["Local detalhado:", apr.local_execucao_detalhado],
  ];
  return candidates
    .filter(([, value]) => Boolean(value))
    .map(([label, value]) => [label, sanitize(value)] as [string, string]);
}

function buildAprOperationalRows(apr: Apr): string[][] {
  const responsible = resolveSafeDisplayNameForPdf(
    apr.aprovado_por?.nome,
    resolveSafeDisplayNameForPdf(apr.elaborador?.nome, "-"),
  );
  const companyCnpjRaw = extractCompanyCnpjForPdf(
    apr.company?.razao_social,
    apr.company?.cnpj,
  );
  const companyName = resolveCompanyNameForPdf(
    apr.company?.razao_social,
    companyCnpjRaw,
    "-",
  );
  const companyCnpj = formatCnpjForPdf(companyCnpjRaw);
  const siteName = resolveSafeDisplayNameForPdf(apr.site?.nome, "-");
  const techReg = apr.responsavel_tecnico_registro
    ? `(${apr.responsavel_tecnico_registro})`
    : "";
  const responsavelTecnico =
    [resolveSafeDisplayNameForPdf(apr.responsavel_tecnico_nome, ""), techReg]
      .filter(Boolean)
      .join(" ") || responsible;

  const rows: string[][] = [
    [
      "Descrição da atividade:",
      sanitize(apr.titulo || apr.descricao || "-"),
      "Empresa:",
      sanitize(companyName),
    ],
    [
      "Data de elaboração:",
      formatBrDateForPdf(apr.created_at || apr.data_inicio),
      "CNPJ:",
      sanitize(companyCnpj),
    ],
    [
      "Data revisão/ versão:",
      `${formatBrDateForPdf(apr.updated_at || apr.data_inicio)} / v${apr.versao ?? 1}`,
      "Responsável:",
      sanitize(responsavelTecnico),
    ],
    [
      "Site / obra:",
      sanitize(siteName),
      "Validade:",
      `${formatBrDateForPdf(apr.data_inicio)} a ${formatBrDateForPdf(apr.data_fim)}`,
    ],
    [
      "Status:",
      sanitize(apr.status),
      "Número APR:",
      sanitize(apr.numero || "-"),
    ],
  ];

  const extraPairs = buildAprExtraOperationalPairs(apr);
  for (let i = 0; i < extraPairs.length; i += 2) {
    const left = extraPairs[i]!;
    const right = extraPairs[i + 1] ?? ["", ""];
    rows.push([left[0], left[1], right[0], right[1]]);
  }
  return rows;
}

function drawAprOperationalHeader(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  apr: Apr,
) {
  const { doc, margin, contentWidth } = ctx;

  ensureSpace(ctx, 24);

  const rows = buildAprOperationalRows(apr);
  const labelCol1 = 38;
  const valCol1 = 104;
  const labelCol2 = 34;
  const valCol2 = contentWidth - labelCol1 - valCol1 - labelCol2;

  autoTable(doc, {
    startY: ctx.y,
    rowPageBreak: "avoid",
    margin: {
      left: margin,
      right: margin,
      top: ctx.pageTop ?? margin,
      bottom: 20,
    },
    theme: "grid",
    styles: {
      ...autoTableBaseStyles(),
      fontSize: 7.6,
      valign: "middle",
    },
    body: rows,
    columnStyles: {
      0: {
        cellWidth: labelCol1,
        fillColor: INDUSTRIAL_BLUE,
        textColor: APR_WHITE,
        fontStyle: "bold",
      },
      1: { cellWidth: valCol1 },
      2: {
        cellWidth: labelCol2,
        fillColor: INDUSTRIAL_BLUE,
        textColor: APR_WHITE,
        fontStyle: "bold",
      },
      3: { cellWidth: valCol2 },
    },
    willDrawPage: autoTableWillDrawPage(ctx),
    didDrawPage: (hookData: HookData) => {
      ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
    },
  });
}

function drawAprSummaryRow(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  apr: Apr,
  riskRowCount: number,
  signatureCount: number,
  evidenceCount: number,
) {
  const { doc, margin, contentWidth } = ctx;
  const rawItems = Array.isArray(apr.risk_items) ? apr.risk_items : [];
  const summary = apr.classificacao_resumo || {
    total: riskRowCount,
    aceitavel: rawItems.filter((item) =>
      normalizeRiskLabel(item.categoria_risco).includes("aceit"),
    ).length,
    atencao: rawItems.filter((item) =>
      normalizeRiskLabel(item.categoria_risco).includes("atencao"),
    ).length,
    substancial: rawItems.filter((item) =>
      normalizeRiskLabel(item.categoria_risco).includes("subst"),
    ).length,
    critico: rawItems.filter((item) =>
      normalizeRiskLabel(item.categoria_risco).includes("crit"),
    ).length,
  };

  ensureSpace(ctx, 14);
  const colW = Number((contentWidth / 7).toFixed(2));
  autoTable(doc, {
    startY: ctx.y,
    rowPageBreak: "avoid",
    margin: {
      left: margin,
      right: margin,
      top: ctx.pageTop ?? margin,
      bottom: 20,
    },
    theme: "grid",
    styles: {
      ...autoTableBaseStyles(),
      fontSize: 7.2,
      cellPadding: 1.3,
      halign: "center",
      valign: "middle",
    },
    body: [
      [
        `ITENS AVALIADOS\n${summary.total}`,
        `ACEITÁVEL\n${summary.aceitavel}`,
        `DE ATENÇÃO\n${summary.atencao}`,
        `SUBSTANCIAL\n${summary.substancial}`,
        `CRÍTICO\n${summary.critico}`,
        `ASSINATURAS\n${signatureCount}`,
        `EVIDÊNCIAS\n${evidenceCount}`,
      ],
    ],
    columnStyles: {
      0: { cellWidth: colW, fontStyle: "bold" },
      1: { cellWidth: colW, fontStyle: "bold", textColor: APR_ACCEPTABLE },
      2: { cellWidth: colW, fontStyle: "bold", textColor: INDUSTRIAL_BLUE },
      3: { cellWidth: colW, fontStyle: "bold", textColor: [180, 83, 9] },
      4: { cellWidth: colW, fontStyle: "bold", textColor: APR_CRITICAL },
      5: { cellWidth: colW, fontStyle: "bold" },
      6: { cellWidth: contentWidth - colW * 6, fontStyle: "bold" },
    },
    willDrawPage: autoTableWillDrawPage(ctx),
    didDrawPage: (hookData: HookData) => {
      ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
    },
  });
}

function drawSectionBanner(ctx: PdfContext, label: string) {
  const { doc, margin, contentWidth } = ctx;
  ensureSpace(ctx, 16);
  doc.setFillColor(...INDUSTRIAL_BLUE);
  doc.setDrawColor(...INDUSTRIAL_BLUE);
  doc.setLineWidth(0.18);
  doc.rect(margin, ctx.y, contentWidth, 7.6, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...APR_WHITE);
  doc.text(label.toUpperCase(), margin + 3.5, ctx.y + 5.2);
  moveY(ctx, 7.6);
}

function drawAprComplementaryInfo(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  apr: Apr,
  signatures: Signature[],
) {
  const { doc, margin, contentWidth } = ctx;
  const participants = Array.isArray(apr.participants) ? apr.participants : [];
  const elaboradorName = resolveSafeDisplayNameForPdf(apr.elaborador?.nome, "-");
  const approverName = resolveSafeDisplayNameForPdf(apr.aprovado_por?.nome, "-");

  // ── Identificação e contexto ──────────────────────────────────────────────
  const notes = [
    apr.control_description
      ? `Controles globais: ${apr.control_description}`
      : "",
    apr.residual_risk
      ? `Risco residual: ${formatResidualRiskLabel(apr.residual_risk)}`
      : "",
    apr.evidence_document
      ? `Evidência documental: ${apr.evidence_document}`
      : "",
    apr.evidence_photo ? `Evidência fotográfica: ${apr.evidence_photo}` : "",
  ]
    .filter(Boolean)
    .join(" | ");

  drawSectionBanner(ctx, "Identificação e contexto");
  const contextBody: Array<Array<string | { content: string; colSpan?: number }>> = [
    [
      `ELABORADOR\n${sanitize(elaboradorName)}`,
      `APROVADO POR\n${sanitize(approverName)}`,
      `PARTICIPANTES\n${participants.length}`,
      `PERÍODO\n${formatBrDateForPdf(apr.data_inicio)} a ${formatBrDateForPdf(apr.data_fim)}`,
    ],
  ];
  if (apr.descricao) {
    contextBody.push([
      {
        content: `DESCRIÇÃO OPERACIONAL\n${sanitize(apr.descricao)}`,
        colSpan: 4,
      },
    ]);
  }
  if (notes) {
    contextBody.push([
      {
        content: `CAMPOS COMPLEMENTARES DA APR\n${sanitize(notes)}`,
        colSpan: 4,
      },
    ]);
  }
  const quarterW = Number((contentWidth / 4).toFixed(2));
  autoTable(doc, {
    startY: ctx.y,
    rowPageBreak: "avoid",
    margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
    theme: "grid",
    styles: autoTableBaseStyles(),
    body: contextBody,
    columnStyles: {
      0: { cellWidth: quarterW },
      1: { cellWidth: quarterW },
      2: { cellWidth: quarterW },
      3: { cellWidth: contentWidth - quarterW * 3 },
    },
    willDrawPage: autoTableWillDrawPage(ctx),
    didDrawPage: (hookData: HookData) => {
      ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
    },
  });

  // ── Participantes (tabela única, sem duplicação com "Equipe participante") ─
  const orderedSignatures = sortSignaturesDeterministically(signatures);
  const signatureByUserId = new Map<string, Signature>();
  for (const sig of orderedSignatures) {
    if (sig.user_id && !signatureByUserId.has(sig.user_id)) {
      signatureByUserId.set(sig.user_id, sig);
    }
  }
  if (participants.length > 0) {
    drawSectionBanner(ctx, `Participantes (${participants.length})`);
    autoTable(doc, {
      startY: ctx.y,
      rowPageBreak: "avoid",
      margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
      showHead: "everyPage",
      theme: "grid",
      styles: autoTableBaseStyles(),
      head: [
        [
          "#",
          "Nome",
          "Cargo / função",
          "Perfil",
          "Status",
          "Tipo",
          "Registrada em",
        ],
      ],
      body: participants.map((p: AprParticipantLike, i: number) => {
        const sig = p.id ? signatureByUserId.get(p.id) : undefined;
        return [
          String(i + 1),
          sanitize(resolveSafeDisplayNameForPdf(p.nome, "-")),
          sanitize(p.funcao || p.profile?.nome || "-"),
          sanitize(p.profile?.nome || "-"),
          sig ? "Assinado" : "Pendente",
          sig ? resolveSignatureTypeLabel(sig.type) : "-",
          sig ? formatBrDateTimeForPdf(sig.signed_at || sig.created_at) : "-",
        ];
      }),
      headStyles: autoTableHeadStyles(),
      columnStyles: {
        0: { cellWidth: 10, halign: "center" },
        1: { cellWidth: 62 },
        2: { cellWidth: 42 },
        3: { cellWidth: 30 },
        4: { cellWidth: 24, halign: "center" },
        5: { cellWidth: 52 },
        6: { cellWidth: contentWidth - 220 },
      },
      didParseCell: (hookData: CellHookData) => {
        if (hookData.section !== "body" || hookData.column.index !== 4) return;
        const val = String(hookData.cell.raw ?? "").toLowerCase();
        if (val === "assinado") {
          hookData.cell.styles.textColor = APR_ACCEPTABLE;
          hookData.cell.styles.fontStyle = "bold";
        } else if (val === "pendente") {
          hookData.cell.styles.textColor = [180, 83, 9];
          hookData.cell.styles.fontStyle = "bold";
        }
      },
      willDrawPage: autoTableWillDrawPage(ctx),
      didDrawPage: (hookData: HookData) => {
        ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
      },
    });
  }

  // ── Atividades previstas ──────────────────────────────────────────────────
  const activities = Array.isArray(apr.activities) ? apr.activities : [];
  if (activities.length > 0) {
    drawSectionBanner(ctx, `Atividades previstas (${activities.length})`);
    autoTable(doc, {
      startY: ctx.y,
      rowPageBreak: "avoid",
      margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
      showHead: "everyPage",
      theme: "grid",
      styles: autoTableBaseStyles(),
      head: [["#", "Atividade", "Descrição"]],
      body: activities.map(
        (a: { nome?: string; descricao?: string }, i: number) => [
          String(i + 1),
          sanitize(a.nome || "-"),
          sanitize(a.descricao || "-"),
        ],
      ),
      headStyles: autoTableHeadStyles(),
      columnStyles: {
        0: { cellWidth: 12, halign: "center" },
        1: { cellWidth: 70 },
        2: { cellWidth: contentWidth - 82 },
      },
      willDrawPage: autoTableWillDrawPage(ctx),
      didDrawPage: (hookData: HookData) => {
        ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
      },
    });
  }

  // ── EPIs ──────────────────────────────────────────────────────────────────
  const epis = Array.isArray(apr.epis) ? apr.epis : [];
  if (epis.length > 0) {
    drawSectionBanner(
      ctx,
      `Equipamentos de Proteção Individual — EPIs (${epis.length})`,
    );
    autoTable(doc, {
      startY: ctx.y,
      rowPageBreak: "avoid",
      margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
      showHead: "everyPage",
      theme: "grid",
      styles: autoTableBaseStyles(),
      head: [["#", "EPI", "CA", "Validade CA", "Descrição"]],
      body: epis.map((e, i) => [
        String(i + 1),
        sanitize(e.nome || "-"),
        sanitize(e.ca || "-"),
        sanitize(e.validade_ca ? formatBrDateForPdf(e.validade_ca) : "-"),
        sanitize(e.descricao || "-"),
      ]),
      headStyles: autoTableHeadStyles(),
      columnStyles: {
        0: { cellWidth: 12, halign: "center" },
        1: { cellWidth: 55 },
        2: { cellWidth: 20 },
        3: { cellWidth: 26 },
        4: { cellWidth: contentWidth - 113 },
      },
      willDrawPage: autoTableWillDrawPage(ctx),
      didDrawPage: (hookData: HookData) => {
        ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
      },
    });
  }

  // ── Ferramentas ───────────────────────────────────────────────────────────
  const tools = Array.isArray(apr.tools) ? apr.tools : [];
  if (tools.length > 0) {
    drawSectionBanner(ctx, `Ferramentas (${tools.length})`);
    autoTable(doc, {
      startY: ctx.y,
      rowPageBreak: "avoid",
      margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
      showHead: "everyPage",
      theme: "grid",
      styles: autoTableBaseStyles(),
      head: [["#", "Ferramenta", "Nº de série", "Descrição"]],
      body: tools.map(
        (
          t: { nome?: string; numero_serie?: string; descricao?: string },
          i: number,
        ) => [
          String(i + 1),
          sanitize(t.nome || "-"),
          sanitize(t.numero_serie || "-"),
          sanitize(t.descricao || "-"),
        ],
      ),
      headStyles: autoTableHeadStyles(),
      columnStyles: {
        0: { cellWidth: 12, halign: "center" },
        1: { cellWidth: 60 },
        2: { cellWidth: 35 },
        3: { cellWidth: contentWidth - 107 },
      },
      willDrawPage: autoTableWillDrawPage(ctx),
      didDrawPage: (hookData: HookData) => {
        ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
      },
    });
  }

  // ── Máquinas e equipamentos ───────────────────────────────────────────────
  const machines = Array.isArray(apr.machines) ? apr.machines : [];
  if (machines.length > 0) {
    drawSectionBanner(ctx, `Máquinas e equipamentos (${machines.length})`);
    autoTable(doc, {
      startY: ctx.y,
      rowPageBreak: "avoid",
      margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
      showHead: "everyPage",
      theme: "grid",
      styles: autoTableBaseStyles(),
      head: [["#", "Máquina", "Placa / ID", "Requisitos de segurança"]],
      body: machines.map(
        (
          m: { nome?: string; placa?: string; requisitos_seguranca?: string },
          i: number,
        ) => [
          String(i + 1),
          sanitize(m.nome || "-"),
          sanitize(m.placa || "-"),
          sanitize(m.requisitos_seguranca || "-"),
        ],
      ),
      headStyles: autoTableHeadStyles(),
      columnStyles: {
        0: { cellWidth: 12, halign: "center" },
        1: { cellWidth: 60 },
        2: { cellWidth: 35 },
        3: { cellWidth: contentWidth - 107 },
      },
      willDrawPage: autoTableWillDrawPage(ctx),
      didDrawPage: (hookData: HookData) => {
        ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
      },
    });
  }

  // ── Riscos do catálogo identificados ──────────────────────────────────────
  const risks = Array.isArray(apr.risks) ? apr.risks : [];
  if (risks.length > 0) {
    drawSectionBanner(ctx, `Riscos do catálogo identificados (${risks.length})`);
    autoTable(doc, {
      startY: ctx.y,
      rowPageBreak: "avoid",
      margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
      showHead: "everyPage",
      theme: "grid",
      styles: autoTableBaseStyles(),
      head: [["#", "Risco", "Categoria", "Medidas de controle"]],
      body: risks.map(
        (
          r: { nome?: string; categoria?: string; medidas_controle?: string },
          i: number,
        ) => [
          String(i + 1),
          sanitize(r.nome || "-"),
          sanitize(r.categoria || "-"),
          sanitize(r.medidas_controle || "-"),
        ],
      ),
      headStyles: autoTableHeadStyles(),
      columnStyles: {
        0: { cellWidth: 12, halign: "center" },
        1: { cellWidth: 62 },
        2: { cellWidth: 38 },
        3: { cellWidth: contentWidth - 112 },
      },
      willDrawPage: autoTableWillDrawPage(ctx),
      didDrawPage: (hookData: HookData) => {
        ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
      },
    });
  }
}

function drawAprRiskMatrixReference(ctx: PdfContext, autoTable: AutoTableFn) {
  const { doc, margin, contentWidth } = ctx;
  ensureSpace(ctx, 84);

  const sevHdrLabelW = 36;
  const sevHdrColW = Number(((contentWidth - sevHdrLabelW) / 5).toFixed(2));
  const matProbLabelW = 26;
  const matDescW = 42;
  const matCellW = Number(((contentWidth - matProbLabelW - matDescW) / 5).toFixed(2));

  drawSectionBanner(ctx, "Matriz de risco e critério de ação");

  autoTable(doc, {
    startY: ctx.y,
    rowPageBreak: "avoid",
    margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
    theme: "grid",
    styles: {
      ...autoTableBaseStyles(),
      fontSize: 7,
      cellPadding: 1.3,
      halign: "center",
      valign: "middle",
    },
    head: [
      [
        "",
        "1\nInsignificante\nSem lesão relevante.",
        "2\nMenor\nPrimeiros socorros.",
        "3\nModerada\nAfastamento reversível.",
        "4\nGrave\nLesão permanente parcial.",
        "5\nCatastrófica\nMorte ou múltiplas vítimas.",
      ],
    ],
    body: [["Severidade", "1", "2", "3", "4", "5"]],
    headStyles: autoTableHeadStyles(),
    columnStyles: {
      0: { cellWidth: sevHdrLabelW, fillColor: APR_HEADER_GRAY, fontStyle: "bold" },
      1: { cellWidth: sevHdrColW, fontStyle: "bold" },
      2: { cellWidth: sevHdrColW, fontStyle: "bold" },
      3: { cellWidth: sevHdrColW, fontStyle: "bold" },
      4: { cellWidth: sevHdrColW, fontStyle: "bold" },
      5: { cellWidth: sevHdrColW, fontStyle: "bold" },
    },
    willDrawPage: autoTableWillDrawPage(ctx),
    didDrawPage: (hookData: HookData) => {
      ctx.y = hookData.cursor?.y ? hookData.cursor.y + 2.5 : ctx.y + 2.5;
    },
  });

  autoTable(doc, {
    startY: ctx.y,
    rowPageBreak: "avoid",
    margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
    theme: "grid",
    styles: {
      ...autoTableBaseStyles(),
      fontSize: 7,
      cellPadding: 1.3,
      halign: "center",
      valign: "middle",
    },
    head: [["Probabilidade", "Descrição", "1", "2", "3", "4", "5"]],
    headStyles: autoTableHeadStyles(),
    body: [
      [
        "1",
        "Improvável\nRaramente esperada",
        "Aceitável",
        "Aceitável",
        "Aceitável",
        "Aceitável",
        "De atenção",
      ],
      [
        "2",
        "Remota\nSituação excepcional",
        "Aceitável",
        "De atenção",
        "De atenção",
        "De atenção",
        "Substancial",
      ],
      [
        "3",
        "Ocasional\nPode ocorrer",
        "Aceitável",
        "De atenção",
        "De atenção",
        "Substancial",
        "Substancial",
      ],
      [
        "4",
        "Provável\nTendência de ocorrência",
        "Aceitável",
        "De atenção",
        "Substancial",
        "Substancial",
        "Crítico",
      ],
      [
        "5",
        "Frequente\nOcorrência repetida",
        "De atenção",
        "De atenção",
        "Substancial",
        "Crítico",
        "Crítico",
      ],
    ],
    columnStyles: {
      0: { cellWidth: matProbLabelW, fillColor: APR_HEADER_GRAY, fontStyle: "bold" },
      1: { cellWidth: matDescW, fillColor: [248, 250, 252], fontStyle: "bold" },
      2: { cellWidth: matCellW },
      3: { cellWidth: matCellW },
      4: { cellWidth: matCellW },
      5: { cellWidth: matCellW },
      6: { cellWidth: matCellW },
    },
    didParseCell: (hookData: CellHookData) => {
      if (hookData.section !== "body") return;
      const value = normalizeRiskLabel(hookData.cell.raw);
      if (value.includes("aceit")) {
        hookData.cell.styles.fillColor = APR_ACCEPTABLE;
        hookData.cell.styles.textColor = APR_WHITE;
        hookData.cell.styles.fontStyle = "bold";
      } else if (value.includes("aten")) {
        hookData.cell.styles.fillColor = APR_ATTENTION;
        hookData.cell.styles.textColor = APR_WHITE;
        hookData.cell.styles.fontStyle = "bold";
      } else if (value.includes("subst")) {
        hookData.cell.styles.fillColor = APR_SUBSTANTIAL;
        hookData.cell.styles.textColor = APR_DARK;
        hookData.cell.styles.fontStyle = "bold";
      } else if (value.includes("crit")) {
        hookData.cell.styles.fillColor = APR_CRITICAL;
        hookData.cell.styles.textColor = APR_WHITE;
        hookData.cell.styles.fontStyle = "bold";
      }
    },
    willDrawPage: autoTableWillDrawPage(ctx),
    didDrawPage: (hookData: HookData) => {
      ctx.y = hookData.cursor?.y ? hookData.cursor.y + 2.5 : ctx.y + 2.5;
    },
  });

  autoTable(doc, {
    startY: ctx.y,
    rowPageBreak: "avoid",
    margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
    theme: "grid",
    styles: {
      ...autoTableBaseStyles(),
      fontSize: 7,
      cellPadding: 1.3,
    },
    body: [
      [
        "Aceitável",
        "NÃO PRIORITÁRIO - Risco dentro do patamar aceitável. Manter controles vigentes, registrar e monitorar a atividade.",
      ],
      [
        "De atenção",
        "PRIORIDADE BÁSICA - Reavaliar controles, registrar justificativa de aceitação e acompanhar a execução com vigilância operacional.",
      ],
      [
        "Substancial",
        "PRIORIDADE PREFERENCIAL - A atividade não deve iniciar ou continuar sem redução de risco e validação dos controles implementados.",
      ],
      [
        "Crítico",
        "PRIORIDADE MÁXIMA - Interromper imediatamente a atividade e escalar para gestão até que o risco seja reduzido e formalmente revalidado.",
      ],
    ],
    columnStyles: {
      0: { cellWidth: 36, fontStyle: "bold", halign: "center" },
      1: { cellWidth: contentWidth - 36 },
    },
    didParseCell: (hookData: CellHookData) => {
      if (hookData.section !== "body" || hookData.column.index !== 0) return;
      const value = normalizeRiskLabel(hookData.cell.raw);
      if (value.includes("aceit")) {
        hookData.cell.styles.fillColor = APR_ACCEPTABLE;
        hookData.cell.styles.textColor = APR_WHITE;
      } else if (value.includes("aten")) {
        hookData.cell.styles.fillColor = APR_ATTENTION;
        hookData.cell.styles.textColor = APR_WHITE;
      } else if (value.includes("subst")) {
        hookData.cell.styles.fillColor = APR_SUBSTANTIAL;
        hookData.cell.styles.textColor = APR_DARK;
      } else if (value.includes("crit")) {
        hookData.cell.styles.fillColor = APR_CRITICAL;
        hookData.cell.styles.textColor = APR_WHITE;
      }
    },
    willDrawPage: autoTableWillDrawPage(ctx),
    didDrawPage: (hookData: HookData) => {
      ctx.y = hookData.cursor?.y ? hookData.cursor.y + 4 : ctx.y + 4;
    },
  });
}

type AprApprovalStepPdf = {
  level_order?: number;
  title?: string;
  approver_role?: string;
  status?: string;
  decided_at?: string | Date | null;
  decision_reason?: string | null;
  approver_user?: { nome?: string | null } | null;
};

const APR_STEP_STATUS_LABEL: Record<string, string> = {
  pending: "Pendente",
  approved: "Aprovado",
  rejected: "Reprovado",
  skipped: "Ignorado",
  PENDING: "Pendente",
  APPROVED: "Aprovado",
  REJECTED: "Reprovado",
  SKIPPED: "Ignorado",
};

function drawAprApprovalStepsHistory(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  steps: AprApprovalStepPdf[],
) {
  if (!steps.length) return;
  const { doc, margin, contentWidth } = ctx;
  const sortedSteps = [...steps].sort(
    (left, right) => (left.level_order ?? 0) - (right.level_order ?? 0),
  );
  const fixedW = 14 + 26 + 34 + 48;
  const stepTextColW = Number(((contentWidth - fixedW) / 2).toFixed(2));
  ensureSpace(ctx, 24);

  drawSectionBanner(ctx, "Histórico de aprovação");

  autoTable(doc, {
    startY: ctx.y,
    rowPageBreak: "avoid",
    margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
    showHead: "everyPage",
    theme: "grid",
    styles: autoTableBaseStyles(),
    head: [["Nível", "Etapa", "Perfil", "Status", "Decisão em", "Responsável"]],
    body: sortedSteps.map((step) => [
      String(step.level_order ?? ""),
      sanitize(step.title),
      sanitize(step.approver_role),
      APR_STEP_STATUS_LABEL[step.status ?? ""] ?? sanitize(step.status),
      step.decided_at ? formatBrDateTimeForPdf(step.decided_at) : "-",
      sanitize(resolveSafeDisplayNameForPdf(step.approver_user?.nome, "-")),
    ]),
    headStyles: autoTableHeadStyles(),
    columnStyles: {
      0: { cellWidth: 14, halign: "center" },
      1: { cellWidth: stepTextColW },
      2: { cellWidth: stepTextColW },
      3: { cellWidth: 26, halign: "center" },
      4: { cellWidth: 34, halign: "center" },
      5: { cellWidth: contentWidth - 14 - stepTextColW * 2 - 26 - 34 },
    },
    didParseCell: (hookData: CellHookData) => {
      if (hookData.section !== "body" || hookData.column.index !== 3) return;
      const val = String(hookData.cell.raw ?? "").toLowerCase();
      if (val.includes("aprovad")) {
        hookData.cell.styles.textColor = APR_ACCEPTABLE;
        hookData.cell.styles.fontStyle = "bold";
      } else if (val.includes("reprovad") || val.includes("cancelad")) {
        hookData.cell.styles.textColor = APR_CRITICAL;
        hookData.cell.styles.fontStyle = "bold";
      } else if (val.includes("pendent") || val.includes("aguard")) {
        hookData.cell.styles.textColor = [180, 83, 9];
        hookData.cell.styles.fontStyle = "bold";
      }
    },
    willDrawPage: autoTableWillDrawPage(ctx),
    didDrawPage: (hookData: HookData) => {
      ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
    },
  });
}

function drawAprApprovalAndAudit(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  apr: Apr,
) {
  const { doc, margin, contentWidth } = ctx;
  const thirdW = Number((contentWidth / 3).toFixed(2));

  if (apr.aprovado_por) {
    drawSectionBanner(ctx, "Aprovação");
    const body: Array<Array<string | { content: string; colSpan?: number }>> = [
      [
        `APROVADO POR\n${sanitize(resolveSafeDisplayNameForPdf(apr.aprovado_por?.nome, "-"))}`,
        `DATA DE APROVAÇÃO\n${formatBrDateTimeForPdf(apr.aprovado_em)}`,
        "RESULTADO\nAprovada",
      ],
    ];
    const approvalReason = (apr as Apr & { aprovado_motivo?: string })
      .aprovado_motivo;
    if (approvalReason) {
      body.push([
        {
          content: `OBSERVAÇÕES DE APROVAÇÃO\n${sanitize(approvalReason)}`,
          colSpan: 3,
        },
      ]);
    }
    autoTable(doc, {
      startY: ctx.y,
      rowPageBreak: "avoid",
      margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
      theme: "grid",
      styles: autoTableBaseStyles(),
      body,
      columnStyles: {
        0: { cellWidth: thirdW },
        1: { cellWidth: thirdW },
        2: { cellWidth: contentWidth - thirdW * 2 },
      },
      willDrawPage: autoTableWillDrawPage(ctx),
      didDrawPage: (hookData: HookData) => {
        ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
      },
    });
  }

  const hasAudit = Boolean(
    apr.auditado_por ||
      apr.data_auditoria ||
      apr.resultado_auditoria ||
      apr.notas_auditoria,
  );
  if (hasAudit) {
    drawSectionBanner(ctx, "Auditoria");
    const body: Array<Array<string | { content: string; colSpan?: number }>> = [
      [
        `AUDITADO POR\n${sanitize(resolveSafeDisplayNameForPdf(apr.auditado_por?.nome, "-"))}`,
        `DATA DE AUDITORIA\n${formatBrDateForPdf(apr.data_auditoria)}`,
        `RESULTADO\n${sanitize(apr.resultado_auditoria || "-")}`,
      ],
    ];
    if (apr.notas_auditoria) {
      body.push([
        {
          content: `NOTAS DE AUDITORIA\n${sanitize(apr.notas_auditoria)}`,
          colSpan: 3,
        },
      ]);
    }
    autoTable(doc, {
      startY: ctx.y,
      rowPageBreak: "avoid",
      margin: { left: margin, right: margin, top: ctx.pageTop ?? margin, bottom: 20 },
      theme: "grid",
      styles: autoTableBaseStyles(),
      body,
      columnStyles: {
        0: { cellWidth: thirdW },
        1: { cellWidth: thirdW },
        2: { cellWidth: contentWidth - thirdW * 2 },
      },
      willDrawPage: autoTableWillDrawPage(ctx),
      didDrawPage: (hookData: HookData) => {
        ctx.y = hookData.cursor?.y ? hookData.cursor.y + 3.5 : ctx.y + 3.5;
      },
    });
  }
}
export function resolveAprRiskRows(apr: Apr) {
  const structuredRows = Array.isArray(apr.risk_items) ? apr.risk_items : [];
  if (structuredRows.length > 0) {
    return structuredRows.map((item: AprStructuredRiskRow) => {
      // Suporta tanto campo `atividade` (entidade persistida) quanto `atividade_processo` (legado)
      const activityLabel =
        (item.atividade as string | undefined) ||
        (item as AprRiskRowSource).atividade_processo ||
        "";
      return {
        activity: [activityLabel, item.etapa ? `(${item.etapa})` : ""]
          .filter(Boolean)
          .join(" "),
        agent: optionalText(item.agente_ambiental),
        condition: optionalText(item.condicao_perigosa),
        hazard: [
          item.agente_ambiental ? `Agente: ${item.agente_ambiental}` : "",
          item.condicao_perigosa ? `Condição: ${item.condicao_perigosa}` : "",
        ]
          .filter(Boolean)
          .join(" • "),
        source: optionalText(
          item.fonte_circunstancia ||
            (item as AprRiskRowSource).fontes_circunstancias,
        ),
        injuries: optionalText(
          item.lesao || (item as AprRiskRowSource).possiveis_lesoes,
        ),
        probability: item.probabilidade,
        severity: item.severidade,
        score: item.score_risco,
        level: item.categoria_risco || item.prioridade || undefined,
        control: [
          item.medidas_prevencao ? `Medidas: ${item.medidas_prevencao}` : "",
          item.hierarquia_controle
            ? `Hierarquia: ${item.hierarquia_controle}`
            : "",
          item.epc ? `EPC: ${item.epc}` : "",
          item.epi ? `EPI: ${item.epi}` : "",
          item.permissao_trabalho
            ? `Permissão: ${item.permissao_trabalho}`
            : "",
          item.normas_relacionadas ? `Normas: ${item.normas_relacionadas}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        owner: optionalText(item.responsavel),
        dueAndStatus: [
          item.prazo ? formatDate(item.prazo as string) : "",
          item.status_acao as string | undefined,
        ]
          .filter(Boolean)
          .join(" • "),
      };
    });
  }

  const matrixRows = Array.isArray(apr.itens_risco)
    ? (apr.itens_risco as AprRiskRowSource[])
    : [];

  return matrixRows.map((item) => ({
    activity: [item.atividade || item.atividade_processo]
      .filter(Boolean)
      .join(" | "),
    agent: item.agente_ambiental,
    condition: item.condicao_perigosa,
    hazard: [
      item.agente_ambiental ? `Agente: ${item.agente_ambiental}` : "",
      item.condicao_perigosa ? `Condição: ${item.condicao_perigosa}` : "",
    ]
      .filter(Boolean)
      .join(" • "),
    source: item.fonte_circunstancia || item.fontes_circunstancias,
    injuries: item.lesao || item.possiveis_lesoes,
    probability: item.probabilidade,
    severity: item.severidade,
    score:
      item.score_risco ||
      (item.probabilidade && item.severidade
        ? Number(item.probabilidade) * Number(item.severidade)
        : ""),
    level: item.categoria_risco || item.prioridade,
    control: [
      item.medidas_prevencao ? `Medidas: ${item.medidas_prevencao}` : "",
      item.responsavel ? `Responsável: ${item.responsavel}` : "",
      item.prazo ? `Prazo: ${formatDate(String(item.prazo))}` : "",
      item.status_acao ? `Status: ${item.status_acao}` : "",
    ]
      .filter(Boolean)
      .join(" • "),
    owner: item.responsavel,
    dueAndStatus: [
      item.prazo ? formatDate(String(item.prazo)) : "",
      item.status_acao,
    ]
      .filter(Boolean)
      .join(" • "),
  }));
}

export async function drawAprBlueprint(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  apr: Apr,
  signatures: Signature[],
  code: string,
  validationUrl: string,
  evidences: AprPdfEvidence[] = [],
  resolveImageDataUrl?: (
    item: AprPdfEvidence,
    index: number,
  ) => Promise<string | null>,
) {
  const riskRows = resolveAprRiskRows(apr);
  const orderedSignatures = sortSignaturesDeterministically(signatures);
  drawAprOperationalHeader(ctx, autoTable, apr);
  drawAprSummaryRow(
    ctx,
    autoTable,
    apr,
    riskRows.length,
    orderedSignatures.length,
    evidences.length,
  );

  drawRiskTable(ctx, autoTable, riskRows, {
    semanticRules: { profile: "apr" },
  });

  drawAprComplementaryInfo(ctx, autoTable, apr, orderedSignatures);

  await drawEvidenceGallery(ctx, {
    title: "Evidências visuais",
    items: evidences.map((item) => ({
      title:
        item.original_name || `Evidência ${item.risk_item_ordem ?? ""}`.trim(),
      description:
        item.risk_item_ordem !== undefined
          ? `Registro associado ao item de risco #${item.risk_item_ordem + 1}.`
          : "Registro visual anexado à APR.",
      meta: [
        item.captured_at
          ? `Capturada em: ${formatBrDateTimeForPdf(item.captured_at)}`
          : undefined,
        item.uploaded_at
          ? `Upload: ${formatBrDateTimeForPdf(item.uploaded_at)}`
          : undefined,
      ]
        .filter(Boolean)
        .join(" | "),
      source: item.url || item.watermarked_url,
    })),
    resolveImageDataUrl: resolveImageDataUrl
      ? async (_item: unknown, index: number) =>
          resolveImageDataUrl(evidences[index]!, index)
      : undefined,
  });

  drawAprRiskMatrixReference(ctx, autoTable);

  // Historico de etapas de aprovacao
  const approvalSteps = Array.isArray(apr.approval_steps)
    ? (apr.approval_steps as AprApprovalStepPdf[])
    : [];
  const decidedSteps = approvalSteps.filter(
    (s) => s.status && s.status !== "pending" && s.status !== "PENDING",
  );
  drawAprApprovalStepsHistory(ctx, autoTable, decidedSteps.length > 0 ? approvalSteps : []);
  drawAprApprovalAndAudit(ctx, autoTable, apr);

  await drawGovernanceClosingBlock(ctx, {
    signatures: orderedSignatures.map((signature) => ({
      label: resolveSignatureTypeLabel(signature.type),
      name: resolveSignatureSignerName(signature),
      role: resolveSignatureSignerRole(signature),
      date: formatBrDateTimeForPdf(signature.signed_at || signature.created_at),
      image: signature.signature_data ?? null,
      signatureType: signature.type,
      signatureHash: signature.signature_hash ?? null,
    })),
    code,
    url: validationUrl,
    title: "Validação e autenticidade",
    subtitle: "Confira esta APR pelo QR Code ou pelo link.",
    accentColor: INDUSTRIAL_BLUE,
    accentSoftColor: [248, 250, 252],
  });
}



