import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { Training } from "@/services/trainingsService";
import type { Rdo } from "@/services/rdosService";
import type { CatRecord } from "@/services/catsService";
import type { DossierContext } from "@/services/dossiersService";
import type { Apr } from "@/services/aprsService";
import { generateDailyReportPdf } from "@/lib/pdf/dailyReportGenerator";
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  createPdfContext,
  drawAprBlueprint,
  drawCatBlueprint,
  drawDossierBlueprint,
  drawRdoBlueprint,
  drawTrainingBlueprint,
} from "../index";

function createRecorder() {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  applyWinAnsiFallbackToDoc(doc);
  const draws: Array<{ page: number; text: string; color: string }> = [];
  const origText = doc.text.bind(doc);
  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => {
    const joined = Array.isArray(text) ? text.join(" ") : String(text);
    draws.push({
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
  return { doc, draws };
}

function joinText(draws: Array<{ text: string }>): string {
  return draws.map((d) => d.text).join("\n");
}

describe("PR 5 seção 4 — demais documentos do navegador", () => {
  it("4.1 Treinamento: remove tabela Controle de validade e bloqueio; certificado omite campos operacionais/auditoria e comprovante exibe auditoria só quando existir", async () => {
    const baseTraining = {
      id: "trn-41",
      nome: "NR-35 Trabalho em Altura",
      nr_codigo: "NR-35",
      carga_horaria: 8,
      obrigatorio_para_funcao: true,
      bloqueia_operacao_quando_vencido: true,
      data_conclusao: "2026-12-12T12:00:00.000Z",
      data_vencimento: "2027-12-12T12:00:00.000Z",
      local_realizacao: "Centro de Treinamento",
      conteudo_programatico: "Normas NR-35 e resgate.",
      instrutores: [{ nome: "Instrutor 01", qualificacao: "Engenheiro SST" }],
      responsavel_tecnico_id: "rt-1",
      responsavel_tecnico: { nome: "Eng. RT" },
      user_id: "u-1",
      user: { nome: "Trabalhador 01" },
      company_id: "c-1",
      company: { razao_social: "Empresa Teste", cnpj: "12.345.678/0001-90" },
      auditado_por: { nome: "Auditor 01" },
      data_auditoria: "2026-12-13T12:00:00.000Z",
      notas_auditoria: "Auditoria conforme.",
    };

    // Certificado
    const cert = createRecorder();
    const certCtx = createPdfContext(cert.doc, "training");
    await drawTrainingBlueprint(
      certCtx,
      autoTable,
      {
        ...baseTraining,
        certificate_readiness: {
          eligibleForCertificate: true,
          missingFields: [],
          documentTitle: "CERTIFICADO DE TREINAMENTO",
          notice: null,
        },
      } as unknown as Training,
      [],
      "TRN-2026-0001",
      "https://app.sgsseguranca.invalid/validar/TRN-2026-0001?token=" + "A".repeat(43),
    );
    const certText = joinText(cert.draws);
    expect(certText).not.toContain("CONTROLE DE VALIDADE E BLOQUEIO");
    expect(certText).not.toContain("OBRIGATÓRIO PARA FUNÇÃO");
    expect(certText).not.toContain("BLOQUEIA OPERAÇÃO");
    expect(certText).not.toContain("AUDITOR");
    expect(certText).not.toContain("DATA AUDITORIA");
    expect(certText).not.toContain("NOTAS DE AUDITORIA");
    expect(certText).not.toContain("Auditoria conforme.");
    expect(cert.doc.getNumberOfPages()).toBe(1);

    // Comprovante SEM dados de auditoria
    const compNoAudit = createRecorder();
    const compCtx = createPdfContext(compNoAudit.doc, "training");
    await drawTrainingBlueprint(
      compCtx,
      autoTable,
      {
        ...baseTraining,
        auditado_por: undefined,
        data_auditoria: undefined,
        notas_auditoria: undefined,
        certificate_readiness: {
          eligibleForCertificate: false,
          missingFields: ["Local de realização"],
          documentTitle: "COMPROVANTE DE TREINAMENTO",
          notice:
            "Comprovante interno. Não substitui o certificado da NR-1 (1.7.1.1).",
        },
      } as unknown as Training,
      [],
      "TRN-2026-0002",
      "https://app.sgsseguranca.invalid/validar/TRN-2026-0002?token=" + "A".repeat(43),
    );
    const compText = joinText(compNoAudit.draws);
    expect(compText).not.toContain("CONTROLE DE VALIDADE E BLOQUEIO");
    expect(compText).toContain("OBRIGATÓRIO PARA FUNÇÃO");
    expect(compText).toContain("BLOQUEIA OPERAÇÃO");
    expect(compText).not.toContain("AUDITOR");
    expect(compText).not.toContain("DATA AUDITORIA");

    // Comprovante COM dados de auditoria
    const compWithAudit = createRecorder();
    await drawTrainingBlueprint(
      createPdfContext(compWithAudit.doc, "training"),
      autoTable,
      {
        ...baseTraining,
        certificate_readiness: {
          eligibleForCertificate: false,
          missingFields: ["Local de realização"],
          documentTitle: "COMPROVANTE DE TREINAMENTO",
          notice:
            "Comprovante interno. Não substitui o certificado da NR-1 (1.7.1.1).",
        },
      } as unknown as Training,
      [],
      "TRN-2026-0003",
      "https://app.sgsseguranca.invalid/validar/TRN-2026-0003?token=" + "A".repeat(43),
    );
    const compAuditText = joinText(compWithAudit.draws);
    expect(compAuditText).toContain("AUDITOR");
    expect(compAuditText).toContain("Auditor 01");
    expect(compAuditText).toContain("DATA AUDITORIA");
    expect(compAuditText).toContain("NOTAS DE AUDITORIA");
  });

  it("4.2/4.7 RDO: remove síntese/criticidade/contadores duplicados, colore acidente/paralisação, usa rótulos de turno/ocorrência e sem (s)/(es)", async () => {
    const { doc, draws } = createRecorder();
    const ctx = createPdfContext(doc, "operational");
    const rdo = {
      id: "rdo-42",
      numero: "RDO-2026-001",
      data: "2026-12-20",
      status: "aprovado",
      company_id: "c-1",
      company: { razao_social: "Construtora Teste", cnpj: "12.345.678/0001-90" },
      site: { nome: "Obra Norte", cidade: "Campinas", estado: "SP" },
      responsavel: { nome: "Eng. Responsável" },
      clima_manha: "ensolarado",
      clima_tarde: "chuvoso",
      houve_acidente: true,
      houve_paralisacao: true,
      motivo_paralisacao: "Chuva forte",
      mao_de_obra: [
        { funcao: "Eletricista", quantidade: 3, turno: "manha", horas: 8 },
      ],
      equipamentos: [
        { nome: "Guindaste", quantidade: 1, horas_trabalhadas: 6, horas_ociosas: 2 },
      ],
      materiais_recebidos: [
        { descricao: "Cabo", unidade: "m", quantidade: 50, fornecedor: "Fornecedor A" },
      ],
      servicos_executados: [
        { descricao: "Passagem de cabos", percentual_concluido: 100 },
      ],
      ocorrencias: [
        { tipo: "paralisacao", descricao: "Interrupção por chuva", hora: "14:00" },
      ],
      observacoes: "Sem pendências.",
      programa_servicos_amanha: "Testes elétricos.",
    } as unknown as Rdo;

    await drawRdoBlueprint(
      ctx,
      autoTable,
      rdo,
      [],
      "RDO-2026-51-AAAABBBB",
      "https://app.sgsseguranca.invalid/validar/RDO-2026-51-AAAABBBB?token=" + "A".repeat(43),
    );

    const text = joinText(draws);
    expect(text).not.toContain("SÍNTESE OPERACIONAL DO DIA");
    expect(text).not.toContain("CRITICIDADE");
    expect(text).not.toMatch(/^TRABALHADORES$/m);
    expect(text).not.toMatch(/^EQUIPAMENTOS$/m);
    expect(text).not.toMatch(/^MATERIAIS RECEBIDOS$/m);
    expect(text).not.toMatch(/^SERVIÇOS EXECUTADOS$/m);
    expect(text).not.toMatch(/^FOTOS EM ATIVIDADES$/m);
    expect(text).not.toMatch(/^OCORRÊNCIAS$/m);
    expect(text).toContain("Manhã");
    expect(text).toContain("Paralisação");
    expect(text).not.toContain("(s)");
    expect(text).not.toContain("(es)");

    // Acidente registrado: Sim em vermelho (danger) e Paralisação: Sim em laranja (warning)
    const simDraws = draws.filter((d) => d.text.trim() === "Sim");
    const colors = simDraws.map((d) => d.color.toLowerCase());
    expect(colors).toContain("#b81c1c");
    expect(colors).toContain("#b45208");
  });

  it("4.3 CAT: usa 'Investigação iniciada em' e rótulos amigáveis de anexo (Imagem, PDF, Vídeo, Arquivo)", async () => {
    const { doc, draws } = createRecorder();
    const ctx = createPdfContext(doc, "compliance");
    const cat = {
      id: "cat-43",
      numero: "CAT-2026-01",
      company_id: "c-1",
      company: { razao_social: "Empresa Teste", cnpj: "12.345.678/0001-90" },
      site: { nome: "Obra Norte" },
      worker: { nome: "Trabalhador 01" },
      data_ocorrencia: "2026-12-20T12:00:00.000Z",
      tipo: "tipico",
      gravidade: "moderada",
      descricao: "Escorregão em área molhada.",
      status: "investigacao",
      opened_at: "2026-12-20T13:00:00.000Z",
      investigated_at: "2026-12-20T15:00:00.000Z",
      attachments: [
        { file_name: "foto.png", category: "abertura", file_type: "image/png", uploaded_at: "2026-12-20T13:10:00.000Z" },
        { file_name: "laudo.pdf", category: "investigacao", file_type: "application/pdf", uploaded_at: "2026-12-20T13:15:00.000Z" },
        { file_name: "video.mp4", category: "investigacao", file_type: "video/mp4", uploaded_at: "2026-12-20T13:20:00.000Z" },
        { file_name: "dados.csv", category: "geral", file_type: "text/csv", uploaded_at: "2026-12-20T13:25:00.000Z" },
      ],
    } as unknown as CatRecord;

    await drawCatBlueprint(
      ctx,
      autoTable,
      cat,
      "CAT-2026-01",
      "https://app.sgsseguranca.invalid/validar/CAT-2026-01?token=" + "A".repeat(43),
    );

    const text = joinText(draws);
    expect(text).toContain("INVESTIGAÇÃO INICIADA EM");
    expect(text).not.toContain("EM INVESTIGAÇÃO EM");
    expect(text).toContain("Acidente típico");
    expect(text).not.toContain("tipico");
    expect(text).toContain("Abertura");
    expect(text).toContain("Investigação");
    expect(text).toContain("Imagem");
    expect(text).toContain("PDF");
    expect(text).toContain("Vídeo");
    expect(text).toContain("Arquivo");
    expect(text).not.toContain("image/png");
    expect(text).not.toContain("application/pdf");
    expect(text).not.toContain("video/mp4");
    expect(text).not.toContain("text/csv");
  });

  it("4.4 Dossiê navegador: novos títulos, sem URL/Chave, 'Registrado', sem Síntese/linhas de assinatura e status acentuados", async () => {
    const { doc, draws } = createRecorder();
    const ctx = createPdfContext(doc, "compliance");
    const context = {
      id: "dos-44",
      code: "DOS-EMP-2026-0001",
      kind: "employee",
      companyId: "c-1",
      companyName: "Empresa Teste",
      companyCnpj: "12.345.678/0001-90",
      generatedAt: "2026-12-20T12:00:00.000Z",
      summary: {
        trainings: 1,
        assignments: 1,
        pts: 1,
        cats: 1,
        attachments: 1,
        officialDocuments: 1,
        pendingOfficialDocuments: 1,
        supportingAttachments: 1,
      },
      subject: {
        id: "u-1",
        nome: "Colaborador 01",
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
          status: "valido",
        },
      ],
      assignments: [
        {
          id: "e-1",
          epiNome: "Capacete",
          ca: "12345",
          validadeCa: "2027-01-10",
          status: "substituido",
          entregueEm: "2026-01-10",
          devolvidoEm: null,
        },
      ],
      pts: [
        {
          id: "pt-1",
          numero: "PT-01",
          titulo: "Altura",
          status: "aprovada",
          responsavel: "Supervisor",
          dataInicio: "2026-12-20T11:00:00.000Z",
          dataFim: "2026-12-20T19:00:00.000Z",
        },
      ],
      cats: [
        {
          id: "cat-1",
          numero: "CAT-01",
          status: "investigacao",
          gravidade: "moderada",
          dataOcorrencia: "2026-12-19T12:00:00.000Z",
          descricao: "Ocorrência leve.",
        },
      ],
      governedDocumentLines: [
        {
          modulo_label: "PT",
          referencia: "PT-01",
          codigo_documento: "PT-2026-01",
          arquivo: "pt.pdf",
          disponibilidade: "registered_without_signed_url",
        },
      ],
      pendingGovernedDocumentLines: [
        {
          modulo_label: "NC",
          referencia: "NC-01",
          status_atual: "aguardando_validacao",
          pendencia: "PDF final pendente",
        },
      ],
      attachmentLines: [
        {
          tipo: "Treinamento",
          referencia: "NR-10",
          arquivo: "cert.pdf",
          url: "https://storage.invalid/cert.pdf",
        },
      ],
    } as unknown as DossierContext;

    await drawDossierBlueprint(
      ctx,
      autoTable,
      context,
      "DOS-EMP-2026-0001",
      "https://app.sgsseguranca.invalid/validar/DOS-EMP-2026-0001?token=" + "A".repeat(43),
    );

    const text = joinText(draws);
    expect(text).toContain("DOCUMENTOS OFICIAIS");
    expect(text).toContain("DOCUMENTOS OFICIAIS PENDENTES");
    expect(text).toContain("ANEXOS");
    expect(text).not.toContain("ÍNDICE DE DOCUMENTOS OFICIAIS GOVERNADOS");
    expect(text).not.toContain("PENDÊNCIAS DOCUMENTAIS OFICIAIS");
    expect(text).not.toContain("ÍNDICE DE ANEXOS DE APOIO");
    expect(text).not.toContain("URL/Chave");
    expect(text).not.toContain("https://storage.invalid/cert.pdf");
    expect(text).toContain("Registrado");
    expect(text).not.toContain("Registrado sem URL assinada");
    expect(text).not.toContain("SÍNTESE INSTITUCIONAL");
    expect(text).not.toContain("TITULAR DO DOSSIÊ");
    expect(text).not.toContain("ESCOPO VALIDADO");
    expect(text).toContain("Substituído");
    expect(text).toContain("Aprovada");
    expect(text).toContain("Em investigação");
    expect(text).toContain("Aguardando validação");
  });

  it("4.5 APR rascunho traduz 'Risco residual: MEDIUM' para português ('Médio')", async () => {
    const { doc, draws } = createRecorder();
    const ctx = createPdfContext(doc, "critical");
    ctx.isDraft = true;
    const apr = {
      id: "apr-45",
      numero: "APR-01",
      titulo: "Manutenção",
      status: "Pendente",
      data_inicio: "2026-12-20",
      data_fim: "2026-12-21",
      tipo_atividade: "trabalho_altura",
      residual_risk: "MEDIUM",
      company: { razao_social: "Empresa Teste", cnpj: "12.345.678/0001-90" },
      site: { nome: "Obra Norte" },
      elaborador: { nome: "Técnico" },
      participants: [],
      risk_items: [
        {
          id: "ri-1",
          atividade_processo: "Montagem",
          agente_ambiental: "Altura",
          condicao_perigosa: "Borda desprotegida",
          hierarquia_controle: "epc",
        },
      ],
      approval_steps: [
        {
          level_order: 1,
          title: "Liberação especial",
          approver_role: "SUPER_ADMIN",
          status: "approved",
          decided_at: "2026-12-20T14:00:00.000Z",
        },
      ],
    } as unknown as Apr;

    await drawAprBlueprint(ctx, autoTable, apr, [], "APR-01", "");
    const text = joinText(draws);
    expect(text).toContain("Risco residual: Médio");
    expect(text).not.toContain("Risco residual: MEDIUM");
    expect(text).toContain("Trabalho em Altura");
    expect(text).toContain("Controle de engenharia (EPC)");
    expect(text).toContain("Super Administrador");
    expect(text).not.toContain("trabalho_altura");
    expect(text).not.toContain("SUPER_ADMIN");
  });

  it("4.6/4.7 Relatório diário: cabeçalho 'Relatório gerencial', 'Pontuação' em vez de 'Score', resumo sem (s)/(es)", async () => {
    const result = await generateDailyReportPdf(
      {
        companyName: "Empresa Teste",
        companyCnpj: "12.345.678/0001-90",
        siteName: "Obra Norte",
        userName: "Técnico",
        generatedAt: "2026-12-22T12:00:00.000Z",
        summary: {
          total: 2,
          critical: 0,
          high: 1,
          medium: 1,
          documents: 0,
          health: 0,
          actions: 0,
          slaBreached: 0,
          slaDueToday: 0,
        },
        complianceScore: 90,
        pendingApprovals: { aprs: 0, pts: 0, checklists: 0, nonconformities: 0 },
        riskSummary: { alto: 1, medio: 1, baixo: 2 },
        recentActivities: [],
        siteCompliance: [
          { siteId: "s-1", siteName: "Obra Norte", score: 90, label: "Excelente" },
        ],
      },
      { save: false, output: "base64" },
    );

    const decoded = Buffer.from(result!.base64, "base64").toString("latin1");
    expect(decoded).toContain("Relat"); // Relatório gerencial (WinAnsi)
    expect(decoded).toContain("gerencial");
    expect(decoded).not.toContain("Documento oficial");
    expect(decoded).toContain("Pontua");
    expect(decoded).not.toContain("Score");
    expect(decoded).toContain("Total: 4. Altos: 1. M");
    expect(decoded).toContain("dios: 1. Baixos: 2.");
    expect(decoded).not.toContain("(s)");
    expect(decoded).not.toContain("(es)");
  });

  it("header helper aceita Relatório gerencial sem imprimir Documento oficial", () => {
    const { doc, draws } = createRecorder();
    const ctx = createPdfContext(doc, "compliance");
    applyInstitutionalDocumentHeader(ctx, {
      title: "RELATÓRIO DIÁRIO DE OPERAÇÃO",
      subtitle: "",
      code: "RDD-2026-01",
      date: "22/12/2026",
      status: "Excelente",
      company: "Empresa Teste",
      documentKindLabel: "Relatório gerencial",
    });
    applyFooterGovernance(ctx, { code: "RDD-2026-01", generatedAt: "22/12/2026 09:00" });
    const text = joinText(draws);
    expect(text).toContain("Relatório gerencial");
    expect(text).not.toContain("Documento oficial");
  });
});
