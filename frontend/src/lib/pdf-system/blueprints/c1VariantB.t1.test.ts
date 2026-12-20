import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { Dds } from "@/services/ddsService";
import type { Did } from "@/services/didsService";
import type { Arr } from "@/services/arrsService";
import type { Rdo } from "@/services/rdosService";
import type { Checklist } from "@/services/checklistsService";
import type { Signature } from "@/services/signaturesService";
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  createPdfContext,
  drawArrBlueprint,
  drawChecklistBlueprint,
  drawDdsBlueprint,
  drawDidBlueprint,
  drawRdoBlueprint,
  extractCompanyCnpj,
  formatChecklistDocumentStatus,
  formatDate,
  formatDateTime,
  resolveCompanyNameWithoutCnpj,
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

describe("Onda C1 Variante B — T1 por fixture e critérios de aceite (DDS, DID, ARR, RDO, Checklist)", () => {
  const validationBase =
    "https://sgsseguranca.example.com/validar";

  it("DDS: renderiza 100% da fixture, sem reticências, código consistente e URL legível dentro da caixa", async () => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    applyWinAnsiFallbackToDoc(doc);
    const draws = attachDrawRecorder(doc);
    const ctx = createPdfContext(doc, "operational");
    ctx.standardLayout = true;

    const code = "DDS-2026-C1-AAAA-BBBB-CCCC";
    const url = `${validationBase}/${code}?module=dds`;
    const dds = {
      id: "dds-c1-001",
      tema: "Bloqueio LOTO e trabalho em altura >= 2m -> verificação ✓",
      conteudo: "Conferência de linha de vida e bloqueio elétrico antes do turno.",
      data: "2026-06-10",
      status: "auditado",
      company_id: "comp-1",
      site_id: "site-1",
      facilitador_id: "user-1",
      version: 2,
      company: {
        razao_social: "INDUSTRIA SINTETICA ALPHA LTDA · CNPJ 12.345.678/0001-90",
        cnpj: "12.345.678/0001-90",
      },
      site: { nome: "Unidade Sintética Norte" },
      facilitador: { nome: "Eng. Marina Alves" },
      participants: [
        { id: "p1", nome: "Carlos Eduardo Silva", funcao: "Eletricista" },
        { id: "p2", nome: "Fernanda Costa", funcao: "Técnica de Campo" },
      ],
      final_pdf_hash_sha256: "a".repeat(64),
      pdf_generated_at: "2026-06-10T10:00:00.000Z",
      emitted_by: { nome: "Eng. Marina Alves" },
    } as unknown as Dds;
    const sigs = [
      {
        user_id: "p1",
        type: "digital",
        signature_data: null,
        user: { nome: "Carlos Eduardo Silva", funcao: "Eletricista" },
        signed_at: "2026-06-10T08:15:00.000Z",
      },
    ] as unknown as Signature[];

    ctx.y = applyInstitutionalDocumentHeader(ctx, {
      title: "DIÁLOGO DIÁRIO DE SEGURANÇA",
      subtitle: "",
      code,
      codeLabel: "Código",
      date: formatDateTime(dds.data),
      status: dds.status,
      version: "2",
      company: resolveCompanyNameWithoutCnpj(
        dds.company?.razao_social,
        "12.345.678/0001-90",
      ),
      site: dds.site?.nome,
      logoUrl: null,
      compactOnRepeat: false,
    });
    await drawDdsBlueprint(ctx, autoTable, dds, sigs, [], code, url);
    applyFooterGovernance(ctx, { code, generatedAt: "10/06/2026 10:00" });

    const text = joinedText(draws);
    expect(text).toContain(`Código: ${code}`);
    expect(text).not.toContain(`Nº ${code}`);
    expect(text).toContain("INDUSTRIA SINTETICA ALPHA LTDA");
    expect(text).not.toContain("INDUSTRIA SINTETICA ALPHA LTDA · CNPJ");
    expect(text).toContain("Eng. Marina Alves");
    expect(text).toContain("Carlos Eduardo Silva");
    expect(text).toContain("Fernanda Costa");
    expect(text.replace(/\s+/g, "")).toContain("a".repeat(64));
    expect(text).not.toContain("...");
    expect(text).not.toContain("…");
    assertVerificationFitsAndHasUrl(doc, draws, code, url, ctx.margin + ctx.contentWidth);
  });

  it("DID: renderiza 100% da fixture, sem reticências, código consistente e URL legível dentro da caixa", async () => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    applyWinAnsiFallbackToDoc(doc);
    const draws = attachDrawRecorder(doc);
    const ctx = createPdfContext(doc, "operational");
    ctx.standardLayout = true;

    const code = "DID-2026-C1-AAAA-BBBB-CCCC";
    const url = `${validationBase}/${code}?module=did`;
    const did = {
      id: "did-c1-001",
      titulo: "Alinhamento Turno Manhã — Montagem Estrutural",
      descricao: "Briefing operacional de abertura de frente.",
      data: "2026-06-11",
      turno: "manha",
      frente_trabalho: "Galpão Logístico 03",
      atividade_principal: "Içamento de vigas metálicas",
      atividades_planejadas: "Inspeção de cintas e posicionamento de guindaste.",
      riscos_operacionais: "Carga suspensa e prensamento.",
      controles_planejados: "Isolamento perimetral e sinaleiro dedicado.",
      epi_epc_aplicaveis: "Capacete, luva de vaqueta, cones e cerquite.",
      observacoes: "Paralisar em caso de vento >= 40 km/h.",
      status: "executado",
      company_id: "comp-1",
      site_id: "site-1",
      responsavel_id: "user-1",
      created_at: "2026-06-11T07:00:00.000Z",
      updated_at: "2026-06-11T07:15:00.000Z",
      company: { razao_social: "CONSTRUTORA SINTETICA BETA LTDA" },
      site: { nome: "Obra Leste" },
      responsavel: { nome: "João Pedro Martins" },
      participants: [{ id: "u1", nome: "Lucas Ferreira", funcao: "Rigger" }],
    } as unknown as Did;

    ctx.y = applyInstitutionalDocumentHeader(ctx, {
      title: "DIÁLOGO DO INÍCIO DO DIA",
      subtitle: "",
      code,
      codeLabel: "Código",
      date: formatDateTime(did.data),
      status: did.status,
      version: "1",
      company: did.company?.razao_social,
      site: did.site?.nome,
      logoUrl: null,
      compactOnRepeat: false,
    });
    await drawDidBlueprint(ctx, autoTable, did, code, url);
    applyFooterGovernance(ctx, { code, generatedAt: "11/06/2026 07:30" });

    const text = joinedText(draws);
    expect(text).toContain(`Código: ${code}`);
    expect(text).not.toContain(`Nº ${code}`);
    expect(text).toContain("CONSTRUTORA SINTETICA BETA LTDA");
    expect(text).toContain("Içamento de vigas metálicas");
    expect(text).toContain("Lucas Ferreira");
    expect(text).not.toContain("...");
    expect(text).not.toContain("…");
    assertVerificationFitsAndHasUrl(doc, draws, code, url, ctx.margin + ctx.contentWidth);
  });

  it("ARR frontend: renderiza 100% da fixture, hash completo sem reticências e URL legível dentro da caixa", async () => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    applyWinAnsiFallbackToDoc(doc);
    const draws = attachDrawRecorder(doc);
    const ctx = createPdfContext(doc, "operational");
    ctx.standardLayout = true;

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
      compactOnRepeat: false,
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

  it("RDO: cabeçalho usa Nº igual ao corpo (rdo.numero), sem reticências e URL legível", async () => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    applyWinAnsiFallbackToDoc(doc);
    const draws = attachDrawRecorder(doc);
    const ctx = createPdfContext(doc, "operational");
    ctx.standardLayout = true;

    const code = "RDO-2026-24-AAAA-BBBB";
    const url = `${validationBase}/${code}`;
    const rdo = {
      id: "rdo-c1-001",
      numero: "RDO-2026-042",
      data: "2026-06-13",
      status: "aprovado",
      version: 1,
      company_id: "comp-1",
      site_id: "site-1",
      responsavel_id: "user-1",
      clima_manha: "ensolarado",
      clima_tarde: "nublado",
      temperatura_min: 18,
      temperatura_max: 27,
      condicao_terreno: "Seco e estável",
      houve_acidente: false,
      houve_paralisacao: false,
      mao_de_obra: [{ funcao: "Pedreiro", quantidade: 4, turno: "Diurno", horas: 8 }],
      equipamentos: [{ nome: "Betoneira 400L", quantidade: 1, horas_trabalhadas: 6, horas_ociosas: 2 }],
      materiais_recebidos: [{ descricao: "Cimento CP-II", unidade: "sc", quantidade: 30, fornecedor: "Fornecedor Delta" }],
      servicos_executados: [{ descricao: "Concretagem de base", percentual_concluido: 100, observacao: "Concluído" }],
      ocorrencias: [],
      observacoes: "Jornada sem desvios.",
      programa_servicos_amanha: "Cura úmida e desforma.",
      company: { razao_social: "OBRAS SINTETICAS DELTA LTDA" },
      site: { nome: "Canteiro Central", cidade: "Campinas", estado: "SP" },
      responsavel: { nome: "Eng. Ricardo Nunes" },
    } as unknown as Rdo;

    ctx.y = applyInstitutionalDocumentHeader(ctx, {
      title: "RELATÓRIO DIÁRIO DE OBRA",
      subtitle: "",
      code: rdo.numero,
      codeLabel: "Número do RDO",
      date: formatDateTime(rdo.data),
      status: rdo.status,
      version: "1",
      company: rdo.company?.razao_social,
      site: rdo.site?.nome,
      logoUrl: null,
      compactOnRepeat: false,
    });
    await drawRdoBlueprint(ctx, autoTable, rdo, [], code, url);
    applyFooterGovernance(ctx, { code, generatedAt: "13/06/2026 18:00" });

    const text = joinedText(draws);
    expect(text).toContain("Nº RDO-2026-042");
    expect(text).not.toContain(`Nº ${code}`);
    expect(text).toContain("Concretagem de base");
    expect(text).toContain("Betoneira 400L");
    expect(text).not.toContain("...");
    expect(text).not.toContain("…");
    assertVerificationFitsAndHasUrl(doc, draws, code, url, ctx.margin + ctx.contentWidth);
  });

  it("Checklist frontend: renderiza 100% da fixture, tabelas full-width, sem reticências e URL legível", async () => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    applyWinAnsiFallbackToDoc(doc);
    const draws = attachDrawRecorder(doc);
    const ctx = createPdfContext(doc, "operational");
    ctx.standardLayout = true;

    const code = "CHK-2026-C1-AAAA-BBBB-CCCC";
    const url = `${validationBase}/${code}`;
    const checklist = {
      id: "chk-c1-001",
      titulo: "Checklist de Inspeção PEMT",
      descricao: "Verificação pré-operacional de plataforma elevatória.",
      categoria: "Equipamentos",
      periodicidade: "Diário",
      equipamento: "PEMT Tesoura 12m",
      data: "2026-06-14",
      status: "Conforme",
      company_id: "comp-1",
      site_id: "site-1",
      inspetor_id: "user-1",
      company: { razao_social: "SERVICOS SINTETICOS EPSILON LTDA" },
      site: { nome: "Unidade Oeste" },
      inspetor: { nome: "Juliana Mendes" },
      topicos: [
        {
          titulo: "Sistemas de segurança",
          itens: [
            {
              ordem_item: 1,
              item: "Botão de emergência operacional?",
              tipo_resposta: "sim_nao",
              status: "sim",
              observacao: "Testado em solo e no cesto.",
            },
          ],
        },
      ],
    } as unknown as Checklist;

    ctx.y = applyInstitutionalDocumentHeader(ctx, {
      title: "CHECKLIST DE INSPEÇÃO",
      subtitle: "",
      code,
      codeLabel: "Código",
      date: formatDateTime(checklist.data),
      status: checklist.status,
      version: "1",
      company: checklist.company?.razao_social,
      site: checklist.site?.nome,
      logoUrl: null,
      compactOnRepeat: false,
    });
    await drawChecklistBlueprint(ctx, autoTable, checklist, [], code, url);
    applyFooterGovernance(ctx, { code, generatedAt: "14/06/2026 09:00" });

    const text = joinedText(draws);
    expect(text).toContain(`Código: ${code}`);
    expect(text).not.toContain(`Nº ${code}`);
    expect(text).toContain("Botão de emergência operacional?");
    expect(text).toContain("Juliana Mendes");
    expect(text).not.toContain("...");
    expect(text).not.toContain("…");
    assertVerificationFitsAndHasUrl(doc, draws, code, url, ctx.margin + ctx.contentWidth);
  });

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

  it("preserva CNPJ dedicado, Criticidade, Validade, rótulos acentuados e Data sem 00:00:00 nos documentos C1", async () => {
    expect(
      extractCompanyCnpj("Empresa Teste Ltda · CNPJ 30.261.217/0001-16", undefined),
    ).toBe("30.261.217/0001-16");
    expect(formatChecklistDocumentStatus("Nao Conforme")).toBe("Não Conforme");

    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    applyWinAnsiFallbackToDoc(doc);
    const draws = attachDrawRecorder(doc);
    const ctx = createPdfContext(doc, "operational");
    ctx.standardLayout = true;
    const code = "CHK-2026-NC-001";
    const url = `https://app.sgsseguranca.com.br/validar/${code}?token=AAAA-BBBB-CCCC-DDDD`;
    const checklist = {
      id: "chk-nc-1",
      titulo: "Checklist de Conformidade",
      descricao: "Verificação com pendência.",
      categoria: "Segurança",
      periodicidade: "Diário",
      data: "2026-12-20",
      status: "Nao Conforme",
      company_id: "comp-1",
      site_id: "site-1",
      inspetor_id: "user-1",
      company: { razao_social: "EMPRESA TESTE LTDA · CNPJ 30.261.217/0001-16" },
      site: { nome: "Unidade Sul" },
      inspetor: { nome: "Carlos Souza" },
      topicos: [
        {
          titulo: "Bloqueio",
          itens: [
            {
              ordem_item: 1,
              item: "Cadeado aplicado?",
              tipo_resposta: "sim_nao",
              status: "nao",
              observacao: "Ausente.",
            },
          ],
        },
      ],
    } as unknown as Checklist;

    ctx.y = applyInstitutionalDocumentHeader(ctx, {
      title: "CHECKLIST DE INSPEÇÃO",
      subtitle: "",
      code,
      codeLabel: "Código",
      date: formatDate(checklist.data),
      dateLabel: "Data",
      status: formatChecklistDocumentStatus(checklist.status),
      version: "1",
      company: "EMPRESA TESTE LTDA",
      site: checklist.site?.nome,
      logoUrl: null,
      compactOnRepeat: false,
    });
    await drawChecklistBlueprint(ctx, autoTable, checklist, [], code, url);

    const text = joinedText(draws);
    expect(text).toContain("CNPJ");
    expect(text).toContain("30.261.217/0001-16");
    expect(text).toContain("CRITICIDADE");
    expect(text).toContain("Alta");
    expect(text).not.toContain("VALIDADE");
    expect(text).toContain("20/12/2026");
    expect(text).toContain("Data: 20/12/2026");
    expect(text).not.toContain("00:00:00");
    expect(text).toContain("Não Conforme");
    expect(text).not.toContain("Nao Conforme");
  });
});
