import { jsPDF } from "jspdf";
import autoTableReal from "jspdf-autotable";
import { drawSemanticTable } from "./SemanticTable";
import { baseTone, spacing, typography } from "../tokens/visualTokens";
import type { AutoTableFn, PdfContext } from "../core/types";

function createMockContext(): {
  ctx: PdfContext;
  doc: {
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
    lastAutoTable?: { finalY?: number };
  };
  autoTable: jest.Mock;
} {
  const doc = {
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
    lastAutoTable: undefined as { finalY?: number } | undefined,
  };

  const autoTable = jest.fn((targetDoc: typeof doc, options: { startY?: number }) => {
    targetDoc.lastAutoTable = { finalY: (options.startY || 0) + 18 };
  });

  return {
    doc,
    autoTable,
    ctx: {
      doc: doc as unknown as PdfContext["doc"],
      pageWidth: 210,
      pageHeight: 297,
      margin: 16,
      contentWidth: 178,
      y: 252,
      theme: {
        variant: "operational",
        tone: baseTone,
        typography,
        spacing,
      },
    },
  };
}

describe("drawSemanticTable", () => {
  it("abre nova pagina antes do titulo quando nao ha espaco para cabecalho e primeira linha", () => {
    const { ctx, doc, autoTable } = createMockContext();

    drawSemanticTable(ctx, {
      title: "Tabela critica",
      head: [["Coluna A", "Status"]],
      body: [["Texto importante", "Conforme"]],
      autoTable: autoTable as unknown as AutoTableFn,
    });

    expect(doc.addPage).toHaveBeenCalled();
    expect(autoTable).toHaveBeenCalled();
    expect(ctx.y).toBeGreaterThanOrEqual(22);
  });

  it("mantém token de 120 caracteres dentro da célula sem inserir espaços e evita quebra de linha no meio (jsPDF real)", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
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
    const token120 = `https://app.sgsseguranca.invalid/validar/CHK-2026-001?token=${"A".repeat(60)}`;
    expect(token120.length).toBeGreaterThanOrEqual(120);

    const capturedCellLines: string[] = [];
    const autoTableSpy = jest.fn((targetDoc: PdfContext["doc"], opts: Record<string, unknown>) => {
      expect(opts.rowPageBreak).toBe("avoid");
      autoTableReal(targetDoc as never, {
        ...opts,
        didDrawCell: (data: {
          section: string;
          column: { index: number };
          cell: { text: string[] };
        }) => {
          if (data.section === "body" && data.column.index === 0) {
            capturedCellLines.push(...data.cell.text);
          }
        },
      } as never);
    });

    drawSemanticTable(ctx, {
      title: "Tabela de controle",
      head: [["Link", "Status"]],
      body: [[token120, "Ativo"]],
      autoTable: autoTableSpy as unknown as AutoTableFn,
      overrides: { columnStyles: { 0: { cellWidth: 60 }, 1: { cellWidth: 120 } } },
    });

    expect(capturedCellLines.length).toBeGreaterThan(1);
    expect(capturedCellLines.join("")).toBe(token120);
    expect(capturedCellLines.some((line) => line.includes(" "))).toBe(false);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.2);
    for (const line of capturedCellLines) {
      expect(doc.getTextWidth(line)).toBeLessThanOrEqual(60);
    }
  });

  it("repete o titulo com sufixo de continuacao em pagina adicional da tabela", () => {
    const { ctx, doc } = createMockContext();
    const autoTable = jest.fn(
      (
        targetDoc: typeof doc,
        options: {
          willDrawPage?: (data: { pageNumber?: number }) => void;
          startY?: number;
        },
      ) => {
        options.willDrawPage?.({ pageNumber: 2 });
        targetDoc.lastAutoTable = { finalY: (options.startY || 0) + 18 };
      },
    );

    drawSemanticTable(ctx, {
      title: "Tabela de risco",
      head: [["Controle"]],
      body: [["Texto"]],
      autoTable: autoTable as unknown as AutoTableFn,
    });

    expect(doc.text).toHaveBeenCalledWith(
      "TABELA DE RISCO (CONTINUAÇÃO)",
      expect.any(Number),
      expect.any(Number),
    );
  });
});
