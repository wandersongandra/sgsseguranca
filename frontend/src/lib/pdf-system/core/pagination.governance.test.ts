import { applyDocumentFooter, applyDraftWatermark } from './pagination';

const PORTRAIT_CONSUMERS = [
  'APR',
  'ARR',
  'Audit',
  'CAT',
  'Checklist',
  'Daily report',
  'DDS',
  'DID',
  'Dossier',
  'Monthly report',
  'Nonconformity',
  'PT',
  'RDO',
  'Training',
] as const;

const PORTRAIT_RULE_Y = 297 - 13.5;
const PORTRAIT_PRIMARY_TEXT_Y = 297 - 8.3;
const PORTRAIT_SECONDARY_TEXT_Y = 297 - 4.3;

const PDF_446_PORTRAIT_TRACE: unknown[][] = [
  ['setPage', 1],
  ['setDrawColor', 1, 2, 3],
  ['setLineWidth', 0.4],
  ['line', 12, PORTRAIT_RULE_Y, 36, PORTRAIT_RULE_Y],
  ['setDrawColor', 4, 5, 6],
  ['setLineWidth', 0.16],
  ['line', 38, PORTRAIT_RULE_Y, 198, PORTRAIT_RULE_Y],
  ['setFont', 'helvetica', 'bold'],
  ['setFontSize', 7],
  ['setTextColor', 7, 8, 9],
  ['text', 'SGS synthetic issuer', 12, PORTRAIT_PRIMARY_TEXT_Y],
  ['setFont', 'courier', 'normal'],
  ['setFontSize', 6.6],
  ['setTextColor', 10, 11, 12],
  ['text', 'ID SYNTHETIC', 105, PORTRAIT_PRIMARY_TEXT_Y, { align: 'center' }],
  ['setFont', 'helvetica', 'normal'],
  ['setFontSize', 7],
  ['setTextColor', 10, 11, 12],
  ['text', 'Página 1 de 1', 198, PORTRAIT_PRIMARY_TEXT_Y, { align: 'right' }],
  ['text', 'Gerado em 02/12/2026 12:00', 12, PORTRAIT_SECONDARY_TEXT_Y],
  ['text', 'Documento eletrônico SGS', 198, PORTRAIT_SECONDARY_TEXT_Y, { align: 'right' }],
];

function traceFooter(width: number, height: number, contextWidth = width, contextHeight = height) {
  const trace: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) =>
      trace.push([name, ...args]);
  const doc = {
    internal: { pageSize: { getWidth: () => width, getHeight: () => height } },
    getNumberOfPages: () => 1,
    setPage: record('setPage'),
    setDrawColor: record('setDrawColor'),
    setLineWidth: record('setLineWidth'),
    line: record('line'),
    setFont: record('setFont'),
    setFontSize: record('setFontSize'),
    setTextColor: record('setTextColor'),
    text: record('text'),
  };
  const context = {
    doc,
    pageWidth: contextWidth,
    pageHeight: contextHeight,
    margin: 12,
    contentWidth: width - 24,
    y: 22,
    theme: {
      tone: {
        brand: [1, 2, 3],
        border: [4, 5, 6],
        textSecondary: [7, 8, 9],
        textMuted: [10, 11, 12],
      },
      typography: { caption: 7 },
    },
  } as never;

  applyDocumentFooter(context, {
    code: 'SYNTHETIC',
    generatedAt: '02/12/2026 12:00',
    issuer: 'SGS synthetic issuer',
    draft: false,
  });
  return trace;
}

function traceDraftWatermark() {
  const trace: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) =>
      trace.push([name, ...args]);
  const doc = {
    getNumberOfPages: () => 1,
    setPage: record('setPage'),
    setFont: record('setFont'),
    setFontSize: record('setFontSize'),
    setTextColor: record('setTextColor'),
    text: record('text'),
  };
  applyDraftWatermark({
    doc,
    pageWidth: 210,
    pageHeight: 297,
  } as never);
  return trace;
}

describe('PDF-PAG-001/013 — governança do footer do core PDF', () => {
  it('PDF-PAG-001 mantém o footer dentro de A4 landscape', () => {
    const trace = traceFooter(297, 210);
    const lineY = trace.filter(([name]) => name === 'line').flatMap(([, , y1, , y2]) => [y1, y2]);
    const textY = trace.filter(([name]) => name === 'text').map(([, , , y]) => y);

    expect(lineY).toEqual([210 - 13.5, 210 - 13.5, 210 - 13.5, 210 - 13.5]);
    expect(textY).toEqual([210 - 8.3, 210 - 8.3, 210 - 8.3, 210 - 4.3, 210 - 4.3]);
    expect(Math.max(...(lineY as number[]), ...(textY as number[]))).toBeLessThanOrEqual(210);
  });

  it('PDF-PAG-001 usa a geometria ativa e preserva o estilo do rodapé do #522', () => {
    const trace = traceFooter(297, 210, 210, 297);
    const lineCalls = trace.filter(([name]) => name === 'line');
    const textCalls = trace.filter(([name]) => name === 'text');

    expect(lineCalls.map(([, x1, y1, x2, y2]) => [x1, y1, x2, y2])).toEqual([
      [12, 196.5, 36, 196.5],
      [38, 196.5, 285, 196.5],
    ]);
    expect(textCalls.map(([, , x, y]) => [x, y])).toEqual([
      [12, 201.7],
      [148.5, 201.7],
      [285, 201.7],
      [12, 205.7],
      [285, 205.7],
    ]);
  });

  it('mantém o aviso de rascunho em uma linha dentro da área do rodapé', () => {
    const draftTextCalls = traceDraftWatermark().filter(
      ([name, content]) =>
        name === 'text' && content === 'RASCUNHO — NÃO É DOCUMENTO OFICIAL',
    );

    expect(draftTextCalls).toHaveLength(2);
    expect(draftTextCalls[1]).toEqual([
      'text',
      'RASCUNHO — NÃO É DOCUMENTO OFICIAL',
      105,
      297 - 4.3,
      { align: 'center' },
    ]);
  });

  it.each(PORTRAIT_CONSUMERS)('PDF-PAG-013 %s preserva exatamente o trace portrait do #446', () =>
    expect(traceFooter(210, 297)).toEqual(PDF_446_PORTRAIT_TRACE),
  );
});
