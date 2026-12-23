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

  it("renders draft card without QR, link or code when preview mode is enabled", async () => {
    const { ctx, doc } = createMockContext();
    ctx.isDraft = true;
    (QRCode.toDataURL as jest.Mock).mockClear();

    await drawGovernanceClosingBlock(ctx, {
      code: "PT-2026-001",
      url: "https://gst.example/validar/PT-2026-001?token=secret",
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

    expect(QRCode.toDataURL).not.toHaveBeenCalled();
    expect(doc.addImage).not.toHaveBeenCalled();
    const rendered = doc.text.mock.calls
      .flatMap((call) => (Array.isArray(call[0]) ? call[0] : [call[0]]))
      .map(String)
      .join(" ");
    expect(rendered).toContain(
      "Rascunho, sem validade como documento oficial. O QR Code de verificação é gerado na emissão oficial.",
    );
    expect(rendered).not.toContain("https://gst.example");
    expect(rendered).not.toContain("PT-2026-001");
  });

  it("paginates signatures under the same blue bar with (continuação) and never creates blank pages (25 signatures)", async () => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    applyWinAnsiFallbackToDoc(doc);
    const pageTextCount = new Map<number, number>();
    const drawnHeaders: string[] = [];
    const origText = doc.text.bind(doc);
    doc.text = ((
      text: string | string[],
      x: number,
      y: number,
      options?: unknown,
      transform?: unknown,
    ) => {
      const page = doc.getCurrentPageInfo().pageNumber;
      const lines = Array.isArray(text) ? text.map(String) : [String(text)];
      pageTextCount.set(page, (pageTextCount.get(page) ?? 0) + lines.length);
      drawnHeaders.push(...lines);
      return (origText as (...args: unknown[]) => jsPDF)(
        text,
        x,
        y,
        options,
        transform,
      );
    }) as jsPDF["text"];

    const ctx = createPdfContext(doc, "operational");
    ctx.y = 180;
    (QRCode.toDataURL as jest.Mock).mockResolvedValue(
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    );

    await drawGovernanceClosingBlock(ctx, {
      title: "Autenticidade e verificação",
      code: "DDS-2026-001",
      url: "https://app.sgsseguranca.invalid/validar/DDS-2026-001?token=" + "A".repeat(43),
      signatures: Array.from({ length: 25 }, (_, index) => ({
        label: `Participante ${index + 1}`,
        name: `Assinante Sintético ${index + 1}`,
        role: "Equipe de campo",
        date: "2026-12-22T12:00:00.000Z",
      })),
    });

    const totalPages = doc.getNumberOfPages();
    expect(totalPages).toBeGreaterThanOrEqual(2);
    // Nenhuma página em branco gerada durante a paginação
    for (let page = 1; page <= totalPages; page++) {
      expect(pageTextCount.get(page) ?? 0).toBeGreaterThan(0);
    }
    expect(drawnHeaders).toContain("AUTENTICIDADE E VERIFICAÇÃO (CONTINUAÇÃO)");
  });

  it("mede linhas de assinatura sem sobrepor nome longo na função e preserva proporção de assinatura 5:1", async () => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    applyWinAnsiFallbackToDoc(doc);
    const textDraws: Array<{ text: string; x: number; y: number }> = [];
    const imageDraws: Array<{ x: number; y: number; w: number; h: number }> = [];
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];

    const origText = doc.text.bind(doc);
    doc.text = ((text: string | string[], x: number, y: number, opts?: unknown) => {
      const items = Array.isArray(text) ? text : [String(text)];
      const step = doc.getFontSize() * doc.getLineHeightFactor() * (25.4 / 72);
      items.forEach((line, i) => textDraws.push({ text: String(line), x, y: y + i * step }));
      return (origText as (...args: unknown[]) => jsPDF)(text, x, y, opts);
    }) as jsPDF["text"];

    const origAddImage = doc.addImage.bind(doc);
    doc.addImage = ((...args: unknown[]) => {
      imageDraws.push({
        x: Number(args[2]),
        y: Number(args[3]),
        w: Number(args[4]),
        h: Number(args[5]),
      });
      return origAddImage(...(args as Parameters<typeof doc.addImage>));
    }) as jsPDF["addImage"];

    const origRect = doc.rect.bind(doc);
    doc.rect = ((x: number, y: number, w: number, h: number, style?: string) => {
      rects.push({ x, y, w, h });
      return (origRect as (...args: unknown[]) => jsPDF)(x, y, w, h, style);
    }) as jsPDF["rect"];

    const origGetImgProps = doc.getImageProperties.bind(doc);
    doc.getImageProperties = ((src: unknown) => {
      if (String(src).includes("WIDE5X1")) {
        return { width: 500, height: 100, fileType: "PNG" } as never;
      }
      return origGetImgProps(src as never);
    }) as jsPDF["getImageProperties"];

    const TINY_PNG =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    (QRCode.toDataURL as jest.Mock).mockResolvedValue(TINY_PNG);

    // Mock addImage para imagem sintética 5:1 não decodificada
    doc.addImage = jest.fn((...args: unknown[]) => {
      imageDraws.push({
        x: Number(args[2]),
        y: Number(args[3]),
        w: Number(args[4]),
        h: Number(args[5]),
      });
      return doc;
    }) as unknown as jsPDF["addImage"];

    const ctx = createPdfContext(doc, "operational");
    await drawGovernanceClosingBlock(ctx, {
      title: "Validação e autenticidade",
      code: "RDO-2026-12-A1B2C306",
      url: "https://app.sgsseguranca.invalid/validar/RDO-2026-12-A1B2C306?token=" + "A".repeat(43),
      signatures: [
        {
          label: "RESPONSÁVEL TÉCNICO",
          name: "Alexandre Maximiliano Constâncio de Albuquerque Montenegro Filho Júnior",
          role: "Engenheiro de Segurança do Trabalho Especialista em Espaço Confinado",
          date: "2026-12-22T12:00:00.000Z",
          image: "data:image/png;base64,WIDE5X1",
          signatureType: "drawn",
        },
        {
          label: "APROVADOR",
          name: "Pessoa PIN",
          role: "Aprovador",
          date: "2026-12-22T12:00:00.000Z",
          image: "abcdef01".repeat(8),
          signatureType: "hmac",
        },
        {
          label: "ENCARREGADO",
          name: "Pessoa Aceite",
          date: "2026-12-22T12:00:00.000Z",
          signatureType: "acknowledgement",
        },
        {
          label: "ABERTURA",
          name: "Pessoa CAT",
          date: "2026-12-22T12:00:00.000Z",
          proofMode: "recorded",
        },
        {
          label: "PARTICIPANTE",
          name: "Titular excluído (LGPD)",
          date: "2026-12-22T12:00:00.000Z",
          image: null,
        },
      ],
    });

    // 1. Nome longo não sobrepõe a linha de função/detalhes
    const nameLines = textDraws.filter(
      (d) =>
        d.text.includes("Alexandre") ||
        d.text.includes("Montenegro") ||
        d.text.includes("Albuquerque"),
    );
    const detailLines = textDraws.filter(
      (d) => d.text.includes("Engenheiro") || d.text.includes("22/12/2026"),
    );
    expect(nameLines.length).toBeGreaterThanOrEqual(2);
    expect(detailLines.length).toBeGreaterThan(0);
    const lastNameY = Math.max(...nameLines.map((d) => d.y));
    const firstDetailY = Math.min(...detailLines.map((d) => d.y));
    expect(firstDetailY - lastNameY).toBeGreaterThanOrEqual(2.5);

    // 2. Assinatura 5:1 não foi esticada (mantém proporção ~5:1 dentro de 26 x 9.4)
    const sigImg = imageDraws.find((img) => img.w !== img.h);
    expect(sigImg).toBeDefined();
    expect(sigImg!.w).toBeLessThanOrEqual(26.01);
    expect(sigImg!.h).toBeLessThanOrEqual(9.41);
    expect(sigImg!.w / sigImg!.h).toBeCloseTo(5, 1);

    // 3. Modos de prova corretos e sem repetir o label como função
    const allTexts = textDraws.map((d) => d.text);
    expect(allTexts).toContain("PIN CONFIRMADO");
    expect(allTexts).toContain("ABCDEF01");
    expect(allTexts).toContain("Aceite eletrônico");
    expect(allTexts).toContain("Registrado no SGS");
    expect(allTexts).toContain("Assinatura registrada");
    expect(allTexts.some((t) => t.includes("Aprovador ·"))).toBe(false);

    // 4. Ambos os painéis terminam exatamente na margem da barra de seção
    const rightEdge = ctx.margin + ctx.contentWidth;
    const panelRects = rects.filter((r) => r.h > 30 && Math.abs(r.x + r.w - rightEdge) < 0.2);
    expect(panelRects.length).toBeGreaterThan(0);
  });

  describe("layout real (jsPDF) — linha de status sempre abaixo do link sem sobreposição", () => {
    const TINY_PNG =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const SHORT_TOKEN_43 = "A".repeat(43);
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
            d.x >= headingDraw!.x - 0.5 &&
            d.text !== headingDraw!.text &&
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
              r.h >= 34,
          )
          .sort((a, b) => a.w - b.w)[0];
        expect(cardRect).toBeDefined();
        expect(statusDraw!.y).toBeLessThan(cardRect!.y + cardRect!.h);
      },
    );
  });
});
