import { drawParticipantTable } from "./participantTable";
import { drawSemanticTable } from "../components/SemanticTable";
import { baseTone, spacing, typography } from "../tokens/visualTokens";
import type { PdfContext } from "../core/types";

jest.mock("../components/SemanticTable", () => ({
  drawSemanticTable: jest.fn(),
}));

describe("drawParticipantTable", () => {
  it("keeps signature state while using the restrained editorial palette", () => {
    const ctx: PdfContext = {
      doc: {} as PdfContext["doc"],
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
    const signedUserIds = new Set(["user-1"]);

    drawParticipantTable(
      ctx,
      jest.fn() as never,
      "Participantes (2)",
      [
        { name: "Pessoa Sintética 1", role: "Operador", userId: "user-1" },
        { name: "Pessoa Sintética 2", role: "Supervisora", userId: "user-2" },
      ],
      signedUserIds,
      "editorial",
    );

    expect(drawSemanticTable).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({
        tone: "default",
        semanticRules: false,
        head: [["#", "Nome", "Função", "Assinou"]],
        body: [
          [1, "Pessoa Sintética 1", "Operador", "Sim"],
          [2, "Pessoa Sintética 2", "Supervisora", "Não"],
        ],
        overrides: expect.objectContaining({
          headStyles: expect.objectContaining({
            fillColor: baseTone.surfaceMuted,
            textColor: baseTone.textPrimary,
          }),
        }),
      }),
    );
  });
});
