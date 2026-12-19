import { drawEditorialSection } from "./EditorialSection";
import { baseTone, spacing, typography } from "../tokens/visualTokens";
import type { PdfContext } from "../core/types";

function createContext() {
  const doc = {
    splitTextToSize: jest.fn((value: string) => [value]),
    setFont: jest.fn(),
    setFontSize: jest.fn(),
    setTextColor: jest.fn(),
    setDrawColor: jest.fn(),
    setLineWidth: jest.fn(),
    text: jest.fn(),
    line: jest.fn(),
  };
  const ctx: PdfContext = {
    doc: doc as unknown as PdfContext["doc"],
    pageWidth: 210,
    pageHeight: 297,
    margin: 15,
    contentWidth: 180,
    y: 24,
    theme: {
      variant: "operational",
      tone: baseTone,
      typography,
      spacing,
    },
  };
  return { ctx, doc };
}

describe("drawEditorialSection", () => {
  it("renders a plain heading, rule, and body without a card", () => {
    const { ctx, doc } = createContext();

    drawEditorialSection(ctx, {
      title: "Orientação de segurança",
      content: "Isolar a área e inspecionar os equipamentos antes do uso.",
    });

    expect(doc.text).toHaveBeenNthCalledWith(
      1,
      "Orientação de segurança",
      15,
      29.2,
    );
    expect(doc.text).toHaveBeenNthCalledWith(
      2,
      ["Isolar a área e inspecionar os equipamentos antes do uso."],
      15,
      37,
    );
    expect(doc.line).toHaveBeenCalledTimes(1);
  });

  it("omits empty content", () => {
    const { ctx, doc } = createContext();

    drawEditorialSection(ctx, { title: "Orientação de segurança", content: " " });

    expect(doc.text).not.toHaveBeenCalled();
  });
});
