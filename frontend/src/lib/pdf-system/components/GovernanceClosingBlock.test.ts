import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import { drawGovernanceClosingBlock } from "./GovernanceClosingBlock";
import { createPdfContext } from "../index";
import { applyWinAnsiFallbackToDoc } from "../core/format";
import { baseTone, spacing, typography } from "../tokens/visualTokens";
import type { PdfContext } from "../core/types";

jest.mock("qrcode", () => ({
  __esModule: true,
  default: {
    toDataURL: jest.fn(),
  },
}));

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
    circle: jest.Mock;
    line: jest.Mock;
  };
} {
  const doc = {
    splitTextToSize: jest.fn((value: string) => [value]),
    getTextWidth: jest.fn((value: string) => String(value).length * 1.5),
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
    circle: jest.fn(),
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
        variant: "operational",
        tone: baseTone,
        typography,
        spacing,
      },
    },
  };
}

describe("drawGovernanceClosingBlock", () => {
  beforeEach(() => {
    (QRCode.toDataURL as jest.Mock).mockResolvedValue("data:image/png;base64,qr-code");
  });

  it("renders unified governance closing with qr and signatures", async () => {
    const { ctx, doc } = createMockContext();

    await drawGovernanceClosingBlock(ctx, {
      code: "APR-2026-ABC123",
      url: "https://gst.example/validar/APR-2026-ABC123",
      hash: "a".repeat(64),
      signatures: [
        {
          label: "TST",
          name: "Maria Silva",
          role: "Tecnica de Seguranca",
          date: "2026-03-14T10:00:00.000Z",
        },
      ],
    });

    expect(QRCode.toDataURL).toHaveBeenCalledWith(
      "https://gst.example/validar/APR-2026-ABC123",
      expect.any(Object),
    );
    expect(doc.addImage).toHaveBeenCalledWith(
      "data:image/png;base64,qr-code",
      "PNG",
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    );
    expect(doc.text).toHaveBeenCalledWith(
      "VALIDAÇÃO DO DOCUMENTO",
      expect.any(Number),
      expect.any(Number),
    );
    expect(doc.text).toHaveBeenCalledWith(
      "Status: Documento final válido",
      expect.any(Number),
      expect.any(Number),
    );
    expect(ctx.y).toBeGreaterThan(24);
  });

  it("renders draft status line when preview mode is enabled", async () => {
    const { ctx, doc } = createMockContext();
    ctx.isDraft = true;

    await drawGovernanceClosingBlock(ctx, {
      code: "PT-2026-001",
      url: "https://gst.example/validar/PT-2026-001",
      draft: true,
      signatures: [
        {
          label: "TST",
          name: "Maria Silva",
          role: "Tecnica de Seguranca",
          date: "2026-03-14T10:00:00.000Z",
        },
      ],
    });

    expect(doc.text).toHaveBeenCalledWith(
      "Status: Rascunho — prévia não oficial",
      expect.any(Number),
      expect.any(Number),
    );
  });

  it("paginates signatures when the block exceeds a single page", async () => {
    const { ctx, doc } = createMockContext();
    ctx.y = 180;

    await drawGovernanceClosingBlock(ctx, {
      code: "APR-2026-ABC123",
      url: "https://gst.example/validar/APR-2026-ABC123",
      signatures: Array.from({ length: 12 }, (_, index) => ({
        label: `Participante ${index + 1}`,
        name: `Assinante ${index + 1}`,
        role: "Equipe de campo",
        date: "2026-03-14T10:00:00.000Z",
      })),
    });

    expect(doc.addPage).toHaveBeenCalled();
    expect(doc.text).toHaveBeenCalledWith(
      "Validação do documento - assinaturas complementares",
      expect.any(Number),
      expect.any(Number),
    );
  });

  describe("layout real (jsPDF) — linha de status sempre abaixo do link sem sobreposição", () => {
    const TINY_PNG =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const SHORT_TOKEN_43 = "ERERERERQRGBEREREREREavN7wEjRWeJq83vASNFZ4k";
    const LEGACY_JWT_340 = `${"e".repeat(36)}.${"p".repeat(258)}.${"s".repeat(43)}`;

    function recordRealDoc() {
      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      applyWinAnsiFallbackToDoc(doc);
      const textDraws: Array<{
        page: number;
        text: string;
        x: number;
        y: number;
        fontSize: number;
      }> = [];
      const rects: Array<{ page: number; x: number; y: number; w: number; h: number }> =
        [];
      const origText = doc.text.bind(doc);
      doc.text = ((
        text: string | string[],
        x: number,
        y: number,
        options?: unknown,
        transform?: unknown,
      ) => {
        const items = Array.isArray(text) ? text : [String(text)];
        const page = doc.getCurrentPageInfo().pageNumber;
        const fontSize = doc.getFontSize();
        const step = fontSize * doc.getLineHeightFactor() * (25.4 / 72);
        items.forEach((line, index) => {
          textDraws.push({
            page,
            text: String(line),
            x,
            y: y + index * step,
            fontSize,
          });
        });
        return (origText as (...args: unknown[]) => jsPDF)(
          text,
          x,
          y,
          options,
          transform,
        );
      }) as jsPDF["text"];

      const origRect = doc.rect.bind(doc);
      doc.rect = ((x: number, y: number, w: number, h: number, style?: string) => {
        rects.push({
          page: doc.getCurrentPageInfo().pageNumber,
          x,
          y,
          w,
          h,
        });
        return (origRect as (...args: unknown[]) => jsPDF)(x, y, w, h, style);
      }) as jsPDF["rect"];

      return { doc, textDraws, rects };
    }

    beforeEach(() => {
      (QRCode.toDataURL as jest.Mock).mockResolvedValue(TINY_PNG);
    });

    it.each([
      ["com assinatura e token curto de 43 chars", true, SHORT_TOKEN_43, undefined],
      ["sem assinatura e token curto de 43 chars", false, SHORT_TOKEN_43, undefined],
      ["com assinatura e JWT legado (~340 chars)", true, LEGACY_JWT_340, undefined],
      ["sem assinatura e JWT legado (~340 chars)", false, LEGACY_JWT_340, undefined],
      ["com assinatura, token curto de 43 chars e hash SHA-256", true, SHORT_TOKEN_43, "a".repeat(64)],
    ])(
      "mantém a linha de status abaixo do link (%s)",
      async (_label, withSignatures, token, hash) => {
        const { doc, textDraws, rects } = recordRealDoc();
        const ctx = createPdfContext(doc, "compliance");
        // Simula o estado real deixado por seções anteriores (rodapé/caption 7.1 pt),
        // diferente do default 16 pt de um jsPDF recém-criado.
        doc.setFont("helvetica", "normal");
        doc.setFontSize(ctx.theme.typography.caption);
        const url = `https://app.sgsseguranca.invalid/validar/DOS-EMP-A1B2C30B?token=${token}`;

        await drawGovernanceClosingBlock(ctx, {
          title: "Validação e autenticidade",
          code: "DOS-EMP-A1B2C30B",
          url,
          hash,
          signatures: withSignatures
            ? [
                {
                  label: "TITULAR DO DOSSIÊ",
                  name: "Pessoa Fictícia 03",
                  role: "Montador Industrial",
                  date: "22/12/2026",
                },
              ]
            : [],
        });

        const statusDraw = textDraws.find((d) =>
          d.text.startsWith("Status: Documento final válido"),
        );
        expect(statusDraw).toBeDefined();

        const headingDraw = textDraws.find(
          (d) => d.text === "VERIFICAÇÃO DO DOCUMENTO",
        );
        expect(headingDraw).toBeDefined();

        // Todas as linhas do corpo do cartão (subtítulo, código, link, hash)
        const cardBodyLines = textDraws.filter(
          (d) =>
            d.page === statusDraw!.page &&
            d.x > headingDraw!.x + 20 &&
            d.text !== statusDraw!.text,
        );
        expect(cardBodyLines.length).toBeGreaterThan(0);

        const lastBodyBaseline = Math.max(...cardBodyLines.map((d) => d.y));
        // Status tem 7 pt (~2 mm de altura acima da baseline); precisa ficar claramente abaixo do link/hash
        expect(statusDraw!.y - lastBodyBaseline).toBeGreaterThanOrEqual(4.5);

        // E o cartão (borda externa) engloba a linha de status
        const cardRect = rects
          .filter(
            (r) =>
              r.page === statusDraw!.page &&
              r.x <= headingDraw!.x &&
              headingDraw!.x <= r.x + r.w &&
              r.y <= headingDraw!.y &&
              r.h >= 40,
          )
          .sort((a, b) => a.w - b.w)[0];
        expect(cardRect).toBeDefined();
        expect(statusDraw!.y).toBeLessThan(cardRect!.y + cardRect!.h);
      },
    );
  });
});
