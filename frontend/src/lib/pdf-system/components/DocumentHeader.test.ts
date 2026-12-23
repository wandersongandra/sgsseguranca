import { drawDocumentHeader } from "./DocumentHeader";
import { baseTone, spacing, typography } from "../tokens/visualTokens";
import type { PdfContext } from "../core/types";

function createMockContext(): {
  ctx: PdfContext;
  doc: {
    splitTextToSize: jest.Mock;
    getCurrentPageInfo: jest.Mock;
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
    splitTextToSize: jest.fn((value: string) => [String(value)]),
    getCurrentPageInfo: jest.fn(() => ({ pageNumber: 1 })),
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
      y: 16,
      theme: {
        variant: "compliance",
        tone: baseTone,
        typography,
        spacing,
      },
    },
  };
}

describe("drawDocumentHeader", () => {
  it("desenha a faixa padrao industrialBlue e posiciona ctx.y em 30 mm sem precisar de flag", () => {
    const { ctx, doc } = createMockContext();

    drawDocumentHeader(ctx, {
      title: "RELATORIO DE AUDITORIA",
      subtitle: "",
      code: "AUD-2026-12345678",
      date: "2026-07-06",
      status: "Emitido",
      version: "1",
      company: "Empresa Demo",
      site: "Unidade Norte",
    });

    expect(doc.setFillColor).toHaveBeenCalledWith(31, 78, 121);
    expect(doc.text).toHaveBeenCalledWith(
      "Documento oficial",
      194,
      18.5,
      { align: "right" },
    );
    expect(ctx.y).toBe(30);
  });

  it("marca Rascunho no cabecalho quando ctx.isDraft=true e mantem faixa padrao em todas as paginas", () => {
    const { ctx, doc } = createMockContext();
    ctx.isDraft = true;
    doc.getCurrentPageInfo.mockReturnValue({ pageNumber: 2 });

    drawDocumentHeader(ctx, {
      title: "PERMISSAO DE TRABALHO",
      subtitle: "",
      code: "PT-2026-001",
      codeLabel: "Numero da PT",
      date: "10/07/2026 08:00",
      status: "Pendente",
      company: "Empresa Demo",
      site: "Obra Norte",
    });

    expect(doc.setFillColor).toHaveBeenCalledWith(31, 78, 121);
    expect(doc.text).toHaveBeenCalledWith(
      "Rascunho",
      194,
      18.5,
      { align: "right" },
    );
    expect(ctx.y).toBe(30);
  });

  it("evita repetir Rascunho quando o status já é Rascunho e usa Sem validade oficial na segunda linha", () => {
    const { ctx, doc } = createMockContext();
    ctx.isDraft = true;

    drawDocumentHeader(ctx, {
      title: "RELATÓRIO DE AUDITORIA",
      subtitle: "",
      code: "AUD-2026-001",
      status: "Rascunho",
      company: "Empresa Demo · CNPJ 12.345.678/0001-99",
    });

    expect(doc.text).toHaveBeenCalledWith("Rascunho", 194, 14, { align: "right" });
    expect(doc.text).toHaveBeenCalledWith("Sem validade oficial", 194, 18.5, {
      align: "right",
    });
    const renderedStrings = doc.text.mock.calls
      .flatMap((call) => (Array.isArray(call[0]) ? call[0] : [call[0]]))
      .map(String);
    expect(renderedStrings.some((s) => s.includes("12.345.678/0001-99"))).toBe(false);
  });
});
