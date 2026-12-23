import { jsPDF } from "jspdf";
import { drawMetadataGrid } from "./MetadataGrid";
import { baseTone, spacing, typography } from "../tokens/visualTokens";
import type { PdfContext } from "../core/types";

function createMockContext(): {
  ctx: PdfContext;
  doc: {
    splitTextToSize: jest.Mock;
    addPage: jest.Mock;
    setFillColor: jest.Mock;
    setDrawColor: jest.Mock;
    setLineWidth: jest.Mock;
    roundedRect: jest.Mock;
    rect: jest.Mock;
    setFont: jest.Mock;
    setFontSize: jest.Mock;
    setTextColor: jest.Mock;
    text: jest.Mock;
    line: jest.Mock;
  };
} {
  const doc = {
    splitTextToSize: jest.fn((value: string) =>
      String(value)
        .split("\n")
        .filter(Boolean),
    ),
    addPage: jest.fn(),
    setFillColor: jest.fn(),
    setDrawColor: jest.fn(),
    setLineWidth: jest.fn(),
    roundedRect: jest.fn(),
    rect: jest.fn(),
    setFont: jest.fn(),
    setFontSize: jest.fn(),
    setTextColor: jest.fn(),
    text: jest.fn(),
    line: jest.fn(),
  };

  return {
    doc,
    ctx: {
      doc: doc as unknown as PdfContext["doc"],
      pageWidth: 210,
      pageHeight: 297,
      margin: 16,
      contentWidth: 178,
      y: 240,
      theme: {
        variant: "operational",
        tone: baseTone,
        typography,
        spacing,
      },
    },
  };
}

describe("drawMetadataGrid", () => {
  it("abre nova pagina quando a proxima linha nao cabe mais na area restante", () => {
    const { ctx, doc } = createMockContext();
    const longValue = Array.from({ length: 14 }, (_, index) => `Linha ${index + 1}`).join("\n");

    drawMetadataGrid(ctx, {
      title: "Identificacao estendida",
      columns: 2,
      fields: [
        { label: "Campo 1", value: longValue },
        { label: "Campo 2", value: "Valor curto" },
      ],
    });

    expect(doc.addPage).toHaveBeenCalled();
    expect(ctx.y).toBeGreaterThanOrEqual(22);
  });

  it("mantém token de 120 caracteres dentro da célula sem inserir espaços (jsPDF real)", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const drawnTexts: Array<{ lines: string[]; x: number }> = [];
    const origText = doc.text.bind(doc) as (...args: unknown[]) => unknown;
    doc.text = ((text: string | string[], x: number, y: number, options?: unknown) => {
      drawnTexts.push({
        lines: Array.isArray(text) ? text.map(String) : [String(text)],
        x,
      });
      return origText(text, x, y, options);
    }) as typeof doc.text;

    const ctx: PdfContext = {
      doc: doc as unknown as PdfContext["doc"],
      pageWidth: 210,
      pageHeight: 297,
      margin: 15,
      contentWidth: 180,
      y: 30,
      theme: {
        variant: "operational",
        tone: baseTone,
        typography,
        spacing,
      },
    };
    const token120 = "TOKEN120CHARS".padEnd(120, "X");

    drawMetadataGrid(ctx, {
      title: "Integridade de link",
      columns: 2,
      fields: [
        { label: "Link", value: token120 },
        { label: "Apoio", value: "Valor curto" },
      ],
    });

    const tokenDraw = drawnTexts.find((entry) =>
      entry.lines.join("").includes("TOKEN120CHARS"),
    );
    expect(tokenDraw).toBeDefined();
    expect(tokenDraw!.lines.join("")).toBe(token120);
    expect(tokenDraw!.lines.some((line) => line.includes(" "))).toBe(false);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(typography.body);
    for (const line of tokenDraw!.lines) {
      expect(doc.getTextWidth(line)).toBeLessThanOrEqual(90 - 7 + 0.5);
    }
  });

  it("desenha barra de 8.8 mm e linha de uma linha com 12 mm de altura", () => {
    const { ctx, doc } = createMockContext();
    ctx.y = 30;

    drawMetadataGrid(ctx, {
      title: "Identificação",
      columns: 2,
      fields: [
        { label: "Empresa", value: "Empresa Sintética" },
        { label: "Status", value: "Ativo" },
      ],
    });

    const outerRect = doc.rect.mock.calls[0];
    const barRect = doc.rect.mock.calls[1];
    expect(barRect?.[3]).toBeCloseTo(8.8, 2);
    expect(outerRect?.[3]).toBeCloseTo(8.8 + 12, 2);
  });

  it("não imprime seção de grade quando todos os valores são '-'", () => {
    const { ctx, doc } = createMockContext();
    ctx.y = 30;

    drawMetadataGrid(ctx, {
      title: "Caracterização operacional",
      columns: 2,
      fields: [
        { label: "Setor", value: "-" },
        { label: "Equipamento", value: null },
        { label: "Atividade", value: "" },
      ],
    });

    expect(doc.rect).not.toHaveBeenCalled();
    expect(doc.text).not.toHaveBeenCalled();
    expect(ctx.y).toBe(30);
  });

  it("nunca trunca valores longos (10.000+ caracteres) e pagina integralmente sem reticencias", () => {
    const { ctx, doc } = createMockContext();
    ctx.y = 30;
    const lines = Array.from(
      { length: 120 },
      (_, idx) =>
        `Linha ${idx + 1} de acao corretiva detalhada com identificacao unica TOKEN_${String(idx + 1).padStart(3, "0")} para comprovacao integral sem truncamento.`,
    );
    const longText = lines.join("\n");
    expect(longText.length).toBeGreaterThan(10_000);

    drawMetadataGrid(ctx, {
      title: "Acao definitiva",
      columns: 2,
      fields: [
        { label: "Descricao", value: longText },
        { label: "Responsavel", value: "Eng. Responsavel" },
      ],
    });

    const renderedText = doc.text.mock.calls
      .flatMap((call) => (Array.isArray(call[0]) ? call[0] : [call[0]]))
      .map(String)
      .join("\n");

    expect(doc.addPage).toHaveBeenCalled();
    expect(renderedText).toContain("TOKEN_001");
    expect(renderedText).toContain("TOKEN_060");
    expect(renderedText).toContain("TOKEN_120");
    expect(renderedText).not.toContain("...");
  });
});
