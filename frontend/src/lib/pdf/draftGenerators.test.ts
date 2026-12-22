jest.mock("./companyLogo", () => ({
  resolveCompanyLogoDataUrl: jest.fn(async () => null),
}));

jest.mock("./validationContext", () => ({
  resolveValidationContext: jest.fn(async () => ({
    documentCode: null,
    token: null,
  })),
}));

jest.mock("@/services/rdosService", () => ({
  RDO_ACTIVITY_GOVERNED_PHOTO_REF_PREFIX: "gst:rdo-activity-photo:",
  rdosService: {
    getActivityPhotoAccess: jest.fn(),
  },
}));

import { generateAprPdf } from "./aprGenerator";
import { generateAuditPdf } from "./auditGenerator";
import { generateCatPdf } from "./catGenerator";
import { generateDossierPdf } from "./dossierGenerator";
import { generateNonConformityPdf } from "./nonConformityGenerator";
import { generateRdoPdf } from "./rdoGenerator";
import { generateTrainingPdf } from "./trainingGenerator";

const OLD_APP_URL = process.env.NEXT_PUBLIC_APP_URL;

function decodePdfLatin1(base64: string): string {
  return Buffer.from(base64, "base64").toString("latin1");
}

function normalizeForAssertion(raw: string): string {
  return raw
    .replace(/\\([()\\])/g, "$1")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function assertDraftNeverClaimsValid(base64: string, label: string) {
  const decoded = decodePdfLatin1(base64);
  const normalized = normalizeForAssertion(decoded);
  expect({ label, hasRascunho: normalized.includes("rascunho") }).toEqual({
    label,
    hasRascunho: true,
  });
  expect({
    label,
    claimsFinalValid: normalized.includes("documento final valido"),
  }).toEqual({
    label,
    claimsFinalValid: false,
  });
  expect({
    label,
    claimsDocValid: normalized.includes("documento valido"),
  }).toEqual({
    label,
    claimsDocValid: false,
  });
}

describe("Real PDF generators — draft status, APR Variant B parity, and signature CPF guard", () => {
  beforeAll(() => {
    process.env.NEXT_PUBLIC_APP_URL = "https://sgs.test.invalid";
  });

  afterAll(() => {
    if (OLD_APP_URL === undefined) {
      delete process.env.NEXT_PUBLIC_APP_URL;
    } else {
      process.env.NEXT_PUBLIC_APP_URL = OLD_APP_URL;
    }
  });

  it("draft APR never claims to be valid and renders Variant B without duplicates or raw IDs", async () => {
    const result = (await generateAprPdf(
      {
        id: "apr-real-1",
        numero: "APR-2026-001",
        titulo: "Manutenção em plataforma elevatória",
        descricao: "Descrição operacional da APR sintética.",
        data_inicio: "2026-05-22",
        data_fim: "2026-05-23",
        status: "Pendente",
        versao: 2,
        company_id: "EMP-999",
        company: {
          id: "EMP-999",
          razao_social: "Empresa Sintética Ltda · CNPJ 30.261.217/0001-16",
        },
        site_id: "SITE-888",
        site: { id: "SITE-888", nome: "Unidade Sintética Norte" },
        elaborador_id: "USR-777",
        elaborador: { id: "USR-777", nome: "Pessoa Fictícia 02" },
        residual_risk: "MEDIUM",
        participants: [
          { id: "p-1", nome: "Pessoa Fictícia 03", funcao: "Eletricista" },
        ],
        risk_items: [
          {
            id: "r-1",
            atividade: "Acesso à plataforma",
            agente_ambiental: "Queda de altura",
            condicao_perigosa: "Ancoragem insuficiente",
            fonte_circunstancia: "Acesso lateral",
            lesao: "Fraturas",
            probabilidade: 3,
            severidade: 4,
            score_risco: 12,
            categoria_risco: "Substancial",
            medidas_prevencao: "Linha de vida certificada",
          },
        ],
      } as never,
      [
        {
          id: "sig-b",
          user_id: "p-1",
          type: "drawn",
          user: { nome: "Pessoa Fictícia 03", funcao: "Eletricista" },
          signed_at: "2026-05-22T14:30:00.000Z",
          created_at: "2026-05-22T14:30:00.000Z",
          signature_data: null,
        },
      ] as never,
      { save: false, output: "base64", draftWatermark: true },
    )) as { base64: string; filename: string };

    expect(result?.base64).toBeTruthy();
    assertDraftNeverClaimsValid(result.base64, "aprGenerator");

    const decoded = decodePdfLatin1(result.base64);
    const normalized = normalizeForAssertion(decoded);
    expect(decoded).toContain("30.261.217/0001-16");
    expect(decoded).toContain("11:30"); // 14:30 UTC -> 11:30 America/Sao_Paulo
    expect(decoded).toContain("Risco residual: MEDIUM");
    expect(normalized).toContain("validacao e autenticidade");
    expect(normalized).not.toContain("equipe participante");
    expect(normalized).not.toContain("governanca");
    expect(normalized).not.toContain("valide por qr code");
    expect(decoded).not.toContain("EMP-999");
    expect(decoded).not.toContain("SITE-888");
    expect(decoded).not.toContain("USR-777");
  });

  it("draft Audit never claims to be valid", async () => {
    const result = (await generateAuditPdf(
      {
        id: "audit-real-1",
        titulo: "Auditoria Interna SST",
        data_auditoria: "2026-05-22",
        tipo_auditoria: "Interna",
        company_id: "company-1",
        company: { id: "company-1", razao_social: "Empresa Sintética Ltda" },
        site: { id: "site-1", nome: "Obra Central" },
        auditor: { nome: "Auditor Sintético" },
      } as never,
      { save: false, output: "base64", draftWatermark: true },
    )) as { base64: string };

    expect(result?.base64).toBeTruthy();
    assertDraftNeverClaimsValid(result.base64, "auditGenerator");
  });

  it("draft CAT never claims to be valid", async () => {
    const result = (await generateCatPdf(
      {
        id: "abcdef12-3456-7890-abcd-ef1234567890",
        numero: "CAT-2026-001",
        data_ocorrencia: "2026-05-22T14:00:00.000Z",
        status: "aberta",
        tipo: "tipico",
        gravidade: "leve",
        descricao: "Ocorrência sintética de teste.",
        local_ocorrencia: "Galpão A",
        company_id: "company-1",
        company: { id: "company-1", razao_social: "Empresa Sintética Ltda" },
        site: { id: "site-1", nome: "Obra Central" },
        worker: { nome: "Trabalhador Sintético", funcao: "Operador" },
      } as never,
      { save: false, output: "base64", draftWatermark: true },
    )) as { base64: string };

    expect(result?.base64).toBeTruthy();
    assertDraftNeverClaimsValid(result.base64, "catGenerator");
  });

  it("draft NonConformity never claims to be valid", async () => {
    const result = (await generateNonConformityPdf(
      {
        id: "nc-real-1",
        codigo_nc: "NC-2026-001",
        data_identificacao: "2026-05-22",
        status: "ABERTA",
        tipo: "Operacional",
        risco_nivel: "Alto",
        local_setor_area: "Setor A",
        descricao: "Desvio sintético.",
        company_id: "company-1",
        company: { razao_social: "Empresa Sintética Ltda" },
        site: { id: "site-1", nome: "Obra Central" },
      } as never,
      { save: false, output: "base64", draftWatermark: true },
    )) as { base64: string };

    expect(result?.base64).toBeTruthy();
    assertDraftNeverClaimsValid(result.base64, "nonConformityGenerator");
  });

  it("draft Training never claims to be valid", async () => {
    const result = (await generateTrainingPdf(
      {
        id: "trn-real-1",
        nome: "NR-35 Trabalho em Altura",
        nr_codigo: "NR-35",
        carga_horaria: 8,
        data_conclusao: "2026-05-22",
        data_vencimento: "2027-05-22",
        company_id: "company-1",
        company: { razao_social: "Empresa Sintética Ltda" },
        user: { nome: "Trabalhador Sintético", funcao: "Eletricista" },
      } as never,
      [],
      { save: false, output: "base64", draftWatermark: true },
    )) as { base64: string };

    expect(result?.base64).toBeTruthy();
    assertDraftNeverClaimsValid(result.base64, "trainingGenerator");
  });

  it("draft Dossier never claims to be valid, and employee dossier keeps identification CPF", async () => {
    const result = (await generateDossierPdf(
      {
        id: "dossier-real-1",
        code: "DOS-EMP-0001",
        kind: "employee",
        companyId: "company-1",
        companyName: "Empresa Sintética Ltda",
        companyCnpj: "30.261.217/0001-16",
        generatedAt: "2026-05-22T14:00:00.000Z",
        subject: {
          nome: "Trabalhador Sintético",
          cpf: "120.261.217-29",
          funcao: "Operador",
          siteName: "Obra Central",
          status: true,
        },
        summary: {
          trainings: 0,
          assignments: 0,
          pts: 0,
          cats: 0,
          officialDocuments: 0,
          pendingOfficialDocuments: 0,
        },
        trainings: [],
        assignments: [],
        pts: [],
        cats: [],
        governedDocumentLines: [],
        pendingGovernedDocumentLines: [],
        attachmentLines: [],
      } as never,
      { save: false, output: "base64", draftWatermark: true },
    )) as { base64: string };

    expect(result?.base64).toBeTruthy();
    assertDraftNeverClaimsValid(result.base64, "dossierGenerator");
    // Identification field in employee dossier preserves the full CPF
    expect(decodePdfLatin1(result.base64)).toContain("120.261.217-29");
  });

  it("signature blocks never print a full CPF (RDO masks signature CPF as ***.***.***-XX)", async () => {
    const syntheticFullCpf = "120.261.217-29";
    const result = (await generateRdoPdf(
      {
        id: "abcdef12-3456-7890-abcd-ef1234567890",
        numero: "RDO-202605-001",
        data: "2026-05-22",
        status: "aprovado",
        company_id: "company-1",
        company: { id: "company-1", razao_social: "Empresa Sintética Ltda" },
        site_id: "site-1",
        site: { id: "site-1", nome: "Obra Central" },
        responsavel_id: "user-1",
        responsavel: { id: "user-1", nome: "Carlos Silva" },
        clima_manha: "ensolarado",
        clima_tarde: "nublado",
        houve_acidente: false,
        houve_paralisacao: false,
        mao_de_obra: [],
        equipamentos: [],
        materiais_recebidos: [],
        servicos_executados: [],
        ocorrencias: [],
        assinatura_responsavel: JSON.stringify({
          nome: "Responsável Sintético 02",
          cpf: syntheticFullCpf,
          signed_at: "2026-05-22T14:00:00.000Z",
        }),
        assinatura_engenheiro: JSON.stringify({
          nome: "Responsável Sintético 03",
          cpf: "12026121729",
          signed_at: "2026-05-22T14:15:00.000Z",
        }),
        created_at: "2026-05-22T12:00:00.000Z",
        updated_at: "2026-05-22T14:20:00.000Z",
      } as never,
      { save: false, output: "base64", draftWatermark: false },
    )) as { base64: string };

    const decoded = decodePdfLatin1(result.base64);
    expect(decoded).toContain("***.***.***-29");
    expect(decoded).not.toContain(syntheticFullCpf);
    expect(decoded).not.toContain("12026121729");
  });
});
