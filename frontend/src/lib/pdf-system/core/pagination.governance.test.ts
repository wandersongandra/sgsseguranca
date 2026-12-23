import { jsPDF } from 'jspdf';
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
  'PT',
  'RDO',
  'Training',
] as const;

const PORTRAIT_RULE_Y = 297 - 13.5;
const PORTRAIT_PRIMARY_TEXT_Y = 297 - 8.3;
const PORTRAIT_SECONDARY_TEXT_Y = 297 - 4.3;

const STANDARD_PORTRAIT_TRACE: unknown[][] = [
  ['setPage', 1],
  ['setDrawColor', 203, 213, 225],
  ['setLineWidth', 0.18],
  ['line', 12, PORTRAIT_RULE_Y, 198, PORTRAIT_RULE_Y],
  ['setFont', 'helvetica', 'bold'],
  ['setFontSize', 7],
  ['setTextColor', 15, 23, 42],
  ['text', 'Emitido pelo SGS', 12, PORTRAIT_PRIMARY_TEXT_Y],
  ['setFont', 'courier', 'normal'],
  ['setFontSize', 7],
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

    expect(lineY).toEqual([210 - 13.5, 210 - 13.5]);
    expect(textY).toEqual([210 - 8.3, 210 - 8.3, 210 - 8.3, 210 - 4.3, 210 - 4.3]);
    expect(Math.max(...(lineY as number[]), ...(textY as number[]))).toBeLessThanOrEqual(210);
  });

  it('PDF-PAG-001 usa a geometria ativa e preserva o estilo padrão do rodapé', () => {
    const trace = traceFooter(297, 210, 210, 297);
    const lineCalls = trace.filter(([name]) => name === 'line');
    const textCalls = trace.filter(([name]) => name === 'text');

    expect(lineCalls.map(([, x1, y1, x2, y2]) => [x1, y1, x2, y2])).toEqual([
      [12, 196.5, 285, 196.5],
    ]);
    expect(textCalls.map(([, , x, y]) => [x, y])).toEqual([
      [12, 201.7],
      [148.5, 201.7],
      [285, 201.7],
      [12, 205.7],
      [285, 205.7],
    ]);
  });

  it('desenha marca d’água RASCUNHO inteiramente dentro da página em portrait e landscape (jsPDF real)', () => {
    for (const [orientation, width, height] of [
      ['portrait', 210, 297],
      ['landscape', 297, 210],
    ] as const) {
      const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
      const textCalls: Array<{ text: string; x: number; y: number; options?: { align?: string; angle?: number } }> = [];
      const origText = doc.text.bind(doc) as (...args: unknown[]) => unknown;
      doc.text = ((text: string | string[], x: number, y: number, options?: { align?: string; angle?: number }) => {
        textCalls.push({ text: Array.isArray(text) ? text.join(' ') : String(text), x, y, options });
        return origText(text, x, y, options);
      }) as typeof doc.text;

      applyDraftWatermark({
        doc: doc as never,
        pageWidth: width,
        pageHeight: height,
      } as never);

      const watermark = textCalls.find((call) => call.text === 'RASCUNHO');
      expect(watermark).toBeDefined();
      expect(watermark?.options?.angle).toBe(45);
      expect(watermark?.options?.align).toBeUndefined();

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(90);
      const t = doc.getTextWidth('RASCUNHO');
      const c = 90 * 0.3528 * 0.72;
      const cos45 = Math.SQRT1_2;
      const x0 = watermark!.x;
      const y0 = watermark!.y;
      const corners = [
        [x0, y0],
        [x0 + t * cos45, y0 - t * cos45],
        [x0 - c * cos45, y0 - c * cos45],
        [x0 + (t - c) * cos45, y0 - (t + c) * cos45],
      ];
      for (const [cx, cy] of corners) {
        expect(cx).toBeGreaterThanOrEqual(0);
        expect(cx).toBeLessThanOrEqual(width);
        expect(cy).toBeGreaterThanOrEqual(0);
        expect(cy).toBeLessThanOrEqual(height);
      }
    }
  });

  it('mantém o aviso de rascunho em uma linha dentro da área do rodapé', () => {
    const trace = traceDraftWatermark();
    const watermarkCalls = trace.filter(
      ([name, content]) => name === 'text' && content === 'RASCUNHO',
    );
    const disclaimerCalls = trace.filter(
      ([name, content]) =>
        name === 'text' && content === 'RASCUNHO — NÃO É DOCUMENTO OFICIAL',
    );

    expect(watermarkCalls).toHaveLength(1);
    expect(disclaimerCalls).toHaveLength(1);
    expect(disclaimerCalls[0]).toEqual([
      'text',
      'RASCUNHO — NÃO É DOCUMENTO OFICIAL',
      105,
      297 - 4.3,
      { align: 'center' },
    ]);
  });

  it.each(PORTRAIT_CONSUMERS)('PDF-PAG-013 %s preserva exatamente o trace portrait padrão', () =>
    expect(traceFooter(210, 297)).toEqual(STANDARD_PORTRAIT_TRACE),
  );
});
