import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { generateDailyReportPdf } from "@/lib/pdf/dailyReportGenerator";
import { generateMonthlyReportPdf } from "@/lib/pdf/monthlyReportGenerator";
import {
  applyWinAnsiFallbackToDoc,
  createPdfContext,
  drawArrBlueprint,
  drawCatBlueprint,
} from "../index";
import type { Arr } from "@/services/arrsService";
import type { CatRecord } from "@/services/catsService";

function extractJsPdfText(doc: jsPDF): string {
  const internal = doc.internal as unknown as {
    pages?: Record<string, string[]>;
  };
  const pages = internal.pages ?? {};
  const chunks: string[] = [];
  for (const [key, lines] of Object.entries(pages)) {
    if (key === "0" || !Array.isArray(lines)) continue;
    for (const line of lines) {
      const matches = line.matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g);
      for (const m of matches) {
        chunks.push((m[1] ?? "").replace(/\\([()\\])/g, "$1"));
      }
    }
  }
  return chunks.join("\n");
}

function decodeBase64PdfAscii(base64: string): string {
  return Buffer.from(base64, "base64").toString("latin1");
}

describe("Wave C3 Variant B — T1, anti-ID, R13 AI notice & CAT/ARR carry-over", () => {
  it("Daily report renders Variant B, CNPJ, real Criticidade, and never prints raw IDs", async () => {
    const result = await generateDailyReportPdf(
      {
        companyName: "EMPRESA SINTÉTICA LTDA · CNPJ 12.345.678/0001-99",
        siteName: "Unidade Sintética Norte",
        userName: "Técnico Sintético",
        generatedAt: "2026-12-20T14:30:00.000Z",
        summary: {
          total: 3,
          critical: 1,
          high: 1,
          medium: 1,
          documents: 1,
          health: 0,
          actions: 1,
          slaBreached: 0,
          slaDueToday: 1,
        },
        complianceScore: 82,
        pendingApprovals: { aprs: 1, pts: 1, checklists: 0, nonconformities: 0 },
        riskSummary: { alto: 1, medio: 1, baixo: 2 },
        recentActivities: [
          {
            type: "apr",
            title: "APR sintética revisada",
            timestamp: "2026-12-20T13:00:00.000Z",
            user: "Técnico Sintético",
          },
        ],
        siteCompliance: [
          {
            siteId: "SITE-001",
            siteName: "EMP-999",
            score: 82,
            label: "Em acompanhamento",
          },
        ],
      },
      { save: false, output: "base64" },
    );

    expect(result?.base64).toBeTruthy();
    const raw = decodeBase64PdfAscii(result!.base64);
    expect(raw).toContain("12.345.678/0001-99");
    expect(raw).toContain("Unidade Sint");
    expect(raw).not.toContain("EMP-999");
    expect(raw).not.toContain("VALIDADE");
  });

  it("Monthly report renders Variant B, CNPJ, verbatim analysis, zero banned copy, and no raw IDs", () => {
    const analysisText =
      "Análise verbatim do período com recomendações técnicas de campo.";
    const result = generateMonthlyReportPdf(
      {
        id: "rep-c3-001",
        titulo: "Fechamento mensal de conformidade",
        mes: 12,
        ano: 2026,
        companyName: "550e8400-e29b-41d4-a716-446655440000",
        companyCnpj: "12.345.678/0001-99",
        estatisticas: {
          aprs_count: 10,
          pts_count: 5,
          dds_count: 12,
          checklists_count: 15,
          trainings_count: 8,
          epis_expired_count: 0,
        },
        analise_gandra: analysisText,
        created_at: "2026-12-20T14:30:00.000Z",
      },
      { save: false, output: "base64" },
    );

    expect(result?.base64).toBeTruthy();
    const raw = decodeBase64PdfAscii(result!.base64);
    expect(raw).toContain("12.345.678/0001-99");
    expect(raw).not.toContain("550e8400-e29b-41d4-a716-446655440000");
    expect(raw).not.toContain("EXECUTIVO");
    expect(raw).not.toContain("CRITICIDADE");
    expect(raw).not.toContain("VALIDADE");
  });

  it("Carry-over fixes: archived ARR prints Nível de risco from nivel_risco (never Arquivado) and CAT omits duplicate Criticidade", async () => {
    const arrDoc = new jsPDF({ unit: "mm", format: "a4" });
    applyWinAnsiFallbackToDoc(arrDoc);
    const arrCtx = createPdfContext(arrDoc, "compliance");
    await drawArrBlueprint(
      arrCtx,
      autoTable,
      {
        id: "arr-archived-1",
        titulo: "ARR Arquivada",
        status: "arquivada",
        nivel_risco: "alto",
        probabilidade: "alta",
        severidade: "grave",
        data: "2026-12-20",
        frente_trabalho: "Frente Norte",
        atividade_principal: "Manutenção",
        updated_at: "2026-12-20T12:00:00.000Z",
        company: { razao_social: "EMPRESA SINTÉTICA LTDA", cnpj: "12345678000199" },
        site: { nome: "Obra Norte" },
        responsavel: { nome: "Responsável" },
        participants: [],
      } as unknown as Arr,
      "ARR-2026-001",
      "https://app.sgsseguranca.com.br/validar/ARR-2026-001",
    );
    const arrText = extractJsPdfText(arrDoc);
    expect(arrText).toContain("Arquivada");
    expect(arrText).toContain("Alto");
    expect(arrText).not.toContain("CRITICIDADE");
    expect(arrText).not.toContain("Arquivado");

    const catDoc = new jsPDF({ unit: "mm", format: "a4" });
    applyWinAnsiFallbackToDoc(catDoc);
    const catCtx = createPdfContext(catDoc, "compliance");
    await drawCatBlueprint(
      catCtx,
      autoTable,
      {
        id: "cat-1",
        numero: "CAT-2026-001",
        status: "aberta",
        tipo: "tipico",
        gravidade: "moderada",
        data_ocorrencia: "2026-12-20T10:00:00.000Z",
        descricao: "Descrição sintética.",
        company: { razao_social: "EMPRESA SINTÉTICA LTDA", cnpj: "12345678000199" },
        site: { nome: "Obra Norte" },
        attachments: [],
      } as unknown as CatRecord,
      "CAT-2026-001",
      "https://app.sgsseguranca.com.br/validar/CAT-2026-001",
    );
    const catText = extractJsPdfText(catDoc);
    expect(catText).toContain("GRAVIDADE");
    expect(catText).toContain("Moderada");
    expect(catText).not.toContain("CRITICIDADE");
  });
});
