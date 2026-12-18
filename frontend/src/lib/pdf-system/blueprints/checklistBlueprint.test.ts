import { drawChecklistBlueprint } from './checklistBlueprint';

const drawDocumentIdentityRail = jest.fn();
const drawExecutiveSummaryStrip = jest.fn();
const drawGovernanceClosingBlock = jest.fn().mockResolvedValue(undefined);
const drawMetadataGrid = jest.fn();
const drawNarrativeSection = jest.fn();
const drawSemanticTable = jest.fn();

jest.mock('../components', () => ({
  drawDocumentIdentityRail: (...args: unknown[]) =>
    drawDocumentIdentityRail(...args),
  drawExecutiveSummaryStrip: (...args: unknown[]) =>
    drawExecutiveSummaryStrip(...args),
  drawGovernanceClosingBlock: (...args: unknown[]) =>
    drawGovernanceClosingBlock(...args),
  drawMetadataGrid: (...args: unknown[]) => drawMetadataGrid(...args),
  drawNarrativeSection: (...args: unknown[]) => drawNarrativeSection(...args),
  drawSemanticTable: (...args: unknown[]) => drawSemanticTable(...args),
}));

describe('drawChecklistBlueprint', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    drawGovernanceClosingBlock.mockResolvedValue(undefined);
  });

  it('mantém o tipo Sim / Não / N/A legível na coluna correspondente', async () => {
    await drawChecklistBlueprint(
      {} as never,
      jest.fn() as never,
      {
        data: '2026-12-18',
        status: 'aberto',
        itens: [
          {
            item: 'Barreira de proteção instalada',
            tipo_resposta: 'sim_nao_na',
            status: 'sim',
            observacao: 'Conferida',
          },
        ],
      } as never,
      [] as never,
      'CHK-SINTETICO',
      'https://sgs.test.invalid/validar/CHK-SINTETICO',
    );

    const tableOptions = drawSemanticTable.mock.calls[0]?.[1] as {
      body?: string[][];
      overrides?: { columnStyles?: Record<number, { cellWidth?: number }> };
    };

    expect(tableOptions.body?.[0]?.[1]).toBe('Sim / Não / N/A');
    expect(tableOptions.overrides?.columnStyles?.[1]?.cellWidth).toBe(30);
  });
});
