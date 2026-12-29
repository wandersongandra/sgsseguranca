import { drawPtBlueprint } from "./ptBlueprint";

const drawGovernanceClosingBlock = jest.fn().mockResolvedValue(undefined);
const drawMetadataGrid = jest.fn();
const drawNarrativeSection = jest.fn();
const drawChecklistTable = jest.fn();
const drawParticipantTable = jest.fn();
const drawEvidenceGallery = jest.fn().mockResolvedValue(undefined);
const drawSemanticTable = jest.fn();

jest.mock("../components", () => ({
  drawGovernanceClosingBlock: (...args: unknown[]) =>
    drawGovernanceClosingBlock(...args),
  drawMetadataGrid: (...args: unknown[]) => drawMetadataGrid(...args),
  drawNarrativeSection: (...args: unknown[]) => drawNarrativeSection(...args),
  drawEvidenceGallery: (...args: unknown[]) => drawEvidenceGallery(...args),
  drawSemanticTable: (...args: unknown[]) => drawSemanticTable(...args),
}));

jest.mock("../tables", () => ({
  drawChecklistTable: (...args: unknown[]) => drawChecklistTable(...args),
  drawParticipantTable: (...args: unknown[]) => drawParticipantTable(...args),
}));

describe("drawPtBlueprint", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("renders only the checklist groups enabled for the PT activity flags", async () => {
    await drawPtBlueprint(
      {} as never,
      jest.fn() as never,
      {
        id: "pt-1",
        numero: "PT-001",
        titulo: "Manutenção em altura",
        descricao: "Troca de luminária",
        data_hora_inicio: "2026-03-16T08:00:00.000Z",
        data_hora_fim: "2026-03-16T12:00:00.000Z",
        status: "Pendente",
        company_id: "company-1",
        site_id: "site-1",
        responsavel_id: "user-1",
        executantes: [{ id: "user-1", nome: "João", funcao: "Eletricista" }],
        trabalho_altura: true,
        espaco_confinado: false,
        trabalho_quente: false,
        eletricidade: false,
        escavacao: false,
        trabalho_altura_checklist: [
          { id: "a", pergunta: "Linha de vida", resposta: "Sim" },
        ],
        trabalho_eletrico_checklist: [
          { id: "b", pergunta: "Bloqueio", resposta: "Sim" },
        ],
        trabalho_quente_checklist: [
          { id: "c", pergunta: "Extintor", resposta: "Sim" },
        ],
        trabalho_espaco_confinado_checklist: [
          { id: "d", pergunta: "Atmosfera", resposta: "Sim" },
        ],
        trabalho_escavacao_checklist: [
          { id: "e", pergunta: "Escoramento", resposta: "Sim" },
        ],
        created_at: "2026-03-16T08:00:00.000Z",
        updated_at: "2026-03-16T08:00:00.000Z",
        site: { nome: "Obra Norte" },
        responsavel: { nome: "Responsável" },
      } as never,
      [],
      "PT-2026-001",
      "https://example.com/verify/PT-2026-001",
    );

    expect(drawChecklistTable).toHaveBeenCalledTimes(1);
    expect(drawChecklistTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "Checklist trabalho em altura",
      expect.anything(),
      expect.anything(),
    );
    expect(drawParticipantTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "Equipe executante (1)",
      [
        expect.objectContaining({
          name: "João",
          role: "Eletricista",
        }),
      ],
    );
  });

  it("keeps rendering a legacy checklist group with meaningful answers when flags are absent", async () => {
    await drawPtBlueprint(
      {} as never,
      jest.fn() as never,
      {
        id: "pt-legacy",
        numero: "PT-LEG-1",
        titulo: "PT legada",
        descricao: "Documento legado",
        data_hora_inicio: "2026-03-16T08:00:00.000Z",
        data_hora_fim: "2026-03-16T12:00:00.000Z",
        status: "Aprovada",
        company_id: "company-1",
        site_id: "site-1",
        responsavel_id: "user-1",
        executantes: [],
        trabalho_altura: false,
        espaco_confinado: false,
        trabalho_quente: false,
        eletricidade: false,
        escavacao: false,
        trabalho_altura_checklist: [{ id: "a", pergunta: "Linha de vida" }],
        trabalho_eletrico_checklist: [
          { id: "b", pergunta: "Bloqueio", resposta: "Sim" },
        ],
        trabalho_quente_checklist: [{ id: "c", pergunta: "Extintor" }],
        trabalho_espaco_confinado_checklist: [
          { id: "d", pergunta: "Atmosfera" },
        ],
        trabalho_escavacao_checklist: [{ id: "e", pergunta: "Escoramento" }],
        created_at: "2026-03-16T08:00:00.000Z",
        updated_at: "2026-03-16T08:00:00.000Z",
      } as never,
      [],
      "PT-LEG-2026-001",
      "https://example.com/verify/PT-LEG-2026-001",
    );

    expect(drawChecklistTable).toHaveBeenCalledTimes(1);
    expect(drawChecklistTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "Checklist trabalho elétrico",
      expect.anything(),
      expect.anything(),
    );
  });

  const basePt = {
    id: "pt-nr",
    numero: "PT-NR-1",
    titulo: "PT normativa",
    descricao: "Atividade em espaço confinado",
    data_hora_inicio: "2026-03-16T08:00:00.000Z",
    data_hora_fim: "2026-03-16T12:00:00.000Z",
    status: "Aprovada",
    company_id: "company-1",
    site_id: "site-1",
    responsavel_id: "user-1",
    executantes: [],
    trabalho_altura: false,
    espaco_confinado: true,
    trabalho_quente: false,
    eletricidade: false,
    escavacao: false,
    trabalho_espaco_confinado_checklist: [
      { id: "d", pergunta: "Atmosfera", resposta: "Sim" },
    ],
    created_at: "2026-03-16T08:00:00.000Z",
    updated_at: "2026-03-16T08:00:00.000Z",
  };

  it("renders emergency/rescue grid and medições table when data is present", async () => {
    await drawPtBlueprint(
      {} as never,
      jest.fn() as never,
      {
        ...basePt,
        contato_emergencia: "Brigada (11) 99999-0000",
        plano_resgate: "Equipe própria com tripé",
        vigia_nome: "Pedro Lima",
        epis_obrigatorios: ["Cinto", "Detector"],
        medicoes_atmosfericas: [
          {
            id: "m1",
            hora: "08:30",
            oxigenio: 20.9,
            inflamaveis_lel: 0,
            co: 2,
            h2s: 0,
            instrumento: "MX6",
            responsavel: "Fabio",
          },
        ],
      } as never,
      [],
      "PT-NR-2026-001",
      "https://example.com/verify/PT-NR-2026-001",
    );

    expect(drawMetadataGrid).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: "Emergência, resgate e EPIs" }),
    );
    expect(drawNarrativeSection).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: "Plano de resgate" }),
    );
    expect(drawSemanticTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: "Medições atmosféricas (NR-33)" }),
    );
  });

  it("skips emergency grid, medições and gallery when data is absent", async () => {
    await drawPtBlueprint(
      {} as never,
      jest.fn() as never,
      { ...basePt, espaco_confinado: false, trabalho_espaco_confinado_checklist: [] } as never,
      [],
      "PT-NR-2026-002",
      "https://example.com/verify/PT-NR-2026-002",
    );

    expect(drawMetadataGrid).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: "Emergência, resgate e EPIs" }),
    );
    expect(drawSemanticTable).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: "Medições atmosféricas (NR-33)" }),
    );
    expect(drawEvidenceGallery).not.toHaveBeenCalled();
  });

  it("renders evidence gallery with fase labels and closure block only for Encerrada", async () => {
    const resolveEvidencePhotoDataUrl = jest
      .fn()
      .mockResolvedValue("data:image/png;base64,abc");

    await drawPtBlueprint(
      {} as never,
      jest.fn() as never,
      {
        ...basePt,
        status: "Encerrada",
        fotos_evidencia: [
          {
            ref: "gst:pt-photo:x",
            fase: "antes",
            legenda: "Área isolada",
            uploaded_at: "2026-03-16T07:30:00.000Z",
          },
        ],
        encerrado_por: { nome: "Mariana" },
        data_hora_real_fim: "2026-03-16T11:45:00.000Z",
        condicao_area_encerramento: "Limpa e liberada",
        observacoes_encerramento: "Sem pendências",
      } as never,
      [],
      "PT-NR-2026-003",
      "https://example.com/verify/PT-NR-2026-003",
      { resolveEvidencePhotoDataUrl },
    );

    expect(drawEvidenceGallery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        title: "Evidências fotográficas da área",
        items: [
          expect.objectContaining({
            title: "Antes da atividade",
            description: "Área isolada",
          }),
        ],
      }),
    );
    expect(drawMetadataGrid).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: "Encerramento e devolução da área" }),
    );
    expect(drawNarrativeSection).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: "Observações de encerramento" }),
    );
  });

  it("does not render closure block when PT is not Encerrada even with closure fields", async () => {
    await drawPtBlueprint(
      {} as never,
      jest.fn() as never,
      {
        ...basePt,
        status: "Aprovada",
        condicao_area_encerramento: "Limpa e liberada",
      } as never,
      [],
      "PT-NR-2026-004",
      "https://example.com/verify/PT-NR-2026-004",
    );

    expect(drawMetadataGrid).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: "Encerramento e devolução da área" }),
    );
  });

  it("exposes readiness blockers and coerces governance copy in draft mode", async () => {
    await drawPtBlueprint(
      { isDraft: true } as never,
      jest.fn() as never,
      {
        ...basePt,
        numero: "PT-READY-1",
        status: "Pendente",
        executantes: [],
        contato_emergencia: "",
        plano_resgate: "",
        vigia_nome: "",
        medicoes_atmosfericas: [],
        fotos_evidencia: [],
      } as never,
      [],
      "PT-READY-1",
      "https://example.com/verify/PT-READY-1",
    );

    expect(drawSemanticTable).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: "Bloqueios antes da liberação" }),
    );
    expect(drawGovernanceClosingBlock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        draft: true,
        subtitle: "Confira esta PT pelo QR Code ou pelo link.",
      }),
    );

    const identCall = drawMetadataGrid.mock.calls.find(
      ([, config]) => config?.title === "Identificação e liberação",
    )?.[1] as { fields?: Array<{ label: string; value?: string }> };
    const identLabels = identCall.fields?.map((f) => f.label) ?? [];
    expect(identLabels).toContain("Vigência");
    expect(identLabels).toContain("Prontidão");
    expect(identLabels).not.toContain("Início");
    expect(identLabels).not.toContain("Fim");
    expect(identLabels).not.toContain("APR vinculada");

    const riskCall = drawMetadataGrid.mock.calls.find(
      ([, config]) => config?.title === "Risco, APR e controles",
    )?.[1] as { fields?: Array<{ label: string; value?: string }> };
    const riskLabels = riskCall.fields?.map((f) => f.label) ?? [];
    expect(riskLabels).toContain("APR vinculada");
    expect(riskLabels).not.toContain("Status de liberação");
  });

  it.each(["Aprovada", "Encerrada", "Expirada", "Cancelada"] as const)(
    "omits blockers table and readiness status cells when PT is %s while keeping factual counts",
    async (status) => {
      await drawPtBlueprint(
        {} as never,
        jest.fn() as never,
        {
          ...basePt,
          status,
          apr: { numero: "APR-01", titulo: "APR vinculada de altura" },
          executantes: [{ id: "u-1", nome: "Pessoa 1" }],
          contato_emergencia: "",
          plano_resgate: "",
          vigia_nome: "",
          medicoes_atmosfericas: [],
          fotos_evidencia: [],
          trabalho_altura: true,
          trabalho_altura_checklist: [
            { id: "colaboradores_aptos", pergunta: "Aptos?", resposta: "Não" },
          ],
        } as never,
        [],
        `PT-CLOSED-${status}`,
        `https://example.com/verify/PT-CLOSED-${status}`,
      );

      expect(drawSemanticTable).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ title: "Bloqueios antes da liberação" }),
      );

      const identCall = drawMetadataGrid.mock.calls.find(
        ([, config]) => config?.title === "Identificação e liberação",
      )?.[1] as { fields?: Array<{ label: string; value?: string }> };
      const identLabels = identCall.fields?.map((f) => f.label) ?? [];
      expect(identLabels).not.toContain("Prontidão");
      expect(identLabels).not.toContain("Início");
      expect(identLabels).not.toContain("Fim");
      expect(identLabels).not.toContain("APR vinculada");

      const riskCall = drawMetadataGrid.mock.calls.find(
        ([, config]) => config?.title === "Risco, APR e controles",
      )?.[1] as { fields?: Array<{ label: string; value?: string }> };
      const riskLabels = riskCall.fields?.map((f) => f.label) ?? [];
      expect(riskLabels).toContain("APR vinculada");
      expect(riskLabels).not.toContain("Status de liberação");

      const opsCall = drawMetadataGrid.mock.calls.find(
        ([, config]) => config?.title === "Prontidão operacional",
      )?.[1] as { fields?: Array<{ label: string; value?: string }> };
      expect(opsCall).toBeDefined();

      const allValues = drawMetadataGrid.mock.calls.flatMap(
        ([, config]) =>
          (
            config as { fields?: Array<{ value?: string | number }> }
          )?.fields?.map((f) => String(f.value ?? "")) ?? [],
      );
      for (const value of allValues) {
        expect(value).not.toMatch(/Bloqueada|Com pendências|Pronta/);
      }
    },
  );

  it("formats singular/plural readiness messages and residual risk codes in Portuguese", async () => {
    await drawPtBlueprint(
      { isDraft: true } as never,
      jest.fn() as never,
      {
        ...basePt,
        status: "Pendente",
        espaco_confinado: false,
        trabalho_altura: true,
        trabalho_altura_checklist: [
          { id: "colaboradores_aptos", pergunta: "Aptos?" },
          { id: "linha_vida", pergunta: "Linha de vida", resposta: "Não" },
        ],
        executantes: [{ id: "user-1", nome: "Pessoa 1" }],
        residual_risk: "CRITICAL",
      } as never,
      [],
      "PT-PLURAL-1",
      "https://example.com/verify/PT-PLURAL-1",
    );

    const blockersTableSingular = drawSemanticTable.mock.calls.find(
      ([, config]) => config?.title === "Bloqueios antes da liberação",
    )?.[1] as { body?: string[][] };
    const singularIssues = (blockersTableSingular?.body ?? []).map(
      (row) => row[0] ?? "",
    );
    expect(singularIssues).toContain("1 item de checklist sem resposta.");
    expect(singularIssues).toContain(
      "1 resposta bloqueante exige revisão (medida de controle ou motivo de N/A).",
    );
    expect(singularIssues).toContain("1 assinatura pendente.");
    expect(singularIssues.join(" ")).not.toMatch(/\(s\)|\(ns\)/);

    const riskCall = drawMetadataGrid.mock.calls.find(
      ([, config]) => config?.title === "Risco, APR e controles",
    )?.[1] as { fields?: Array<{ label: string; value?: string }> };
    const residualField = riskCall.fields?.find(
      (f) => f.label === "Risco residual",
    );
    expect(residualField?.value).toBe("Crítico");

    jest.clearAllMocks();
    await drawPtBlueprint(
      { isDraft: true } as never,
      jest.fn() as never,
      {
        ...basePt,
        status: "Pendente",
        espaco_confinado: false,
        trabalho_altura: true,
        trabalho_altura_checklist: [
          { id: "colaboradores_aptos", pergunta: "Aptos?" },
          { id: "protecao_area", pergunta: "Proteção?" },
          { id: "linha_vida", pergunta: "Linha de vida", resposta: "Não" },
          { id: "ancoragem", pergunta: "Ancoragem", resposta: "Não" },
        ],
        executantes: [{ id: "u-2", nome: "Pessoa 2" }],
      } as never,
      [],
      "PT-PLURAL-2",
      "https://example.com/verify/PT-PLURAL-2",
    );

    const blockersTablePlural = drawSemanticTable.mock.calls.find(
      ([, config]) => config?.title === "Bloqueios antes da liberação",
    )?.[1] as { body?: string[][] };
    const pluralIssues = (blockersTablePlural?.body ?? []).map(
      (row) => row[0] ?? "",
    );
    expect(pluralIssues).toContain("2 itens de checklist sem resposta.");
    expect(pluralIssues).toContain(
      "2 respostas bloqueantes exigem revisão (medida de controle ou motivo de N/A).",
    );
    expect(pluralIssues).toContain("2 assinaturas pendentes.");
    expect(pluralIssues.join(" ")).not.toMatch(/\(s\)|\(ns\)/);

    for (const [code, label] of [
      ["LOW", "Baixo"],
      ["MEDIUM", "Médio"],
      ["HIGH", "Alto"],
      ["CRITICAL", "Crítico"],
    ] as const) {
      jest.clearAllMocks();
      await drawPtBlueprint(
        {} as never,
        jest.fn() as never,
        {
          ...basePt,
          status: "Aprovada",
          residual_risk: code,
        } as never,
        [],
        `PT-RISK-${code}`,
        `https://example.com/verify/PT-RISK-${code}`,
      );
      const grid = drawMetadataGrid.mock.calls.find(
        ([, config]) => config?.title === "Risco, APR e controles",
      )?.[1] as { fields?: Array<{ label: string; value?: string }> };
      expect(
        grid.fields?.find((f) => f.label === "Risco residual")?.value,
      ).toBe(label);
    }
  });
});
