import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  createPdfContext,
} from "../index";
import {
  applyWinAnsiFallbackToDoc,
  formatDate,
  formatDateTime,
  resolveCompanyNameWithoutCnpj,
} from "../core/format";
import { drawMetadataGrid } from "../components";
import { drawTrainingBlueprint } from "./trainingBlueprint";
import { drawCatBlueprint } from "./catBlueprint";
import { drawAuditBlueprint } from "./auditBlueprint";
import { drawDossierBlueprint } from "./dossierBlueprint";

function createRecordingDoc() {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  applyWinAnsiFallbackToDoc(doc);
  const calls: Array<{ page: number; text: string; y: number }> = [];
  const origText = doc.text.bind(doc);
  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => {
    const joined = Array.isArray(text) ? text.join(" ") : String(text);
    const pageInfo = doc.getCurrentPageInfo();
    calls.push({ page: pageInfo.pageNumber, text: joined, y });
    return (origText as (...args: unknown[]) => jsPDF)(
      text,
      x,
      y,
      options,
      transform,
    );
  }) as jsPDF["text"];
  return { doc, calls };
}

function allPrintedText(calls: Array<{ text: string }>): string {
  return calls.map((c) => c.text).join("\n");
}

describe("Wave C2 Variant B — T1 content, accents, CNPJ, parity & no-widow-rows", () => {
  it("Training Certificate prints all NR-1 1.7.1.1 fields, absolute validity date and removes Restante column", async () => {
    const { doc, calls } = createRecordingDoc();
    const ctx = createPdfContext(doc, "training");

    const expiry = "2027-01-11T12:00:00.000Z";
    const completion = "2026-12-12T12:00:00.000Z";
    const training = {
      id: "trn-c2-001",
      nome: "NR-35 Trabalho em Altura",
      nr_codigo: "NR-35",
      carga_horaria: 8,
      obrigatorio_para_funcao: true,
      bloqueia_operacao_quando_vencido: true,
      data_conclusao: completion,
      data_vencimento: expiry,
      certificado_url: "https://gst-sst.app/certificados/nr35-c2",
      conteudo_programatico:
        "Normas NR-35, análise de risco, EPIs e resgate em altura.",
      local_realizacao: "Centro de Treinamento — Obra Norte",
      instrutores: [
        {
          nome: "Instrutor Sintético 01",
          qualificacao: "Engenheiro de Segurança do Trabalho · CREA 0001",
        },
      ],
      responsavel_tecnico_id: "usr-rt-1",
      responsavel_tecnico: { nome: "Eng. Responsável Técnico" },
      user_id: "usr-1",
      user: { nome: "Trabalhador Sintético 01" },
      company_id: "emp-1",
      company: {
        razao_social: "EMPRESA SINTÉTICA LTDA - CNPJ 12.345.678/0001-99",
        cnpj: "12.345.678/0001-99",
      },
      auditado_por: { nome: "Auditor Sintético" },
      data_auditoria: completion,
      notas_auditoria: "Conteúdo programático conforme NR-35 e NR-1.",
      certificate_readiness: {
        eligibleForCertificate: true,
        missingFields: [],
        documentTitle: "CERTIFICADO DE TREINAMENTO" as const,
        notice: null,
      },
    };

    ctx.y = applyInstitutionalDocumentHeader(ctx, {
      title: "CERTIFICADO DE TREINAMENTO",
      subtitle: "",
      code: "TRN-2026-0001",
      codeLabel: "Código",
      date: formatDate(completion),
      dateLabel: "Data",
      status: `Válido até ${formatDate(expiry)}`,
      version: "1",
      company: resolveCompanyNameWithoutCnpj(
        training.company.razao_social,
        training.company.cnpj,
      ),
      site: "-",
      compactOnRepeat: false,
    });

    await drawTrainingBlueprint(
      ctx,
      autoTable as never,
      training as never,
      [
        {
          id: "sig-1",
          user_id: "usr-1",
          type: "drawn",
          signed_at: completion,
          user: { nome: "Trabalhador Sintético 01", funcao: "Montador" },
        } as never,
        {
          id: "sig-2",
          user_id: "usr-rt-1",
          type: "drawn",
          signed_at: completion,
          user: { nome: "Eng. Responsável Técnico", funcao: "Engenheiro SST" },
        } as never,
      ],
      "TRN-2026-0001",
      "https://app.sgsseguranca.com.br/validar/TRN-2026-0001",
    );
    applyFooterGovernance(ctx, {
      code: "TRN-2026-0001",
      generatedAt: formatDateTime(new Date().toISOString()),
      draft: false,
    });

    const printed = allPrintedText(calls);
    expect(printed).toContain("CERTIFICADO DE TREINAMENTO");
    expect(printed).toContain("NR-35 Trabalho em Altura");
    expect(printed).toContain("Trabalhador Sintético 01");
    expect(printed).toContain("8h");
    expect(printed).toContain("CNPJ");
    expect(printed).toContain("12.345.678/0001-99");
    expect(printed).toContain("Válido até 11/01/2027");
    expect(printed).not.toContain("Vence em");
    expect(printed).not.toContain("Restante");
    expect(printed).not.toMatch(/CRITICIDADE/i);
    expect(calls.some((c) => c.text.trim() === "STATUS")).toBe(false);
    expect(printed).toContain("Centro de Treinamento");
    expect(printed).toContain("Normas NR-35");
    expect(printed).toContain("Instrutor Sintético 01");
    expect(printed).toContain("CREA 0001");
    expect(printed).toContain("Eng. Responsável Técnico");
    expect(printed).not.toContain("Comprovante interno.");
    expect(printed).not.toContain("00:00:00");
    expect(doc.getNumberOfPages()).toBe(2);
  });

  it("Training Receipt prints NR-1 internal receipt notice when backend reports missing fields", async () => {
    const { doc, calls } = createRecordingDoc();
    const ctx = createPdfContext(doc, "training");

    const training = {
      id: "trn-c2-002",
      nome: "NR-35 Trabalho em Altura",
      nr_codigo: "NR-35",
      carga_horaria: 8,
      obrigatorio_para_funcao: true,
      bloqueia_operacao_quando_vencido: true,
      data_conclusao: "2026-12-12T12:00:00.000Z",
      data_vencimento: "2027-01-11T12:00:00.000Z",
      user_id: "usr-1",
      user: { nome: "Trabalhador Sintético 01" },
      company_id: "emp-1",
      company: {
        razao_social: "EMPRESA SINTÉTICA LTDA",
        cnpj: "12.345.678/0001-99",
      },
      certificate_readiness: {
        eligibleForCertificate: false,
        missingFields: ["Conteúdo programático", "Local de realização"],
        documentTitle: "COMPROVANTE DE TREINAMENTO" as const,
        notice:
          "Comprovante interno. Não substitui o certificado da NR-1 (1.7.1.1).",
      },
    };

    ctx.y = applyInstitutionalDocumentHeader(ctx, {
      title: "COMPROVANTE DE TREINAMENTO",
      subtitle: "",
      code: "TRN-2026-0002",
      codeLabel: "Código",
      date: "12/12/2026",
      dateLabel: "Data",
      status: "Válido até 11/01/2027",
      version: "1",
      company: "EMPRESA SINTÉTICA LTDA",
      site: "-",
      compactOnRepeat: false,
    });

    await drawTrainingBlueprint(
      ctx,
      autoTable as never,
      training as never,
      [],
      "TRN-2026-0002",
      "https://app.sgsseguranca.com.br/validar/TRN-2026-0002",
    );

    const printed = allPrintedText(calls);
    expect(printed).toContain("COMPROVANTE DE TREINAMENTO");
    expect(printed).toContain(
      "Comprovante interno. Não substitui o certificado da NR-1 (1.7.1.1).",
    );
    expect(printed).toContain("Válido até 11/01/2027");
    expect(printed).not.toContain("Restante");
    expect(printed).not.toMatch(/CRITICIDADE/i);
    expect(calls.some((c) => c.text.trim() === "STATUS")).toBe(false);
    expect(doc.getNumberOfPages()).toBe(2);
  });

  it("Training validity table disables semanticRules so future/past dates are not colored by relative time", async () => {
    const { doc } = createRecordingDoc();
    const ctx = createPdfContext(doc, "training");
    const bodyColors: Array<{ text: string; color: unknown; fontStyle: unknown }> = [];

    const spyAutoTable = (d: jsPDF, options: Record<string, unknown>) => {
      const origDidParseCell = options.didParseCell as
        | ((data: {
            section: string;
            column: { index: number };
            cell: { raw: unknown; styles: { textColor?: unknown; fontStyle?: unknown } };
          }) => void)
        | undefined;
      return autoTable(d, {
        ...options,
        didParseCell: (data: {
          section: string;
          column: { index: number };
          cell: { raw: unknown; styles: { textColor?: unknown; fontStyle?: unknown } };
        }) => {
          origDidParseCell?.(data);
          if (data.section === "body") {
            bodyColors.push({
              text: String(data.cell.raw ?? ""),
              color: data.cell.styles.textColor,
              fontStyle: data.cell.styles.fontStyle,
            });
          }
        },
      } as never);
    };

    await drawTrainingBlueprint(
      ctx,
      spyAutoTable as never,
      {
        id: "trn-c2-003",
        nome: "NR-35 Trabalho em Altura",
        nr_codigo: "NR-35",
        carga_horaria: 8,
        obrigatorio_para_funcao: true,
        bloqueia_operacao_quando_vencido: true,
        data_conclusao: "2020-01-10T12:00:00.000Z",
        data_vencimento: "2021-01-10T12:00:00.000Z",
        user_id: "usr-1",
        user: { nome: "Trabalhador Sintético 01" },
        company_id: "emp-1",
        company: { razao_social: "EMPRESA SINTÉTICA LTDA", cnpj: "12.345.678/0001-99" },
      } as never,
      [],
      "TRN-2026-0003",
      "https://app.sgsseguranca.com.br/validar/TRN-2026-0003",
    );

    expect(bodyColors.length).toBeGreaterThanOrEqual(4);
    for (const cell of bodyColors) {
      expect(cell.color).toEqual(ctx.theme.tone.textPrimary);
      expect(cell.fontStyle).not.toBe("bold");
    }
  });

  it("CAT keeps every field and label verbatim, matching Nº and accented status in header and body", async () => {
    const { doc, calls } = createRecordingDoc();
    const ctx = createPdfContext(doc, "compliance");

    const cat = {
      id: "cat-c2-001",
      numero: "CAT-2026-0099",
      company_id: "emp-1",
      company: {
        id: "emp-1",
        razao_social: "EMPRESA SINTÉTICA LTDA",
        cnpj: "12.345.678/0001-99",
      },
      site: { nome: "Unidade Sintética Norte" },
      worker: { nome: "Colaborador Sintético" },
      data_ocorrencia: "2026-05-10T14:30:00.000Z",
      tipo: "tipico",
      gravidade: "grave",
      descricao: "Queda em mesmo nível durante movimentação.",
      local_ocorrencia: "Galpão B",
      pessoas_envolvidas: ["Colaborador Sintético"],
      acao_imediata: "Isolamento da área e atendimento.",
      investigacao_detalhes: "Piso úmido sem sinalização.",
      causa_raiz: "Ausência de barreira preventiva.",
      plano_acao_fechamento: "Instalar sinalização fixa.",
      licoes_aprendidas: "Inspeção pré-turno obrigatória.",
      status: "investigacao",
      opened_at: "2026-05-10T15:00:00.000Z",
      opened_by: { nome: "Técnico SST" },
      attachments: [
        {
          file_name: "foto-local.png",
          category: "abertura",
          file_type: "image/png",
          uploaded_at: "2026-05-10T15:10:00.000Z",
        },
      ],
    };

    ctx.y = applyInstitutionalDocumentHeader(ctx, {
      title: "COMUNICAÇÃO DE ACIDENTE DE TRABALHO",
      subtitle: "",
      code: cat.numero,
      codeLabel: "Nº",
      date: formatDate(cat.data_ocorrencia),
      dateLabel: "Data",
      status: "Em Investigação",
      version: "1",
      company: resolveCompanyNameWithoutCnpj(
        cat.company.razao_social,
        cat.company.cnpj,
      ),
      site: cat.site.nome,
      compactOnRepeat: false,
    });

    await drawCatBlueprint(
      ctx,
      autoTable as never,
      cat as never,
      "CAT-2026-0099",
      "https://app.sgsseguranca.com.br/validar/CAT-2026-0099",
    );

    const printed = allPrintedText(calls);
    expect(printed).toContain("CAT-2026-0099");
    expect(printed).toContain("Em Investigação");
    expect(printed).toContain("12.345.678/0001-99");
    expect(printed).toContain("GRAVIDADE");
    expect(printed).toContain("Grave");
    expect(printed).not.toContain("CRITICIDADE");
    expect(printed).toContain("DESCRIÇÃO DA OCORRÊNCIA");
    expect(printed).toContain("AÇÃO IMEDIATA");
    expect(printed).toContain("INVESTIGAÇÃO E CAUSA RAIZ");
    expect(printed).toContain("FECHAMENTO E LIÇÕES APRENDIDAS");
    // Validade falsa/duplicada removida; Data da ocorrência preservada uma única vez.
    expect(printed).not.toContain("VALIDADE");
    expect(printed).toContain(formatDateTime("2026-05-10T14:30:00.000Z"));
  });

  it("Audit and Dossiers (Employee + Site) render CNPJ, status, accents and no banned copy", async () => {
    const { doc: auditDoc, calls: auditCalls } = createRecordingDoc();
    const auditCtx = createPdfContext(auditDoc, "compliance");
    auditCtx.y = applyInstitutionalDocumentHeader(auditCtx, {
      title: "RELATÓRIO DE AUDITORIA",
      subtitle: "",
      code: "AUD-2026-001",
      codeLabel: "Código",
      date: "10/05/2026",
      dateLabel: "Data",
      status: "Emitido",
      version: "1",
      company: "EMPRESA SINTÉTICA LTDA",
      site: "Obra Norte",
      compactOnRepeat: false,
    });
    await drawAuditBlueprint(
      auditCtx,
      autoTable as never,
      {
        id: "aud-1",
        titulo: "Auditoria Interna NR-1",
        data_auditoria: "2026-05-10",
        tipo_auditoria: "Interna",
        company_id: "emp-1",
        company: {
          razao_social: "EMPRESA SINTÉTICA LTDA",
          cnpj: "12.345.678/0001-99",
        },
        site_id: "site-1",
        site: { nome: "Obra Norte" },
        auditor_id: "usr-1",
        auditor: { nome: "Auditor Sintético" },
        resultados_nao_conformidades: [
          {
            descricao: "Falta de bloqueio",
            requisito: "NR-12",
            evidencia: "Inspeção local",
            classificacao: "Alta",
          },
        ],
        plano_acao: [],
      } as never,
      "AUD-2026-001",
      "https://app.sgsseguranca.com.br/validar/AUD-2026-001",
      { statusLabel: "Emitido" },
    );
    const auditText = allPrintedText(auditCalls);
    expect(auditText).toContain("12.345.678/0001-99");
    expect(auditText).toContain("Emitido");
    expect(auditText).toContain("Falta de bloqueio");
    expect(auditText).not.toContain("CRITICIDADE");
    expect(auditText).not.toContain("VALIDADE");
    expect(auditText).toContain("Interna");
    expect(auditText).toContain(formatDate("2026-05-10"));

    const { doc: empDoc, calls: empCalls } = createRecordingDoc();
    const empCtx = createPdfContext(empDoc, "compliance");
    empCtx.y = applyInstitutionalDocumentHeader(empCtx, {
      title: "DOSSIÊ DE SST - COLABORADOR",
      subtitle: "",
      code: "DOS-EMP-001",
      codeLabel: "Código",
      date: "10/05/2026 10:00:00",
      dateLabel: "Emissão",
      status: "Ativo",
      version: "1",
      company: "EMPRESA SINTÉTICA LTDA",
      site: "Obra Norte",
      compactOnRepeat: false,
    });
    await drawDossierBlueprint(
      empCtx,
      autoTable as never,
      {
        id: "emp-dos-1",
        code: "DOS-EMP-001",
        kind: "employee",
        companyId: "emp-1",
        companyName: "EMPRESA SINTÉTICA LTDA",
        companyCnpj: "12.345.678/0001-99",
        generatedAt: "2026-05-10T13:00:00.000Z",
        summary: {
          trainings: 1,
          assignments: 0,
          pts: 0,
          cats: 0,
          attachments: 0,
          officialDocuments: 0,
          pendingOfficialDocuments: 0,
          supportingAttachments: 0,
        },
        truncation: {
          limit: 100,
          truncated: false,
          datasets: {
            trainings: false,
            assignments: false,
            pts: false,
            cats: false,
            workers: false,
          },
        },
        inclusionPolicy: {
          officialDocuments: "",
          pendingOfficialDocuments: "",
          supportingAttachments: "",
          zipBundle: "",
          notes: [],
        },
        subject: {
          id: "usr-1",
          nome: "Colaborador Sintético",
          funcao: "Eletricista",
          status: true,
          profileName: "Operacional",
          siteName: "Obra Norte",
          cpf: "111.222.333-44",
          updatedAt: null,
        },
        trainings: [
          {
            id: "t-1",
            nome: "NR-10",
            nrCodigo: "NR-10",
            dataConclusao: "2026-01-10",
            dataVencimento: "2027-01-10",
            status: "Valido",
          },
        ],
        assignments: [],
        pts: [],
        cats: [],
        attachmentLines: [],
        governedDocumentLines: [],
        pendingGovernedDocumentLines: [],
      } as never,
      "DOS-EMP-001",
      "https://app.sgsseguranca.com.br/validar/DOS-EMP-001",
    );
    const empText = allPrintedText(empCalls);
    expect(empText).toContain("12.345.678/0001-99");
    expect(empText).toContain("Válido");
    expect(empCalls.some((c) => c.text.trim() === "CRITICIDADE")).toBe(false);
    expect(empCalls.some((c) => c.text.trim() === "VALIDADE")).toBe(false);
    expect(empText).toContain(formatDateTime("2026-05-10T13:00:00.000Z"));
  });

  it("drawMetadataGrid never leaves a single widow row on a continuation page", () => {
    const { doc, calls } = createRecordingDoc();
    const ctx = createPdfContext(doc, "operational");
    ctx.pageTop = 36;
    // Position near bottom so 3 rows fit and 1 would otherwise spill as a widow row
    ctx.y = 205;

    drawMetadataGrid(ctx, {
      title: "Grade operacional",
      columns: 2,
      fields: [
        { label: "Campo 1", value: "Valor 1" },
        { label: "Campo 2", value: "Valor 2" },
        { label: "Campo 3", value: "Valor 3" },
        { label: "Campo 4", value: "Valor 4" },
        { label: "Campo 5", value: "Valor 5" },
        { label: "Campo 6", value: "Valor 6" },
        { label: "Campo 7", value: "Valor 7" },
        { label: "Campo 8", value: "Valor 8" },
      ],
    });

    const page2Fields = calls.filter(
      (c) => c.page === 2 && /^CAMPO \d+$/.test(c.text),
    );
    // If it split onto page 2, at least 2 rows (= 4 fields in 2-col grid) must be on page 2, never just 1 row (2 fields)
    if (page2Fields.length > 0) {
      expect(page2Fields.length).toBeGreaterThanOrEqual(4);
    }
  });

  it("drawMetadataGrid keeps short grids (<= 3 rows) together on the next page instead of splitting", () => {
    const { doc, calls } = createRecordingDoc();
    const ctx = createPdfContext(doc, "operational");
    ctx.pageTop = 36;
    ctx.y = 235;

    drawMetadataGrid(ctx, {
      title: "Grade curta",
      columns: 2,
      fields: [
        { label: "Curto 1", value: "A" },
        { label: "Curto 2", value: "B" },
        { label: "Curto 3", value: "C" },
        { label: "Curto 4", value: "D" },
        { label: "Curto 5", value: "E" },
        { label: "Curto 6", value: "F" },
      ],
    });

    const page1Curto = calls.filter(
      (c) => c.page === 1 && /^CURTO \d+$/.test(c.text),
    );
    const page2Curto = calls.filter(
      (c) => c.page === 2 && /^CURTO \d+$/.test(c.text),
    );
    expect(page1Curto.length).toBe(0);
    expect(page2Curto.length).toBe(6);
  });

  it("never renders raw internal IDs or UUIDs in Company or Site cells across C2 blueprints", async () => {
    const rawUuid = "550e8400-e29b-41d4-a716-446655440000";
    const rawSiteUuid = "660e8400-e29b-41d4-a716-446655440111";

    // Audit with missing company object and ID-shaped site name
    const { doc: audDoc, calls: audCalls } = createRecordingDoc();
    const audCtx = createPdfContext(audDoc, "compliance");
    await drawAuditBlueprint(
      audCtx,
      autoTable as never,
      {
        id: "aud-raw-id",
        titulo: "Auditoria sem razão social",
        data_auditoria: "2026-05-10",
        tipo_auditoria: "Interna",
        company_id: "EMP-001",
        company: { razao_social: rawUuid },
        site_id: "SITE-001",
        site: { nome: rawSiteUuid },
        auditor_id: "USR-001",
        auditor: { nome: "Auditor Teste" },
        resultados_nao_conformidades: [],
        plano_acao: [],
      } as never,
      "AUD-2026-RAW",
      "https://app.sgsseguranca.com.br/validar/AUD-2026-RAW",
    );
    const audPrinted = allPrintedText(audCalls);
    expect(audPrinted).not.toContain("EMP-001");
    expect(audPrinted).not.toContain("SITE-001");
    expect(audPrinted).not.toContain(rawUuid);
    expect(audPrinted).not.toContain(rawSiteUuid);

    // Training with missing company relation (only company_id)
    const { doc: trnDoc, calls: trnCalls } = createRecordingDoc();
    const trnCtx = createPdfContext(trnDoc, "training");
    await drawTrainingBlueprint(
      trnCtx,
      autoTable as never,
      {
        id: "trn-raw-id",
        nome: "NR-35 Trabalho em Altura",
        nr_codigo: "NR-35",
        carga_horaria: 8,
        data_conclusao: "2026-01-10",
        data_vencimento: "2027-01-10",
        user_id: "USR-001",
        user: { nome: "Colaborador Teste" },
        company_id: "EMP-001",
      } as never,
      [],
      "TRN-2026-RAW",
      "https://app.sgsseguranca.com.br/validar/TRN-2026-RAW",
    );
    const trnPrinted = allPrintedText(trnCalls);
    expect(trnPrinted).not.toContain("EMP-001");
    expect(trnCalls.some((c) => c.text.trim() === "VALIDADE")).toBe(false);

    // CAT with ID-shaped company_id and site
    const { doc: catDoc, calls: catCalls } = createRecordingDoc();
    const catCtx = createPdfContext(catDoc, "compliance");
    await drawCatBlueprint(
      catCtx,
      autoTable as never,
      {
        id: "cat-raw-id",
        numero: "CAT-RAW-001",
        data_ocorrencia: "2026-05-10T10:00:00.000Z",
        tipo: "tipico",
        gravidade: "leve",
        descricao: "Descrição sintética.",
        status: "aberta",
        company_id: rawUuid,
        site_id: "SITE-001",
        site: { nome: "SITE-001" },
      } as never,
      "CAT-RAW-001",
      "https://app.sgsseguranca.com.br/validar/CAT-RAW-001",
    );
    const catPrinted = allPrintedText(catCalls);
    expect(catPrinted).not.toContain(rawUuid);
    expect(catPrinted).not.toContain("SITE-001");
  });

  it("Audit fits cleanly in 2 pages with verification block on page 2", async () => {
    const { doc, calls } = createRecordingDoc();
    const ctx = createPdfContext(doc, "compliance");
    ctx.decoratePage = (c) =>
      applyInstitutionalDocumentHeader(c, {
        title: "RELATÓRIO DE AUDITORIA DE SST",
        subtitle: "",
        code: "AUD-2026-001",
        codeLabel: "Código",
        date: "20/12/2026",
        dateLabel: "Data",
        status: "Emitido",
        version: "1",
        company: "Empresa Fictícia de Teste",
        compactOnRepeat: false,
      });
    ctx.y = ctx.decoratePage(ctx) ?? ctx.y;
    await drawAuditBlueprint(
      ctx,
      autoTable as never,
      {
        id: "aud-homolog-001",
        titulo: "Auditoria interna de SST",
        data_auditoria: "2026-12-20T00:00:00.000Z",
        tipo_auditoria: "Interna",
        company_id: "EMP-001",
        company: {
          razao_social: "Empresa Fictícia de Teste",
          cnpj: "12.345.678/0001-99",
        },
        site_id: "SITE-001",
        site: { nome: "Unidade Sintética Norte" },
        auditor_id: "USR-005",
        auditor: { nome: "Pessoa Fictícia 01" },
        representantes_empresa: "Responsável Sintético 01; Pessoa Fictícia 02",
        objetivo: "Verificar conformidade documental e operacional das atividades criticas.",
        escopo: "APR, PT, checklists e praticas de campo em frente ativa.",
        metodologia: "Auditoria documental, observacao de campo e entrevistas.",
        resultados_nao_conformidades: [
          {
            descricao: "Barreiras de isolamento incompletas",
            requisito: "NR-35 / procedimento interno",
            evidencia: "Frente em altura com circulacao adjacente",
            classificacao: "Grave",
          },
        ],
        plano_acao: [
          {
            item: "NC-2026-009",
            acao: "Completar isolamento e padronizar kit de segregacao",
            responsavel: "Responsável Sintético 01",
            prazo: "7 dias",
            status: "Em andamento",
          },
        ],
        conclusao:
          "A operacao demonstra maturidade parcial, com necessidade de reforco em controles coletivos e disciplina operacional.",
      } as never,
      "AUD-2026-001",
      "https://app.sgsseguranca.com.br/validar/AUD-2026-001",
    );
    expect(doc.getNumberOfPages()).toBe(2);
    const verificationOnPage2 = calls.some(
      (c) => c.page === 2 && c.text.includes("VERIFICAÇÃO DO DOCUMENTO"),
    );
    expect(verificationOnPage2).toBe(true);
  });
});
