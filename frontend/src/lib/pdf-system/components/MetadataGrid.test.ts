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

  it("aplica quebra suave em tokens longos para evitar estouro horizontal da celula", () => {
    const { ctx, doc } = createMockContext();
    const veryLongToken =
      "CHAVESEMESPACO1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ9876543210TOKENFINAL";

    drawMetadataGrid(ctx, {
      title: "Quebra suave",
      columns: 2,
      fields: [
        { label: "Campo tecnico", value: veryLongToken },
        { label: "Apoio", value: "Valor curto" },
      ],
    });

    const calls = doc.splitTextToSize.mock.calls
      .map((call) => String(call[0]))
      .filter((value) => value.includes("CHAVESEMESPACO1234567890"));

    expect(calls.length).toBeGreaterThan(0);
    expect(calls.some((value) => value.includes(" "))).toBe(true);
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
