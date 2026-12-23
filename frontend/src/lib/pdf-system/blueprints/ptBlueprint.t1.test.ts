import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { Pt } from "@/services/ptsService";
import type { Signature } from "@/services/signaturesService";
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  createPdfContext,
  drawPtBlueprint,
  formatDateTime,
} from "../index";

function createSyntheticPtFixture(): Pt {
  return {
    id: "pt-pilot-t1-001",
    numero: "PT-PILOT-T1-2026",
    titulo: "Manutenção de rede aérea em altura ≥ 6m",
    descricao:
      "Troca de isoladores e verificação de linha de vida com bloqueio elétrico → conferência final ✓.",
    data_hora_inicio: "2026-04-10T08:00:00.000Z",
    data_hora_fim: "2026-04-10T17:00:00.000Z",
    status: "Encerrada",
    company_id: "company-pilot-1",
    site_id: "site-pilot-1",
    responsavel_id: "user-resp-1",
    apr_id: "apr-pilot-1",
    apr: { numero: "APR-2026-099" },
    company: {
      razao_social: "EMPRESA SINTÉTICA LTDA",
      cnpj: "12.345.678/0001-90",
    },
    site: { nome: "Unidade Industrial Sintética Norte" },
    responsavel: { nome: "Eng. Carlos Alberto Pereira" },
    executantes: [
      { id: "exec-1", nome: "Marcos Vinícius Lima", funcao: "Eletricista de Alta Tensão" },
      { id: "exec-2", nome: "Rafael Souza Costa", funcao: "Montador Industrial" },
    ],
    trabalho_altura: true,
    espaco_confinado: true,
    trabalho_quente: false,
    eletricidade: true,
    escavacao: false,
    initial_risk: "HIGH",
    residual_risk: "LOW",
    probability: 3,
    severity: 4,
    exposure: 2,
    control_evidence: true,
    control_description: "Isolamento físico da área e bloqueio LOTO conferido ⚠️.",
    contato_emergencia: "Brigada interna — ramal 1930",
    ponto_encontro: "Portaria Principal — Pátio Sul",
    vigia_nome: "Lucas Henrique Dias",
    epis_obrigatorios: ["Cinto paraquedista", "Detector multigás"],
    plano_resgate: "Tripé de resgate com guincho manual e equipe treinada NR-33.",
    analise_risco_rapida_checklist: [
      {
        pergunta: "Área isolada e sinalizada?",
        secao: "basica",
        resposta: "Sim",
      },
    ],
    analise_risco_rapida_observacoes: "Monitoramento contínuo O2 ≤ 23.5%.",
    recomendacoes_gerais_checklist: [
      {
        id: "rec-1",
        pergunta: "Todos os EPIs inspecionados?",
        resposta: "Sim",
        justificativa: "Conferido antes do turno",
      },
    ],
    trabalho_altura_checklist: [
      {
        id: "alt-1",
        pergunta: "Ponto de ancoragem certificado?",
        resposta: "Sim",
        justificativa: "Laudo válido até 2027",
      },
    ],
    trabalho_eletrico_checklist: [
      {
        id: "ele-1",
        pergunta: "Desenergização e aterramento temporário?",
        resposta: "Sim",
      },
    ],
    trabalho_espaco_confinado_checklist: [
      {
        id: "ec-1",
        pergunta: "Monitoramento contínuo ativo?",
        resposta: "Sim",
      },
    ],
    medicoes_atmosfericas: [
      {
        id: "med-1",
        hora: "08:15",
        oxigenio: 20.9,
        inflamaveis_lel: 0,
        co: 1,
        h2s: 0,
        instrumento: "Detector MX6-PILOT",
        responsavel: "Lucas Henrique Dias",
      },
    ],
    encerrado_por: { nome: "Eng. Carlos Alberto Pereira" },
    data_hora_real_fim: "2026-04-10T16:45:00.000Z",
    condicao_area_encerramento: "Área limpa, desenergização revertida e liberada.",
    observacoes_encerramento: "Atividade concluída sem desvios.",
    created_at: "2026-04-10T07:30:00.000Z",
    updated_at: "2026-04-10T16:50:00.000Z",
  } as unknown as Pt;
}

function createSyntheticSignatures(): Signature[] {
  return [
    {
      id: "sig-1",
      user_id: "user-resp-1",
      type: "responsavel",
      signed_at: "2026-04-10T07:55:00.000Z",
      user: { nome: "Eng. Carlos Alberto Pereira", funcao: "Engenheiro de Segurança" },
    },
    {
      id: "sig-2",
      user_id: "exec-1",
      type: "executante",
      signed_at: "2026-04-10T07:58:00.000Z",
      user: { nome: "Marcos Vinícius Lima", funcao: "Eletricista de Alta Tensão" },
    },
  ] as unknown as Signature[];
}

async function renderPtAndCollectText(
  pt: Pt,
  signatures: Signature[],
  validationUrl: string,
  draft: boolean,
): Promise<{ text: string; pages: number }> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const drawnChunks: string[] = [];
  const baseText = doc.text.bind(doc);
  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => {
    const items = Array.isArray(text) ? text : [String(text)];
    drawnChunks.push(...items.map((item) => String(item)));
    return (baseText as (...args: unknown[]) => jsPDF)(
      text,
      x,
      y,
      options,
      transform,
    );
  }) as jsPDF["text"];

  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, "compliance");
  ctx.isDraft = draft;

  const company = (pt as Pt & { company?: { razao_social?: string } }).company;
  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: "PERMISSÃO DE TRABALHO",
    subtitle: "",
    code: pt.numero,
    codeLabel: "Número da PT",
    date: formatDateTime(pt.data_hora_inicio),
    status: pt.status,
    version: "1",
    company: company?.razao_social || pt.company_id,
    site: pt.site?.nome,
    logoUrl: null,
  });

  await drawPtBlueprint(ctx, autoTable, pt, signatures, pt.numero, validationUrl);

  applyFooterGovernance(ctx, {
    code: pt.numero,
    generatedAt: formatDateTime("2026-04-10T17:05:00.000Z"),
    draft,
  });

  return {
    text: drawnChunks.join(" ").replace(/\s+/g, " ").trim(),
    pages: doc.getNumberOfPages(),
  };
}

describe("T1 & T5 PT Pilot Fidelity", () => {
  it("preserva todos os valores da fixture sintética, URL completa de verificação e aplica fallback WinAnsi sem mutar a entrada", async () => {
    const pt = createSyntheticPtFixture();
    const originalSnapshot = JSON.stringify(pt);
    const signatures = createSyntheticSignatures();
    const validationUrl =
      "https://app.sgs.example/validar/PT-PILOT-T1-2026?token=AAAA-BBBB-CCCC-DDDD&module=pt&mode=code";

    const { text, pages } = await renderPtAndCollectText(
      pt,
      signatures,
      validationUrl,
      false,
    );

    expect(pages).toBeGreaterThanOrEqual(2);
    // Input object must NEVER be mutated
    expect(JSON.stringify(pt)).toBe(originalSnapshot);

    // Every synthetic fixture value must appear in rendered text (with WinAnsi map applied)
    const expectedValues = [
      "PERMISSÃO DE TRABALHO",
      "EMPRESA SINTÉTICA LTDA",
      "12.345.678/0001-90",
      "PT-PILOT-T1-2026",
      "Manutenção de rede aérea em altura >= 6m",
      "conferência final OK.",
      "Unidade Industrial Sintética Norte",
      "Eng. Carlos Alberto Pereira",
      "APR-2026-099",
      "Marcos Vinícius Lima",
      "Eletricista de Alta Tensão",
      "Rafael Souza Costa",
      "Montador Industrial",
      "Isolamento físico da área e bloqueio LOTO conferido ?.",
      "Brigada interna - ramal 1930",
      "Portaria Principal - Pátio Sul",
      "Lucas Henrique Dias",
      "Tripé de resgate com guincho manual e equipe treinada NR-33.",
      "Monitoramento contínuo O2 <= 23.5%.",
      "Ponto de ancoragem certificado?",
      "Laudo válido até 2027",
      "Detector MX6-PILOT",
      "Área limpa, desenergização revertida e liberada.",
      "Atividade concluída sem desvios.",
      "Emitido pelo SGS",
      "Página 1 de",
    ];

    for (const value of expectedValues) {
      expect(text).toContain(value);
    }

    // Full verification URL (allowing line-wrap whitespace introduced by splitTextToSize)
    const compactText = text.replace(/\s+/g, "");
    expect(compactText).toContain(validationUrl);
  });

  it("renderiza rascunho com marca d'água sem perder valores da fixture", async () => {
    const pt = { ...createSyntheticPtFixture(), status: "Pendente" } as Pt;
    const validationUrl =
      "https://app.sgs.example/validar/PT-PILOT-T1-2026?module=pt&mode=code";

    const { text } = await renderPtAndCollectText(pt, [], validationUrl, true);
    expect(text).toContain("RASCUNHO");
    expect(text).toContain("PT-PILOT-T1-2026");
    expect(text).toContain("EMPRESA SINTÉTICA LTDA");
    expect(text).toContain(
      "Rascunho, sem validade como documento oficial. O QR Code de verificação é gerado na emissão oficial.",
    );
    expect(text.replace(/\s+/g, "")).not.toContain(validationUrl);
  });
});
