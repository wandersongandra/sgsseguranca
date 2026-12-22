import {
  buildMonthlyReportMetadata,
  generateMonthlyReportPdf,
  paginateMonthlyReportLines,
  type MonthlyReportPdfSource,
} from './monthlyReportGenerator';

const SYNTHETIC_LOGO_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function decodePdfLatin1(base64: string): string {
  return Buffer.from(base64, 'base64').toString('latin1');
}

function normalizeForAssertion(raw: string): string {
  return raw
    .replace(/\\([()\\])/g, '$1')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const baseReport: MonthlyReportPdfSource = {
  id: 'report-123',
  titulo: 'Fechamento mensal de conformidade',
  mes: 3,
  ano: 2026,
  companyName: 'Empresa Teste LTDA',
  estatisticas: {
    aprs_count: 4,
    pts_count: 2,
    dds_count: 6,
    checklists_count: 8,
    trainings_count: 3,
    epis_expired_count: 0,
  },
  analise_gandra: 'Analise curta.',
  created_at: '2026-03-14T12:30:00.000Z',
};

describe('monthlyReportGenerator', () => {
  it('includes explicit company metadata', () => {
    const metadata = buildMonthlyReportMetadata(baseReport, '14/03/2026 às 09:30');

    expect(metadata).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'Empresa',
          value: 'Empresa Teste LTDA',
        }),
      ]),
    );
  });

  it('paginates long analysis lines without dropping content', () => {
    const lines = Array.from({ length: 120 }, (_, index) => `Linha ${index + 1}`);
    const pages = paginateMonthlyReportLines(lines, 20, 30);

    expect(pages).toHaveLength(5);
    expect(pages.flat()).toEqual(lines);
  });

  it('generates a pdf for long analysis content without throwing', () => {
    const longReport: MonthlyReportPdfSource = {
      ...baseReport,
      analise_gandra: new Array(220)
        .fill('A analise mensal consolidou registros, treinamentos e foco corretivo.')
        .join(' '),
    };

    const result = generateMonthlyReportPdf(longReport, {
      save: false,
      output: 'base64',
    });

    expect(result).toEqual(
      expect.objectContaining({
        filename: expect.stringContaining('Relatorio_SGS_Gestao_Seguranca_Trabalho'),
        base64: expect.any(String),
      }),
    );
    expect(result?.base64.length).toBeGreaterThan(100);
  });

  it('marca cabeçalho, rodapé, marca d agua e texto de fechamento como rascunho quando draftWatermark é true', () => {
    const result = generateMonthlyReportPdf(baseReport, {
      save: false,
      output: 'base64',
      draftWatermark: true,
    });

    expect(result?.base64).toBeTruthy();
    const raw = decodePdfLatin1(result!.base64);
    const normalized = normalizeForAssertion(raw);

    // Cabeçalho, marca d'água e rodapé de rascunho
    expect(normalized).toContain('rascunho');
    expect(normalized).toContain('rascunho - nao e documento oficial');
    expect(normalized).toContain('previa - documento nao oficial');
    // Texto de fechamento de rascunho
    expect(normalized).toContain('previa local nao oficial');

    // Nunca se apresenta como documento oficial / eletrônico SGS no modo rascunho
    expect(normalized).not.toContain('(documento oficial)');
    expect(normalized).not.toContain('documento eletronico sgs');
    expect(normalized).not.toContain('emitido pelo sistema sgs');
    expect(normalized).not.toContain('documento final valido');
    expect(normalized).not.toContain('documento valido');
  });

  it('renderiza a logo da empresa no cabeçalho quando companyLogoUrl é informada', () => {
    const withoutLogo = generateMonthlyReportPdf(
      { ...baseReport, companyLogoUrl: null },
      { save: false, output: 'base64', draftWatermark: true },
    );
    const withLogo = generateMonthlyReportPdf(
      { ...baseReport, companyLogoUrl: SYNTHETIC_LOGO_DATA_URL },
      { save: false, output: 'base64', draftWatermark: true },
    );

    expect(withoutLogo?.base64).toBeTruthy();
    expect(withLogo?.base64).toBeTruthy();
    expect(decodePdfLatin1(withoutLogo!.base64)).not.toContain('/Subtype /Image');
    expect(decodePdfLatin1(withLogo!.base64)).toContain('/Subtype /Image');
  });
});
