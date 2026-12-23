import { drawEvidenceGallery } from "./EvidenceGallery";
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
    addImage: jest.Mock;
    getImageProperties: jest.Mock;
    line: jest.Mock;
  };
} {
  const doc = {
    splitTextToSize: jest.fn((value: string) => [value]),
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
    addImage: jest.fn(),
    getImageProperties: jest.fn(() => ({ width: 120, height: 90, fileType: "PNG" })),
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
      y: 24,
      theme: {
        variant: "photographic",
        tone: baseTone,
        typography,
        spacing,
      },
    },
  };
}

describe("drawEvidenceGallery", () => {
  it("keeps textual evidence visible when image is missing", async () => {
    const { ctx, doc } = createMockContext();

    await drawEvidenceGallery(ctx, {
      title: "Galeria",
      items: [
        {
          title: "Registro 1",
          description: "Descricao da evidencia",
          meta: "Meta da evidencia",
        },
      ],
      resolveImageDataUrl: jest.fn().mockResolvedValue(null),
    });

    expect(doc.text).toHaveBeenCalledWith(
      "SEM FOTO",
      expect.any(Number),
      expect.any(Number),
      expect.objectContaining({ align: "center" }),
    );
    expect(doc.addImage).not.toHaveBeenCalled();
    expect(ctx.y).toBeGreaterThan(24);
  });

  it("shows unavailable state when image loading fails", async () => {
    const { ctx, doc } = createMockContext();

    await drawEvidenceGallery(ctx, {
      title: "Galeria",
      items: [
        {
          title: "Registro 2",
          description: "Descricao da evidencia",
          meta: "Meta da evidencia",
        },
      ],
      resolveImageDataUrl: jest.fn().mockRejectedValue(new Error("falha")),
    });

    expect(doc.text).toHaveBeenCalledWith(
      "FOTO INDISPONÍVEL",
      expect.any(Number),
      expect.any(Number),
      expect.objectContaining({ align: "center" }),
    );
  });

  it("usa a imagem inline quando a evidencia ja traz data url", async () => {
    const { ctx, doc } = createMockContext();

    await drawEvidenceGallery(ctx, {
      title: "Galeria",
      items: [
        {
          title: "Registro com foto",
          description: "Descricao da evidencia",
          meta: "Meta da evidencia",
          source: "data:image/jpeg;base64,AAA",
        },
      ],
    });

    expect(doc.addImage).toHaveBeenCalled();
    expect(doc.text).not.toHaveBeenCalledWith(
      "SEM FOTO",
      expect.any(Number),
      expect.any(Number),
      expect.anything(),
    );
  });

  it("recalcula a posicao da descricao quando o titulo da evidencia quebra em varias linhas", async () => {
    const { ctx, doc } = createMockContext();
    doc.splitTextToSize.mockImplementation((value: string) => {
      if (String(value).includes("Titulo extremamente longo")) {
        return ["Titulo extremamente longo", "quebrado em duas linhas"];
      }
      return [String(value)];
    });

    await drawEvidenceGallery(ctx, {
      title: "Galeria",
      items: [
        {
          title: "Titulo extremamente longo quebrado em duas linhas",
          description: "Descricao da evidencia",
          meta: "Meta da evidencia",
        },
      ],
      resolveImageDataUrl: jest.fn().mockResolvedValue(null),
    });

    expect(doc.text).toHaveBeenCalledWith(
      ["Titulo extremamente longo", "quebrado em duas linhas"],
      expect.any(Number),
      expect.any(Number),
    );
    expect(doc.text).toHaveBeenCalledWith(
      ["Descricao da evidencia"],
      expect.any(Number),
      expect.any(Number),
    );
  });

  it("abre nova pagina quando a galeria iniciaria no fim da folha", async () => {
    const { ctx, doc } = createMockContext();
    ctx.y = 245;

    await drawEvidenceGallery(ctx, {
      title: "Galeria",
      items: [
        {
          title: "Registro 3",
          description: "Descricao longa da evidencia",
          meta: "Meta da evidencia",
        },
      ],
      resolveImageDataUrl: jest.fn().mockResolvedValue(null),
    });

    expect(doc.addPage).toHaveBeenCalled();
    expect(ctx.y).toBeGreaterThanOrEqual(22);
  });

  it("iguala a altura dos dois cards da mesma linha, usa padding 5/label 8/título 13.4 e mantém proporção da foto", async () => {
    const { ctx, doc } = createMockContext();
    ctx.y = 30;
    doc.getImageProperties.mockReturnValue({ width: 400, height: 200, fileType: "JPEG" });
    doc.splitTextToSize.mockImplementation((value: string) => {
      if (String(value).includes("Descrição longa")) {
        return ["Linha 1", "Linha 2", "Linha 3", "Linha 4", "Linha 5", "Linha 6"];
      }
      return [String(value)];
    });

    await drawEvidenceGallery(ctx, {
      title: "Evidências",
      items: [
        {
          title: "Card curto",
          description: "Texto curto",
          meta: "09:00",
          source: "data:image/jpeg;base64,AAA",
        },
        {
          title: "Card alto",
          description: "Descrição longa",
          meta: "09:10",
          source: "data:image/jpeg;base64,BBB",
        },
      ],
    });

    // Os dois rects externos dos cards (com fill/draw "FD") devem ter a mesma altura e Y
    const cardRects = doc.rect.mock.calls.filter(
      (call) => call[4] === "FD" && Math.abs(Number(call[2]) - (ctx.contentWidth - 5) / 2) < 0.5,
    );
    expect(cardRects).toHaveLength(2);
    expect(cardRects[0]?.[1]).toBeCloseTo(cardRects[1]?.[1], 2);
    expect(cardRects[0]?.[3]).toBeCloseTo(cardRects[1]?.[3], 2);

    const cardTopY = Number(cardRects[0]?.[1]);
    expect(doc.text).toHaveBeenCalledWith("EVIDÊNCIA 1", expect.any(Number), cardTopY + 8);
    expect(doc.text).toHaveBeenCalledWith(["Card curto"], expect.any(Number), cardTopY + 13.4);

    // Proporção 400x200 (2:1) preservada no addImage
    const imgCall = doc.addImage.mock.calls[0];
    expect(imgCall).toBeDefined();
    expect(Number(imgCall?.[4]) / Number(imgCall?.[5])).toBeCloseTo(2, 1);
  });
});
