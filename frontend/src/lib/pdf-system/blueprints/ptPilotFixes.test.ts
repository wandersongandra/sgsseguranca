import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { Pt } from "@/services/ptsService";
import type { Signature } from "@/services/signaturesService";
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  createPdfContext,
  drawPtBlueprint,
  formatDateTime,
} from "../index";

type TextDraw = {
  page: number;
  text: string;
  x: number;
  y: number;
  width: number;
  align: string;
  fontSize: number;
  color: string;
};

type RectDraw = {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
};

function syntheticPt(overrides: Record<string, unknown> = {}): Pt {
  return {
    id: "pt-fix-001",
    numero: "PT-2026-014",
    titulo: "Liberacao de trabalho em altura",
    descricao: "Permissao para troca de luminarias em area industrial.",
    data_hora_inicio: "2026-12-20T03:57:21.000Z",
    data_hora_fim: "2026-12-20T09:57:21.000Z",
    status: "Encerrada",
    company_id: "EMP-001",
    company: {
      razao_social: "Empresa Fictícia de Teste · CNPJ 30.261.217/0001-16",
      cnpj: "30.261.217/0001-16",
    },
    site_id: "SITE-001",
    site: { nome: "Unidade Sintética Norte" },
    responsavel_id: "USR-002",
    responsavel: { nome: "Responsável Sintético 01" },
    executantes: [{ nome: "Pessoa Fictícia 03" }, { nome: "Pessoa Fictícia 04" }],
    trabalho_altura: true,
    espaco_confinado: false,
    trabalho_quente: false,
    eletricidade: false,
    escavacao: false,
    created_at: "2026-12-20T03:00:00.000Z",
    updated_at: "2026-12-20T03:00:00.000Z",
    ...overrides,
  } as unknown as Pt;
}

/**
 * Renderiza a PT como a galeria de homologação: o código de validação
 * (PT-2026-T2026014) é distinto do número do documento (PT-2026-014).
 */
const pilotSignatures = [
  {
    id: "sig-1",
    user_id: "USR-002",
    type: "responsavel",
    signed_at: "2026-12-20T03:55:00.000Z",
    user: { nome: "Responsável Sintético 01", funcao: "Responsável técnico" },
  },
] as unknown as Signature[];

async function renderPilotPt(pt: Pt, validationCode: string) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const texts: TextDraw[] = [];
  const rects: RectDraw[] = [];
  const currentPage = () =>
    (doc as unknown as { getCurrentPageInfo: () => { pageNumber: number } })
      .getCurrentPageInfo().pageNumber;

  const baseText = doc.text.bind(doc);
  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: { align?: string },
    transform?: unknown,
  ) => {
    const items = Array.isArray(text) ? text : [String(text)];
    const page = currentPage();
    const fontSize = doc.getFontSize();
    const color = String(
      (doc as unknown as { getTextColor: () => string }).getTextColor(),
    );
    items.forEach((item, index) => {
      texts.push({
        page,
        text: String(item),
        x,
        y: y + index * fontSize * 1.15 * 0.352778,
        width: doc.getTextWidth(String(item)),
        align: options?.align ?? "left",
        fontSize,
        color,
      });
    });
    return (baseText as (...args: unknown[]) => jsPDF)(
      text,
      x,
      y,
      options,
      transform,
    );
  }) as jsPDF["text"];

  const baseRect = doc.rect.bind(doc);
  doc.rect = ((x: number, y: number, w: number, h: number, style?: string) => {
    rects.push({ page: currentPage(), x, y, w, h });
    return (baseRect as (...args: unknown[]) => jsPDF)(x, y, w, h, style);
  }) as jsPDF["rect"];

  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, "critical");
  ctx.pilotStandardLayout = true;
  const company = (pt as Pt & { company?: { razao_social?: string } }).company;
  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: "PERMISSÃO DE TRABALHO",
    subtitle: "",
    code: pt.numero,
    codeLabel: "Número da PT",
    date: formatDateTime(pt.data_hora_inicio),
    status: pt.status,
    version: "1",
    company: company?.razao_social || pt.company_id,
    site: pt.site?.nome,
    logoUrl: null,
    compactOnRepeat: false,
  });
  const validationUrl = `https://sgs.test.invalid/validar/${validationCode}?module=pt&mode=code`;
  await drawPtBlueprint(ctx, autoTable, pt, pilotSignatures, validationCode, validationUrl);
  applyFooterGovernance(ctx, {
    code: validationCode,
    generatedAt: formatDateTime("2026-12-20T03:57:22.000Z"),
    draft: false,
  });
  return { doc, texts, rects, validationUrl, margin: ctx.margin, contentWidth: ctx.contentWidth };
}

function leftEdge(draw: TextDraw) {
  if (draw.align === "right") return draw.x - draw.width;
  if (draw.align === "center") return draw.x - draw.width / 2;
  return draw.x;
}

describe("PT piloto Variante B — correções de revisão", () => {
  it("mostra no cabeçalho o mesmo número do bloco de identificação em todas as páginas", async () => {
    const { texts, doc } = await renderPilotPt(syntheticPt(), "PT-2026-T2026014");
    const headerNumbers = texts
      .filter((t) => t.text.startsWith("Nº "))
      .map((t) => t.text.replace(/^Nº\s*/, "").split(" · ")[0]?.trim());
    expect(headerNumbers.length).toBe(doc.getNumberOfPages());
    for (const value of headerNumbers) {
      expect(value).toBe("PT-2026-014");
    }
    expect(texts.some((t) => t.text.includes("Nº PT-2026-T2026014"))).toBe(false);
    // Bloco de identificação: o valor sob o rótulo "NÚMERO" é o mesmo do cabeçalho.
    const numberLabel = texts.find((t) => t.text.trim().toUpperCase() === "NÚMERO");
    expect(numberLabel).toBeDefined();
    if (numberLabel) {
      const value = texts
        .filter(
          (t) =>
            t.page === numberLabel.page &&
            Math.abs(t.x - numberLabel.x) < 1 &&
            t.y > numberLabel.y &&
            t.y < numberLabel.y + 8,
        )
        .sort((a, b) => a.y - b.y)[0];
      expect(value?.text).toBe(headerNumbers[0]);
    }
    // O código de validação continua presente, rotulado como "Código".
    const joined = texts.map((t) => t.text).join(" ").replace(/\s+/g, "");
    expect(joined.includes("Código:PT-2026-T2026014")).toBe(true);
  });

  it("não trunca dados com reticências no cabeçalho nem no corpo", async () => {
    const { texts } = await renderPilotPt(
      syntheticPt({
        company: {
          razao_social:
            "Empresa Sintética com Razão Social Muito Longa Para Testar o Fallback Textual do Cabeçalho Sem Logo Ltda",
          cnpj: "30.261.217/0001-16",
        },
      }),
      "PT-2026-T2026014",
    );
    const truncated = texts.filter((t) => /…|\.\.\./.test(t.text));
    expect(truncated.map((t) => t.text)).toEqual([]);
  });

  it("não repete o CNPJ na célula EMPRESA", async () => {
    const { texts } = await renderPilotPt(syntheticPt(), "PT-2026-T2026014");
    const companyLines = texts.filter((t) => t.text.includes("Empresa Fictícia de Teste"));
    expect(companyLines.length).toBeGreaterThan(0);
    for (const line of companyLines) {
      expect(line.text).not.toContain("CNPJ");
      expect(line.text).not.toContain("30.261.217/0001-16");
    }
    expect(texts.some((t) => t.text === "30.261.217/0001-16")).toBe(true);
  });

  it("mantém o código de verificação e a URL dentro da caixa de verificação (getTextWidth)", async () => {
    const { texts, rects, margin, contentWidth, doc } = await renderPilotPt(
      syntheticPt(),
      "PT-2026-T2026014",
    );
    const heading = texts.find((t) => t.text === "VERIFICAÇÃO DO DOCUMENTO");
    expect(heading).toBeDefined();
    if (!heading) return;
    // Caixa de verificação: retângulo que contém o título "VERIFICAÇÃO DO DOCUMENTO".
    const boxes = rects.filter(
      (r) =>
        r.page === heading.page &&
        r.x <= heading.x &&
        heading.x <= r.x + r.w &&
        r.y <= heading.y &&
        heading.y <= r.y + r.h &&
        r.x + r.w <= margin + contentWidth + 0.01 &&
        r.w < contentWidth - 1 &&
        r.h > 20,
    );
    expect(boxes.length).toBeGreaterThan(0);
    const box = boxes.sort((a, b) => a.w - b.w)[0]!;
    const inside = texts.filter(
      (t) =>
        t.page === box.page &&
        t.y >= box.y &&
        t.y <= box.y + box.h &&
        leftEdge(t) >= box.x - 0.01 &&
        leftEdge(t) < box.x + box.w,
    );
    const codeLines = inside.filter((t) => t.text.startsWith("Código:") || /^T?\d/.test(t.text));
    expect(codeLines.length).toBeGreaterThan(0);
    const urlLines = inside.filter((t) => /https:|validar|module=pt/.test(t.text));
    expect(urlLines.length).toBeGreaterThan(0);
    for (const line of [...codeLines, ...urlLines]) {
      expect(leftEdge(line) + line.width).toBeLessThanOrEqual(box.x + box.w - 1);
    }
    for (const line of urlLines) {
      expect(line.fontSize).toBeGreaterThanOrEqual(6.5);
    }
    // A URL de verificação é desenhada em tinta escura #0F172A (15, 23, 42).
    // jsPDF grava a cor como fração; getTextColor() arredonda para baixo, então
    // conferimos o operador de cor no conteúdo do PDF.
    const pdfSource = doc.output();
    const darkInk = [...pdfSource.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) rg/g)].some(
      (m) =>
        Math.abs(Number(m[1]) * 255 - 15) < 0.6 &&
        Math.abs(Number(m[2]) * 255 - 23) < 0.6 &&
        Math.abs(Number(m[3]) * 255 - 42) < 0.6,
    );
    expect(darkInk).toBe(true);
    expect(urlLines.every((line) => line.color.toLowerCase() !== "#1f4e79")).toBe(true);
  });

  it("usa a faixa de seção em todos os títulos e largura total na tabela de bloqueios", async () => {
    const { texts, rects, margin, contentWidth } = await renderPilotPt(
      syntheticPt({
        status: "Pendente",
        responsavel_id: null,
        responsavel: null,
        fotos_evidencia: [
          { fase: "antes", legenda: "Área isolada antes do início", uploaded_at: "2026-12-20T03:10:00.000Z" },
        ],
      }),
      "PT-2026-T2026014",
    );
    const bandTitles = [
      "BLOQUEIOS ANTES DA LIBERAÇÃO",
      "EVIDÊNCIAS FOTOGRÁFICAS DA ÁREA",
      "IDENTIFICAÇÃO E LIBERAÇÃO",
    ];
    for (const title of bandTitles) {
      const draw = texts.find((t) => t.text === title);
      expect(draw).toBeDefined();
      if (!draw) continue;
      expect(draw.color.toLowerCase()).toBe("#ffffff");
      const band = rects.find(
        (r) =>
          r.page === draw.page &&
          Math.abs(r.x - margin) < 0.01 &&
          Math.abs(r.w - contentWidth) < 0.01 &&
          r.y <= draw.y &&
          draw.y <= r.y + r.h &&
          r.h < 12,
      );
      expect(band).toBeDefined();
    }
    // Nenhum título de seção da PT usa o estilo simples (texto escuro, sem faixa).
    for (const plain of ["Bloqueios antes da liberação", "Evidências fotográficas da área"]) {
      expect(texts.some((t) => t.text === plain)).toBe(false);
    }
    // Tabela de bloqueios ocupa toda a largura do conteúdo.
    const blockers = texts.find((t) => t.text === "BLOQUEIOS ANTES DA LIBERAÇÃO");
    expect(blockers).toBeDefined();
    if (blockers) {
      const fullWidthRects = rects.filter(
        (r) =>
          r.page === blockers.page &&
          r.y > blockers.y &&
          Math.abs(r.x - margin) < 0.5 &&
          Math.abs(r.w - contentWidth) < 0.5,
      );
      expect(fullWidthRects.length).toBeGreaterThan(0);
      const partial = rects.filter(
        (r) =>
          r.page === blockers.page &&
          r.y > blockers.y &&
          r.y < blockers.y + 30 &&
          r.x >= margin - 0.5 &&
          r.w > 20 &&
          r.x + r.w < margin + contentWidth - 1 &&
          r.x > margin + 1,
      );
      // Células internas começam depois da margem; nenhuma linha externa termina antes da largura total.
      // Células da tabela logo abaixo da faixa: a borda direita da coluna mais
      // à direita deve coincidir com a largura total do conteúdo.
      const tableCells = rects.filter(
        (r) => r.page === blockers.page && r.y > blockers.y && r.y < blockers.y + 30 && r.w > 20 && r.h < 20,
      );
      expect(tableCells.length).toBeGreaterThan(0);
      const rightEdge = Math.max(...tableCells.map((r) => r.x + r.w));
      const leftEdge = Math.min(...tableCells.map((r) => r.x));
      expect(leftEdge).toBeCloseTo(margin, 1);
      expect(rightEdge).toBeCloseTo(margin + contentWidth, 1);
    }
  });
});
