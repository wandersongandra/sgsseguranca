import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { Arr } from "@/services/arrsService";
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  createPdfContext,
  drawArrBlueprint,
  drawRdoBlueprint,
  extractCompanyCnpj,
  formatDateTime,
  wrapUrlToWidth,
} from "../index";

type RecordedDraw = {
  lines: string[];
  x: number;
  y: number;
  fontSize: number;
};

function attachDrawRecorder(doc: jsPDF) {
  const draws: RecordedDraw[] = [];
  const origText = doc.text.bind(doc);
  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => {
    const lines = Array.isArray(text) ? text.map(String) : [String(text)];
    draws.push({
      lines,
      x,
      y,
      fontSize: doc.getFontSize(),
    });
    return origText(text as never, x, y, options as never, transform as never);
  }) as typeof doc.text;
  return draws;
}

function joinedText(draws: RecordedDraw[]): string {
  return draws
    .flatMap((d) => d.lines)
    .join(" ")
    .replace(/\s+/g, " ");
}

function assertVerificationFitsAndHasUrl(
  doc: jsPDF,
  draws: RecordedDraw[],
  code: string,
  validationUrl: string,
  boxRightEdge: number,
) {
  const all = joinedText(draws);
  expect(all).toContain(code);
  const compactUrl = validationUrl.replace(/\s+/g, "");
  expect(all.replace(/\s+/g, "")).toContain(compactUrl);

  const verificationDraws = draws.filter((d) =>
    d.lines.some((line) => line.includes(code) || line.includes("https://")),
  );
  expect(verificationDraws.length).toBeGreaterThan(0);

  for (const d of verificationDraws) {
    if (d.x > 150) continue; // right-aligned footer/header
    doc.setFontSize(d.fontSize);
    for (const line of d.lines) {
      if (line.includes("https://")) {
        expect(d.fontSize).toBeGreaterThanOrEqual(6.5);
      }
      const w = doc.getTextWidth(line);
      expect(d.x + w).toBeLessThanOrEqual(boxRightEdge + 0.5);
    }
  }
}

describe("Onda C1 Variante B — T1 por fixture e critérios de aceite (DID, ARR, RDO)", () => {
  const validationBase =
    "https://sgsseguranca.example.com/validar";

  // DDS T1 test moved to backend/src/modules/dds/dds-official-pdf.spec.ts

  // DID T1 test moved to backend/src/modules/dids/did-official-pdf.spec.ts

  it("ARR frontend: renderiza 100% da fixture, hash completo sem reticências e URL legível dentro da caixa", async () => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    applyWinAnsiFallbackToDoc(doc);
    const draws = attachDrawRecorder(doc);
    const ctx = createPdfContext(doc, "operational");

    const code = "ARR-2026-C1-AAAA-BBBB-CCCC";
    const url = `${validationBase}/${code}?module=arr`;
    const arr = {
      id: "arr-c1-001",
      titulo: "ARR Manutenção de Caldeira",
      descricao: "Verificação de válvula de alívio.",
      data: "2026-06-12",
      status: "tratada",
      company_id: "comp-1",
      site_id: "site-1",
      responsavel_id: "user-1",
      frente_trabalho: "Casa de Caldeiras",
      atividade_principal: "Despressurização controlada",
      condicao_observada: "Manômetro com leitura oscilante.",
      risco_identificado: "Liberação súbita de vapor.",
      nivel_risco: "alto",
      probabilidade: "media",
      severidade: "grave",
      controles_imediatos: "Bloqueio de linha e purga completa.",
      acao_recomendada: "Substituir manômetro calibrado.",
      epi_epc_aplicaveis: "Protetor facial, luva térmica e barreira física.",
      observacoes: "Liberado após dupla conferência.",
      final_pdf_hash_sha256: "b".repeat(64),
      pdf_generated_at: "2026-06-12T11:00:00.000Z",
      emitted_by: { nome: "Patrícia Rocha" },
      company: { razao_social: "METALURGICA SINTETICA GAMA SA" },
      site: { nome: "Planta Industrial Sul" },
      responsavel: { nome: "Patrícia Rocha" },
      participants: [{ id: "u1", nome: "Roberto Dias", funcao: "Caldeireiro" }],
    } as unknown as Arr;

    ctx.y = applyInstitutionalDocumentHeader(ctx, {
      title: "ANÁLISE DE RISCO RÁPIDA",
      subtitle: "",
      code,
      codeLabel: "Código",
      date: formatDateTime(arr.data),
      status: arr.status,
      version: "1",
      company: arr.company?.razao_social,
      site: arr.site?.nome,
      logoUrl: null,
    });
    await drawArrBlueprint(ctx, autoTable, arr, code, url);
    applyFooterGovernance(ctx, { code, generatedAt: "12/06/2026 11:05" });

    const text = joinedText(draws);
    expect(text).toContain(`Código: ${code}`);
    expect(text).not.toContain(`Nº ${code}`);
    expect(text).toContain("Despressurização controlada");
    expect(text).toContain("Roberto Dias");
    expect(text.replace(/\s+/g, "")).toContain("b".repeat(64));
    expect(text).not.toContain("...");
    expect(text).not.toContain("…");
    assertVerificationFitsAndHasUrl(doc, draws, code, url, ctx.margin + ctx.contentWidth);
  });

  // RDO T1 test moved to backend/src/modules/rdos/rdo-official-pdf.spec.ts

  // Checklist T1 test moved to backend/src/modules/checklists/checklist-official-pdf.spec.ts

  it("wrapUrlToWidth quebra URLs exclusivamente em '/', '?' ou '&' mantendo o código intacto", () => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    const code = "DDS-2026-12-ABCD1234";
    const url = `https://app.sgsseguranca.com.br/validar/${code}?token=AAAA-BBBB-CCCC-DDDD&module=dds&mode=code`;
    const maxWidth = 52;
    const lines = wrapUrlToWidth(doc, url, maxWidth);

    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe(url);
    expect(lines.some((line) => line.includes(code))).toBe(true);
    for (let i = 0; i < lines.length; i += 1) {
      const currentLine = lines[i] ?? "";
      expect(doc.getTextWidth(currentLine)).toBeLessThanOrEqual(maxWidth + 0.5);
      if (i < lines.length - 1) {
        const nextLine = lines[i + 1] ?? "";
        const endsAtSlash = currentLine.endsWith("/");
        const nextStartsAtQuery =
          nextLine.startsWith("?") || nextLine.startsWith("&");
        expect(endsAtSlash || nextStartsAtQuery).toBe(true);
      }
    }
  });

  it("extrai CNPJ dedicado da razão social", () => {
    expect(
      extractCompanyCnpj("Empresa Teste Ltda · CNPJ 30.261.217/0001-16", undefined),
    ).toBe("30.261.217/0001-16");
  });
});
