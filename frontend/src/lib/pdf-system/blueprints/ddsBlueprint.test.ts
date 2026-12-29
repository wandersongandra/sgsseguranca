import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { Dds } from "@/services/ddsService";
import type { Signature } from "@/services/signaturesService";
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  createPdfContext,
} from "../index";
import { drawDdsBlueprint } from "./ddsBlueprint";

// PNG 50x10 (proporção 5:1) sintético em base64 para validar preservação de proporção
const WIDE_SIGNATURE_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADIAAAAKCAIAAAB5dJomAAAAI0lEQVR4nGP4PygBw0A7ADsYdRYpYNRZpIBRZ5ECRp1FCgAAlEvWcDfvsVIAAAAASUVORK5CYII=";

type RecordedAutoTableCall = {
  head?: unknown[][];
  body?: unknown[][];
  tableWidth?: unknown;
  styles?: Record<string, unknown>;
  columnStyles?: Record<string, { cellWidth?: number }>;
  didParseCell?: (data: unknown) => void;
  didDrawCell?: (data: unknown) => void;
};

function createTestDoc() {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  applyWinAnsiFallbackToDoc(doc);
  const texts: Array<{ page: number; text: string; color: string }> = [];
  const images: Array<{ x: number; y: number; w: number; h: number }> = [];
  const tableCalls: RecordedAutoTableCall[] = [];

  const origText = doc.text.bind(doc);
  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => {
    const joined = Array.isArray(text) ? text.join(" ") : String(text);
    texts.push({
      page: doc.getCurrentPageInfo().pageNumber,
      text: joined,
      color: doc.getTextColor(),
    });
    return (origText as (...args: unknown[]) => jsPDF)(
      text,
      x,
      y,
      options,
      transform,
    );
  }) as jsPDF["text"];

  const origAddImage = doc.addImage.bind(doc);
  doc.addImage = ((...args: unknown[]) => {
    const x = Number(args[2] ?? 0);
    const y = Number(args[3] ?? 0);
    const w = Number(args[4] ?? 0);
    const h = Number(args[5] ?? 0);
    images.push({ x, y, w, h });
    return (origAddImage as (...a: unknown[]) => jsPDF)(...args);
  }) as jsPDF["addImage"];

  const spyAutoTable = ((d: jsPDF, opts: Record<string, unknown>) => {
    tableCalls.push(opts as RecordedAutoTableCall);
    return autoTable(d, opts as never);
  }) as typeof autoTable;

  return { doc, texts, images, tableCalls, spyAutoTable };
}

function buildApprovalFlow(): NonNullable<Dds["approval_flow"]> {
  return {
    ddsId: "dds-1",
    companyId: "company-1",
    activeCycle: 1,
    status: "approved",
    currentStep: null,
    steps: [
      {
        level_order: 1,
        title: "Conferência técnica SST",
        approver_role: "Técnico de Segurança do Trabalho (TST)",
        status: "approved",
        pending_record_id: null,
        decided_by_user_id: "user-tst",
        decided_at: "2026-03-16T12:00:00.000Z",
        decision_reason: "Validado.",
        event_hash: "b".repeat(64),
        actor_signature_id: "sig-app-1",
        actor_signature_hash: "c".repeat(64),
        actor_signature_signed_at: "2026-03-16T12:00:00.000Z",
        actor_signature_timestamp_authority: "authority-1",
      },
      {
        level_order: 2,
        title: "Aprovação da engenharia",
        approver_role: "Engenheiro de Segurança",
        status: "pending",
        pending_record_id: "rec-2",
        decided_by_user_id: null,
        decided_at: null,
        decision_reason: null,
        event_hash: null,
        actor_signature_id: null,
        actor_signature_hash: null,
        actor_signature_signed_at: null,
        actor_signature_timestamp_authority: null,
      },
    ],
    events: [
      {
        id: "approval-1",
        company_id: "company-1",
        dds_id: "dds-1",
        cycle: 1,
        level_order: 1,
        title: "Conferência técnica SST",
        approver_role: "Técnico de Segurança do Trabalho (TST)",
        action: "approved",
        actor_user_id: "user-tst",
        actor: { nome: "Maria Técnica" },
        decision_reason: "Validado.",
        decided_ip: "10.10.10.10",
        event_at: "2026-03-16T12:00:00.000Z",
        previous_event_hash: null,
        event_hash: "b".repeat(64),
        actor_signature_id: "sig-app-1",
        actor_signature_hash: "c".repeat(64),
        actor_signature_signed_at: "2026-03-16T12:00:00.000Z",
        actor_signature_timestamp_authority: "authority-1",
      },
    ],
  };
}

describe("drawDdsBlueprint (PR 5 seção 3)", () => {
  it("3.1/3.2: usa títulos Tema, Conteúdo, Identificação, remove rastreabilidade e substitui aprovações por tabela única dentro da largura da página", async () => {
    const { doc, texts, tableCalls, spyAutoTable } = createTestDoc();
    const ctx = createPdfContext(doc, "operational");

    const dds = {
      id: "dds-1",
      tema: "Bloqueio LOTO em painéis de média tensão",
      conteudo: "Conferência de ausência de tensão e cadeado individual.",
      data: "2026-03-16",
      status: "auditado",
      version: 2,
      is_modelo: false,
      created_at: "2026-03-16T10:00:00.000Z",
      updated_at: "2026-03-16T11:00:00.000Z",
      company_id: "company-1",
      site_id: "site-1",
      facilitador_id: "user-fac",
      company: {
        razao_social: "Empresa Sintética Ltda",
        cnpj: "12.345.678/0001-90",
      },
      site: { nome: "Obra Central" },
      facilitador: { nome: "Maria Facilitadora" },
      participants: [{ id: "p-1", nome: "João Operador", funcao: "Operador" }],
      final_pdf_hash_sha256: "a".repeat(64),
      pdf_generated_at: "2026-03-16T13:00:00.000Z",
      emitted_by: { nome: "Técnico SST" },
      emitted_ip: "10.10.10.10",
      approval_flow: buildApprovalFlow(),
    } as unknown as Dds;

    await drawDdsBlueprint(
      ctx,
      spyAutoTable as never,
      dds,
      [],
      [],
      "DDS-2026-0001",
      "https://app.sgsseguranca.invalid/validar/DDS-2026-0001?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    );

    const allText = texts.map((t) => t.text).join("\n");
    expect(allText).toContain("TEMA");
    expect(allText).not.toContain("TEMA COMPLETO DO DDS");
    expect(allText).toContain("CONTEÚDO");
    expect(allText).not.toContain("CONTEÚDO DO DDS");
    expect(allText).toContain("IDENTIFICAÇÃO");
    expect(allText).not.toContain("IDENTIFICAÇÃO E CONTEXTO DOCUMENTAL");
    expect(allText).not.toContain("MODELO REUTILIZÁVEL");
    expect(allText).not.toContain("CRIADO EM");
    expect(allText).not.toContain("ÚLTIMA ATUALIZAÇÃO");
    expect(allText).not.toContain("RASTREABILIDADE DO PDF FINAL");
    expect(allText).not.toContain("FLUXO DE APROVAÇÃO RASTREÁVEL");
    expect(allText).not.toContain("ETAPAS DE APROVAÇÃO");
    expect(allText).not.toContain("HISTÓRICO TÉCNICO DE APROVAÇÃO");
    expect(allText).toContain("APROVAÇÕES");

    // Tabela única de aprovações: colunas exatas e soma de larguras <= ctx.contentWidth (180 mm)
    const approvalTable = tableCalls.find(
      (call) =>
        Array.isArray(call.head?.[0]) &&
        call.head[0].includes("Etapa") &&
        call.head[0].includes("Responsável"),
    );
    expect(approvalTable).toBeDefined();
    expect(approvalTable?.head?.[0]).toEqual([
      "Etapa",
      "Perfil",
      "Status",
      "Responsável",
      "Data e hora",
      "Assinatura",
    ]);
    const colWidths = Object.values(approvalTable?.columnStyles ?? {}).map(
      (s) => s.cellWidth ?? 0,
    );
    expect(colWidths).toEqual([36, 42, 20, 28, 28, 26]);
    const totalWidth = colWidths.reduce((sum, w) => sum + w, 0);
    expect(totalWidth).toBeLessThanOrEqual(ctx.contentWidth);
    expect(approvalTable?.body).toEqual([
      [
        "Conferência técnica SST",
        "Técnico de Segurança do Trabalho (TST)",
        "Aprovado",
        "Maria Técnica",
        "16/03/2026 09:00",
        "PIN confirmado",
      ],
      [
        "Aprovação da engenharia",
        "Engenheiro de Segurança",
        "Pendente",
        "-",
        "-",
        "-",
      ],
    ]);

    // Nenhuma tabela gerada pelo DDS pode exceder ctx.contentWidth
    for (const call of tableCalls) {
      const widths = Object.values(call.columnStyles ?? {}).map(
        (s) => s.cellWidth ?? 0,
      );
      if (widths.length > 0) {
        expect(widths.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(
          ctx.contentWidth + 0.01,
        );
      }
    }
  });

  it("3.3/3.4: Lista de presença inline (imagem proporcional, PIN, aceite, LGPD, Não assinou) e bloco final apenas com signatários fora da lista", async () => {
    const { doc, texts, images, tableCalls, spyAutoTable } = createTestDoc();
    const ctx = createPdfContext(doc, "operational");

    const dds = {
      id: "dds-2",
      tema: "Trabalho em altura",
      conteudo: "Uso obrigatório de cinto paraquedista.",
      data: "2026-03-16",
      status: "publicado",
      company_id: "company-1",
      site_id: "site-1",
      facilitador_id: "fac-1",
      company: { razao_social: "Empresa Sintética Ltda" },
      site: { nome: "Obra Norte" },
      facilitador: { nome: "Eng. Facilitador Externo" },
      participants: [
        { id: "p-drawn", nome: "Ana Desenho", funcao: "Eletricista" },
        { id: "p-pin", nome: "Bruno PIN", funcao: "Mecânico" },
        { id: "p-ack", nome: "Carla Aceite", funcao: "Técnica" },
        { id: "p-lgpd", nome: "Titular excluído (LGPD)", funcao: "Auxiliar" },
        { id: "p-nosig", nome: "Diego Sem Assinatura", funcao: "Montador" },
      ],
    } as unknown as Dds;

    const signatures = [
      {
        id: "s-1",
        user_id: "p-drawn",
        type: "drawn",
        signature_data: WIDE_SIGNATURE_PNG,
        user: { nome: "Ana Desenho", funcao: "Eletricista" },
        signed_at: "2026-03-16T11:00:00.000Z",
      },
      {
        id: "s-2",
        user_id: "p-pin",
        type: "hmac",
        signature_data: "d".repeat(64),
        signature_hash: "d".repeat(64),
        user: { nome: "Bruno PIN", funcao: "Mecânico" },
        signed_at: "2026-03-16T11:05:00.000Z",
      },
      {
        id: "s-3",
        user_id: "p-ack",
        type: "acknowledgement",
        signature_data: null,
        user: { nome: "Carla Aceite", funcao: "Técnica" },
        signed_at: "2026-03-16T11:10:00.000Z",
      },
      {
        id: "s-4",
        user_id: "p-lgpd",
        type: "drawn",
        signature_data: null,
        user: { nome: "Titular excluído (LGPD)", funcao: "Auxiliar" },
        signed_at: "2026-03-16T11:15:00.000Z",
      },
      {
        id: "s-fac",
        user_id: "fac-1",
        type: "hmac",
        signature_data: "e".repeat(64),
        signature_hash: "e".repeat(64),
        user: { nome: "Eng. Facilitador Externo", funcao: "Engenheiro SST" },
        signed_at: "2026-03-16T11:20:00.000Z",
      },
    ] as unknown as Signature[];

    await drawDdsBlueprint(
      ctx,
      spyAutoTable as never,
      dds,
      signatures,
      [],
      "DDS-2026-0002",
      "https://app.sgsseguranca.invalid/validar/DDS-2026-0002?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    );

    const attendanceTable = tableCalls.find(
      (call) =>
        Array.isArray(call.head?.[0]) && call.head[0].includes("Assinatura"),
    );
    expect(attendanceTable).toBeDefined();
    expect(attendanceTable?.head?.[0]).toEqual([
      "#",
      "Nome",
      "Função",
      "Assinatura",
      "Data e hora",
    ]);
    const widths = Object.values(attendanceTable?.columnStyles ?? {}).map(
      (s) => s.cellWidth ?? 0,
    );
    expect(widths).toEqual([10, 64, 44, 34, 28]);
    expect(attendanceTable?.styles?.minCellHeight).toBeGreaterThanOrEqual(8.6);
    expect(attendanceTable?.styles?.valign).toBe("middle");

    expect(attendanceTable?.body).toEqual([
      [1, "Ana Desenho", "Eletricista", "", "16/03/2026 08:00"],
      [2, "Bruno PIN", "Mecânico", "PIN confirmado", "16/03/2026 08:05"],
      [3, "Carla Aceite", "Técnica", "Aceite eletrônico", "16/03/2026 08:10"],
      [
        4,
        "Titular excluído (LGPD)",
        "Auxiliar",
        "Assinatura registrada",
        "16/03/2026 08:15",
      ],
      [5, "Diego Sem Assinatura", "Montador", "Não assinou", "-"],
    ]);

    // Imagem da assinatura inline preserva proporção 5:1 dentro de 28x7 mm (exclui QR quadrado 23x23)
    const sigImages = images.filter(
      (img) => !(Math.abs(img.w - 23) < 0.5 && Math.abs(img.h - 23) < 0.5),
    );
    expect(sigImages.length).toBe(1);
    const sigImg = sigImages[0]!;
    expect(sigImg.w).toBeLessThanOrEqual(28.01);
    expect(sigImg.h).toBeLessThanOrEqual(7.01);
    expect(sigImg.w / sigImg.h).toBeCloseTo(5, 1);

    // "Não assinou" desenhado em vermelho (theme.tone.danger)
    const notSignedDraw = texts.find((t) => t.text.includes("Não assinou"));
    expect(notSignedDraw).toBeDefined();
    expect(notSignedDraw?.color.toLowerCase()).toBe("#b81c1c");

    // Bloco de fechamento lista apenas o facilitador (fora da lista de presença), não os participantes
    const allText = texts.map((t) => t.text).join("\n");
    expect(allText).toContain("LISTA DE PRESENÇA (5)");
    expect(allText).toContain("RESPONSABILIDADES E ASSINATURAS");
    expect(allText).toContain("FACILITADOR");
    expect(allText).toContain("Eng. Facilitador Externo");
    // Os 5 participantes aparecem uma única vez (na lista de presença, não duplicados no fechamento)
    expect(texts.filter((t) => t.text.includes("Ana Desenho")).length).toBe(1);
    expect(texts.filter((t) => t.text.includes("Bruno PIN")).length).toBe(1);
  });

  it("3.3: quando ninguém assinou, Lista de presença exibe apenas #, Nome e Função", async () => {
    const { doc, tableCalls, spyAutoTable } = createTestDoc();
    const ctx = createPdfContext(doc, "operational");

    const dds = {
      id: "dds-3",
      tema: "DDS rascunho",
      conteudo: "Conteúdo inicial.",
      data: "2026-03-16",
      status: "rascunho",
      company_id: "company-1",
      site_id: "site-1",
      facilitador_id: "fac-1",
      company: { razao_social: "Empresa Sintética Ltda" },
      site: { nome: "Obra Sul" },
      facilitador: { nome: "Facilitador" },
      participants: [
        { id: "p-1", nome: "Participante 1", funcao: "Operador" },
        { id: "p-2", nome: "Participante 2", funcao: "Técnico" },
      ],
    } as unknown as Dds;

    await drawDdsBlueprint(
      ctx,
      spyAutoTable as never,
      dds,
      [],
      [],
      "DDS-2026-0003",
      "",
    );

    const attendanceTable = tableCalls.find(
      (call) => Array.isArray(call.head?.[0]) && call.head[0][0] === "#",
    );
    expect(attendanceTable?.head?.[0]).toEqual(["#", "Nome", "Função"]);
    expect(attendanceTable?.body).toEqual([
      [1, "Participante 1", "Operador"],
      [2, "Participante 2", "Técnico"],
    ]);
  });

  it("8.2: DDS com equipe grande (25 pessoas, nome/função longos, 2 aprovações) cabe em 2 páginas", async () => {
    const { doc, spyAutoTable } = createTestDoc();
    const ctx = createPdfContext(doc, "operational");

    const participants = Array.from({ length: 25 }, (_, i) => ({
      id: `p-${i + 1}`,
      nome:
        i === 0
          ? "Alexsandro Maximiliano Figueiredo de Albuquerque Cavalcanti Junior"
          : `Colaborador Sintético ${String(i + 1).padStart(2, "0")}`,
      funcao:
        i === 0
          ? "Técnico Especialista em Manutenção Elétrica de Subestações Industriais"
          : "Eletricista Industrial",
    }));

    const signatures = participants.slice(0, 22).map((p, idx) => ({
      id: `sig-${idx + 1}`,
      user_id: p.id,
      type: idx % 3 === 0 ? "hmac" : idx % 3 === 1 ? "drawn" : "acknowledgement",
      signature_data:
        idx % 3 === 0
          ? "f".repeat(64)
          : idx % 3 === 1
            ? WIDE_SIGNATURE_PNG
            : null,
      signature_hash: idx % 3 === 0 ? "f".repeat(64) : null,
      user: { nome: p.nome, funcao: p.funcao },
      signed_at: "2026-03-16T11:00:00.000Z",
    }));

    const dds = {
      id: "dds-large",
      tema: "Bloqueio de energias perigosas e trabalho em equipe de grande porte",
      conteudo:
        "Revisão das etapas de bloqueio, etiquetagem, teste de energia zero e conferência coletiva de EPIs.",
      data: "2026-03-16",
      status: "auditado",
      company_id: "company-1",
      site_id: "site-1",
      facilitador_id: "fac-1",
      company: {
        razao_social: "Empresa Sintética Ltda",
        cnpj: "12.345.678/0001-90",
      },
      site: { nome: "Unidade Industrial Norte" },
      facilitador: { nome: "Eng. Facilitador" },
      participants,
      approval_flow: buildApprovalFlow(),
    } as unknown as Dds;

    ctx.y = applyInstitutionalDocumentHeader(ctx, {
      title: "DIÁLOGO DIÁRIO DE SEGURANÇA",
      subtitle: "",
      code: "DDS-2026-LARGE",
      codeLabel: "Código",
      date: "16/03/2026",
      dateLabel: "Data",
      status: "Auditado",
      version: "1",
      company: "Empresa Sintética Ltda",
      site: "Unidade Industrial Norte",
    });

    await drawDdsBlueprint(
      ctx,
      spyAutoTable as never,
      dds,
      signatures as unknown as Signature[],
      [],
      "DDS-2026-LARGE",
      "https://app.sgsseguranca.invalid/validar/DDS-2026-LARGE?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    );
    applyFooterGovernance(ctx, {
      code: "DDS-2026-LARGE",
      generatedAt: "16/03/2026 09:00",
    });

    expect(doc.getNumberOfPages()).toBe(2);
  });

  it("traduz códigos de perfil aprovador (SUPER_ADMIN) no fluxo do DDS", async () => {
    const { doc, spyAutoTable, tableCalls } = createTestDoc();
    const ctx = createPdfContext(doc, "operational");
    const flow = buildApprovalFlow();
    flow.steps[0] = {
      ...flow.steps[0]!,
      approver_role: "SUPER_ADMIN",
    };

    const dds = {
      id: "dds-role",
      tema: "DDS Perfil",
      conteudo: "Conteúdo",
      data: "2026-03-16T08:00:00.000Z",
      status: "auditado",
      company_id: "company-1",
      site_id: "site-1",
      facilitador_id: "fac-1",
      company: { razao_social: "Empresa Teste" },
      site: { nome: "Obra Centro" },
      facilitador: { nome: "Maria" },
      participants: [],
      approval_flow: flow,
    } as unknown as Dds;

    await drawDdsBlueprint(ctx, spyAutoTable as never, dds, [], [], "DDS-ROLE", "");

    const approvalTable = tableCalls.find(
      (call: RecordedAutoTableCall) =>
        Array.isArray(call.head?.[0]) && call.head[0].includes("Perfil"),
    );
    expect(approvalTable?.body?.[0]?.[1]).toBe("Super Administrador");
  });
});
