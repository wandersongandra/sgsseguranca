import { applyDocumentFooter } from './pagination';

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

const MAIN_PORTRAIT_TRACE: unknown[][] = [
  ['setPage', 1],
  ['setDrawColor', 4, 5, 6],
  ['setLineWidth', 0.25],
  ['line', 12, 283.5, 198, 283.5],
  ['setFont', 'helvetica', 'bold'],
  ['setFontSize', 7],
  ['setTextColor', 7, 8, 9],
  ['text', 'SGS synthetic issuer', 12, 288.7],
  ['setFont', 'helvetica', 'normal'],
  ['setTextColor', 7, 8, 9],
  ['text', 'Gerado em 02/12/2026 12:00', 12, 292.7],
  ['setFont', 'helvetica', 'bold'],
  ['setTextColor', 7, 8, 9],
  ['text', 'ID: SYNTHETIC', 198, 288.7, { align: 'right' }],
  ['setFont', 'helvetica', 'normal'],
  ['setTextColor', 7, 8, 9],
  ['text', 'Página 1 de 1', 198, 292.7, { align: 'right' }],
];

function traceFooter(width: number, height: number) {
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
    pageWidth: width,
    pageHeight: height,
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

describe('PDF-PAG-001/013 — governança do footer APR na linha main', () => {
  it('PDF-PAG-001 mantém o footer existente dentro de A4 landscape', () => {
    const trace = traceFooter(297, 210);
    const lineY = trace.filter(([name]) => name === 'line').flatMap(([, , y1, , y2]) => [y1, y2]);
    const textY = trace.filter(([name]) => name === 'text').map(([, , , y]) => y);
    expect(lineY).toEqual([196.5, 196.5]);
    expect(textY).toEqual([201.7, 205.7, 201.7, 205.7]);
    expect(Math.max(...(lineY as number[]), ...(textY as number[]))).toBeLessThanOrEqual(210);
  });

  it.each(PORTRAIT_CONSUMERS)(
    'PDF-PAG-013 %s preserva exatamente o trace A4 portrait do main',
    () => expect(traceFooter(210, 297)).toEqual(MAIN_PORTRAIT_TRACE),
  );
});
