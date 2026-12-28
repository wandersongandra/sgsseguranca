import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const comparator = require('../../../scripts/compare-pdf-gallery.cjs') as {
  tokenizePdfText: (raw: string) => Set<string>;
  buildCompactPdfText: (raw: string) => string;
  buildDehyphenatedCompactPdfText: (raw: string) => string;
  diffDocumentTokens: (
    beforeTokens: Set<string>,
    afterTokens: Set<string>,
    options?: {
      afterCompactText?: string;
      afterDehyphenatedCompactText?: string;
      deltaDays?: number;
    },
  ) => { unexpectedMissing: string[] };
  isApiDocument: (
    slug: string,
    manifest?: {
      documents?: Array<{
        filename?: string;
        source?: string;
        endpoint?: string;
      }>;
    },
  ) => boolean;
  runDataLossCheck: (
    beforeRun: {
      runId: string;
      dir: string;
      slugs: string[];
      generatedAt?: string | null;
      manifest?: Record<string, unknown>;
    },
    afterRun: {
      runId: string;
      dir: string;
      slugs: string[];
      generatedAt?: string | null;
      manifest?: Record<string, unknown>;
    },
    options?: { extractText?: (pdfPath: string) => string },
  ) => {
    totalUnexpectedTokens: number;
    documents: Array<{
      slug: string;
      allowDayShift: boolean;
      unexpectedMissing: string[];
    }>;
  };
  detectPageCountIncreases: (
    comparedDocuments: Array<{
      slug: string;
      pagesByRun: Record<string, number>;
    }>,
    beforeRunId: string,
    afterRunId: string,
  ) => Array<{
    slug: string;
    beforePages: number;
    afterPages: number;
    delta: number;
  }>;
  computeChangedPercent: (changedPixels: number, totalPixels: number) => number;
  formatChangedPercent: (changedPixels: number, totalPixels: number) => string;
};

describe('compare-pdf-gallery data-loss version normalization', () => {
  it('treats vN and Rev. N as equivalent data tokens', () => {
    const before = comparator.tokenizePdfText('v1 emitida em 19/03/2026');
    const after = comparator.tokenizePdfText('Rev. 1 emitida em 19/03/2026');
    const diff = comparator.diffDocumentTokens(before, after);
    expect(diff.unexpectedMissing).toEqual([]);
  });

  it('fails when version number changes (v1 -> Rev. 2) or is dropped', () => {
    const before = comparator.tokenizePdfText('v1 documento oficial');
    const afterChanged = comparator.tokenizePdfText('Rev. 2 documento oficial');
    const afterDropped = comparator.tokenizePdfText('documento oficial');

    const diffChanged = comparator.diffDocumentTokens(before, afterChanged);
    const diffDropped = comparator.diffDocumentTokens(before, afterDropped);

    expect(diffChanged.unexpectedMissing).toContain('v1');
    expect(diffDropped.unexpectedMissing).toContain('v1');
  });

  it('fails when any word disappears without any allowlist exemption', () => {
    const tmpRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), 'compare-gallery-no-allowlist-'),
    );
    try {
      const beforeDir = path.join(tmpRoot, 'before');
      const afterDir = path.join(tmpRoot, 'after');
      fs.mkdirSync(path.join(beforeDir, 'pdfs'), { recursive: true });
      fs.mkdirSync(path.join(afterDir, 'pdfs'), { recursive: true });
      fs.writeFileSync(
        path.join(beforeDir, 'pdfs', 'pt-template-final.pdf'),
        'stub',
      );
      fs.writeFileSync(
        path.join(afterDir, 'pdfs', 'pt-template-final.pdf'),
        'stub',
      );
      const manifest = {
        documents: [
          {
            filename: 'pt-template-final.pdf',
            source: 'browser',
            endpoint: 'frontend/src/lib/pdf/ptGenerator.ts',
          },
        ],
      };
      const report = comparator.runDataLossCheck(
        {
          runId: '100',
          dir: beforeDir,
          slugs: ['pt-template-final'],
          generatedAt: '2026-12-22T12:00:00.000Z',
          manifest,
        },
        {
          runId: '200',
          dir: afterDir,
          slugs: ['pt-template-final'],
          generatedAt: '2026-12-22T12:00:00.000Z',
          manifest,
        },
        {
          extractText: (pdfPath) =>
            pdfPath.includes('before')
              ? 'Sistema de gestao executivo'
              : 'Documento basico',
        },
      );
      expect(report.totalUnexpectedTokens).toBeGreaterThanOrEqual(3);
      expect(report.documents[0]?.unexpectedMissing).toEqual(
        expect.arrayContaining(['sistema', 'gestao', 'executivo']),
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('compares CNPJ, CPF and phone tokens by digits only', () => {
    const before = comparator.tokenizePdfText(
      'CNPJ 30261217000116 CPF 12345678900 Tel 11999998888',
    );
    const after = comparator.tokenizePdfText(
      'CNPJ 30.261.217/0001-16 CPF 123.456.789-00 Tel (11) 99999-8888',
    );
    const diff = comparator.diffDocumentTokens(before, after);
    expect(diff.unexpectedMissing).toEqual([]);
  });

  it('treats line-wrapped tokens as present when whitespace is removed', () => {
    const before = comparator.tokenizePdfText(
      'Arquivo foto-sintetica-de\nseguranca.png anexado',
    );
    const afterRaw = 'Arquivo foto-sintetica-de-seguranca.png anexado';
    const after = comparator.tokenizePdfText(afterRaw);
    const diff = comparator.diffDocumentTokens(before, after, {
      afterCompactText: comparator.buildCompactPdfText(afterRaw),
    });
    expect(diff.unexpectedMissing).toEqual([]);
  });

  it('matches Poppler de-hyphenated line wraps against hyphenated and column-interleaved table wraps without forgiving dropped filenames', () => {
    const before = comparator.tokenizePdfText(
      'Manifesto foto-sintetica-deseguranca.png 9 KB',
    );
    const afterWrapped = 'Manifesto foto-sintetica-de-\nseguranca.png 9 KB';
    const afterInterleaved =
      'Manifesto\n\nfoto-sintetica-de-\n\nimage/png\n\nseguranca.png\n\n9 KB';
    const afterDropped = 'Manifesto outro-arquivo.png 9 KB';

    expect(
      comparator.diffDocumentTokens(
        before,
        comparator.tokenizePdfText(afterWrapped),
        {
          afterCompactText: comparator.buildCompactPdfText(afterWrapped),
          afterDehyphenatedCompactText:
            comparator.buildDehyphenatedCompactPdfText(afterWrapped),
        },
      ).unexpectedMissing,
    ).toEqual([]);

    expect(
      comparator.diffDocumentTokens(
        before,
        comparator.tokenizePdfText(afterInterleaved),
        {
          afterCompactText: comparator.buildCompactPdfText(afterInterleaved),
          afterDehyphenatedCompactText:
            comparator.buildDehyphenatedCompactPdfText(afterInterleaved),
        },
      ).unexpectedMissing,
    ).toEqual([]);

    expect(
      comparator.diffDocumentTokens(
        before,
        comparator.tokenizePdfText(afterDropped),
        {
          afterCompactText: comparator.buildCompactPdfText(afterDropped),
          afterDehyphenatedCompactText:
            comparator.buildDehyphenatedCompactPdfText(afterDropped),
        },
      ).unexpectedMissing,
    ).toContain('foto-sintetica-deseguranca.png');
  });

  it('accepts synthetic dates shifted by exact inter-run day delta but still fails dropped dates', () => {
    const before = comparator.tokenizePdfText(
      'Emissão 20/12/2026 Validade 27/12/2026',
    );
    const afterShifted = comparator.tokenizePdfText(
      'Emissão 21/12/2026 Validade 28/12/2026',
    );
    const afterDropped = comparator.tokenizePdfText('Emissão 21/12/2026');

    expect(
      comparator.diffDocumentTokens(before, afterShifted, {
        deltaDays: 1,
      }).unexpectedMissing,
    ).toEqual([]);
    expect(
      comparator.diffDocumentTokens(before, afterDropped, {
        deltaDays: 1,
      }).unexpectedMissing,
    ).toContain('27/12/2026');
  });

  it('does not forgive a missing date just because the next calendar day exists', () => {
    const before = comparator.tokenizePdfText(
      'Emissão 20/12/2026 Validade 19/12/2027',
    );
    const afterNextDay = comparator.tokenizePdfText(
      'Emissão 20/12/2026 Validade 20/12/2027',
    );

    expect(
      comparator.diffDocumentTokens(before, afterNextDay, { deltaDays: 0 })
        .unexpectedMissing,
    ).toContain('19/12/2027');
  });

  it('restricts day-shift tolerance to API PDFs and fails shifted dates on browser PDFs', () => {
    const tmpRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), 'compare-gallery-spec-'),
    );
    try {
      const beforeDir = path.join(tmpRoot, 'before');
      const afterDir = path.join(tmpRoot, 'after');
      fs.mkdirSync(path.join(beforeDir, 'pdfs'), { recursive: true });
      fs.mkdirSync(path.join(afterDir, 'pdfs'), { recursive: true });

      const slugs = ['nc-final-api', 'pt-template-final'];
      for (const slug of slugs) {
        fs.writeFileSync(path.join(beforeDir, 'pdfs', `${slug}.pdf`), 'stub');
        fs.writeFileSync(path.join(afterDir, 'pdfs', `${slug}.pdf`), 'stub');
      }

      const manifest = {
        documents: [
          {
            filename: 'nc-final-api.pdf',
            source: 'api',
            endpoint: 'POST /nonconformities/:id/generate-final-pdf',
          },
          {
            filename: 'pt-template-final.pdf',
            source: 'browser',
            endpoint: 'frontend/src/lib/pdf/ptGenerator.ts',
          },
        ],
      };

      const texts: Record<string, string> = {
        [path.join(beforeDir, 'pdfs', 'nc-final-api.pdf')]:
          'Emissão 20/12/2026 Prazo 27/12/2026',
        [path.join(afterDir, 'pdfs', 'nc-final-api.pdf')]:
          'Emissão 21/12/2026 Prazo 28/12/2026',
        [path.join(beforeDir, 'pdfs', 'pt-template-final.pdf')]:
          'Emissão 20/12/2026 Prazo 27/12/2026',
        [path.join(afterDir, 'pdfs', 'pt-template-final.pdf')]:
          'Emissão 21/12/2026 Prazo 28/12/2026',
      };

      const report = comparator.runDataLossCheck(
        {
          runId: '100',
          dir: beforeDir,
          slugs,
          generatedAt: '2026-12-20T12:00:00.000Z',
          manifest,
        },
        {
          runId: '200',
          dir: afterDir,
          slugs,
          generatedAt: '2026-12-21T12:00:00.000Z',
          manifest,
        },
        { extractText: (pdfPath) => texts[pdfPath] || '' },
      );

      const apiDoc = report.documents.find((d) => d.slug === 'nc-final-api');
      const browserDoc = report.documents.find(
        (d) => d.slug === 'pt-template-final',
      );
      expect(apiDoc?.allowDayShift).toBe(true);
      expect(apiDoc?.unexpectedMissing).toEqual([]);
      expect(browserDoc?.allowDayShift).toBe(false);
      expect(browserDoc?.unexpectedMissing).toEqual([
        '20/12/2026',
        '27/12/2026',
      ]);
      expect(report.totalUnexpectedTokens).toBe(2);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('accepts America/Sao_Paulo midnight date shift on API PDFs even within the same UTC day', () => {
    const tmpRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), 'compare-gallery-brt-midnight-'),
    );
    try {
      const beforeDir = path.join(tmpRoot, 'before');
      const afterDir = path.join(tmpRoot, 'after');
      fs.mkdirSync(path.join(beforeDir, 'pdfs'), { recursive: true });
      fs.mkdirSync(path.join(afterDir, 'pdfs'), { recursive: true });

      const slugs = ['nc-final-api', 'pt-template-final'];
      for (const slug of slugs) {
        fs.writeFileSync(path.join(beforeDir, 'pdfs', `${slug}.pdf`), 'stub');
        fs.writeFileSync(path.join(afterDir, 'pdfs', `${slug}.pdf`), 'stub');
      }

      const manifest = {
        documents: [
          {
            filename: 'nc-final-api.pdf',
            source: 'api',
            endpoint: 'POST /nonconformities/:id/generate-final-pdf',
          },
          {
            filename: 'pt-template-final.pdf',
            source: 'browser',
            endpoint: 'frontend/src/lib/pdf/ptGenerator.ts',
          },
        ],
      };

      const texts: Record<string, string> = {
        [path.join(beforeDir, 'pdfs', 'nc-final-api.pdf')]:
          'Emissão 22/12/2026 Validade 29/12/2026 Referência 15/12/2026',
        [path.join(afterDir, 'pdfs', 'nc-final-api.pdf')]:
          'Emissão 23/12/2026 Validade 30/12/2026',
        [path.join(beforeDir, 'pdfs', 'pt-template-final.pdf')]:
          'Emissão 22/12/2026',
        [path.join(afterDir, 'pdfs', 'pt-template-final.pdf')]:
          'Emissão 23/12/2026',
      };

      const report = comparator.runDataLossCheck(
        {
          runId: '100',
          dir: beforeDir,
          slugs,
          generatedAt: '2026-12-23T02:08:23.000Z',
          manifest,
        },
        {
          runId: '200',
          dir: afterDir,
          slugs,
          generatedAt: '2026-12-23T03:05:22.000Z',
          manifest,
        },
        { extractText: (pdfPath) => texts[pdfPath] || '' },
      );

      const apiDoc = report.documents.find((d) => d.slug === 'nc-final-api');
      const browserDoc = report.documents.find(
        (d) => d.slug === 'pt-template-final',
      );
      expect(apiDoc?.unexpectedMissing).toEqual(['15/12/2026', 'referencia']);
      expect(browserDoc?.unexpectedMissing).toEqual(['22/12/2026']);
      expect(report.totalUnexpectedTokens).toBe(3);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('infers API vs browser source from endpoint on legacy manifests without explicit source field', () => {
    const legacyManifest = {
      documents: [
        {
          filename: 'arr-final-api.pdf',
          endpoint: 'POST /arrs/:id/generate-final-pdf',
        },
        {
          filename: 'arr-template-final.pdf',
          endpoint: 'frontend/src/lib/pdf/arrGenerator.ts',
        },
      ],
    };
    expect(comparator.isApiDocument('arr-final-api', legacyManifest)).toBe(
      true,
    );
    expect(comparator.isApiDocument('arr-template-final', legacyManifest)).toBe(
      false,
    );
    expect(comparator.isApiDocument('desconhecido', legacyManifest)).toBe(
      false,
    );
  });

  it('fails when any compared document gains a page and ignores stable/reduced/new documents', () => {
    const increases = comparator.detectPageCountIncreases(
      [
        { slug: 'pt-template-final', pagesByRun: { '100': 8, '200': 8 } },
        { slug: 'apr-final-assinada', pagesByRun: { '100': 4, '200': 3 } },
        { slug: 'novo-documento', pagesByRun: { '100': 0, '200': 2 } },
        { slug: 'rdo-template-final', pagesByRun: { '100': 3, '200': 4 } },
      ],
      '100',
      '200',
    );
    expect(increases).toEqual([
      { slug: 'rdo-template-final', beforePages: 3, afterPages: 4, delta: 1 },
    ]);
  });

  it('formats changed pixel percentages honestly without rounding non-zero diffs to 0%', () => {
    expect(comparator.computeChangedPercent(0, 1000000)).toBe(0);
    expect(comparator.formatChangedPercent(0, 1000000)).toBe('0%');
    expect(comparator.formatChangedPercent(5, 1000000)).toBe('<0.01%');
    expect(comparator.formatChangedPercent(12345, 1000000)).toBe('1.23%');
    expect(comparator.formatChangedPercent(1000000, 1000000)).toBe('100.00%');
  });

  it('strips wrapped URL query token fragments and PIN hash previews without masking real missing words', () => {
    const checklistBefore = comparator.tokenizePdfText(
      [
        'PIN CONFIRMADO',
        'F88D60AF',
        'Confira este checklist pelo QR Code.',
        'https://app.sgsseguranca.invalid/validar/CHK-2026-C52EE106',
        '?token=eP9WCXvaT5SQJFLLDy-2OZSU7BWVjQBwhiQWB2Bc6',
        'YM',
        'Status: Documento final valido',
      ].join('\n'),
    );
    const checklistAfter = comparator.tokenizePdfText(
      [
        'PIN CONFIRMADO',
        '9F734CD6',
        'Confira este checklist pelo QR Code.',
        'https://app.sgsseguranca.invalid/validar/CHK-2026-5D9B497D',
        '?token=boc0sOCwSsWY3yxA93nzqyiDj66tCuPmG1mKcxvUqiI',
        'Status: Documento final valido',
      ].join('\n'),
    );
    expect(
      comparator.diffDocumentTokens(checklistBefore, checklistAfter)
        .unexpectedMissing,
    ).toEqual([]);

    const ncBefore = comparator.tokenizePdfText(
      [
        'Validar no portal publico:',
        'https://app.sgsseguranca.invalid/',
        'validar/NONCONFORMITY-2026-52-731B86A2?',
        'token=E_AWuLwcRdObKBE1sfXZKlQay1MB8CB5v',
        '',
        'Tecnico SST B',
        'Registrado no SGS',
        '',
        'xPF0ekVBLk',
        'Documento oficial emitido pelo SGS',
      ].join('\n'),
    );
    const ncAfter = comparator.tokenizePdfText(
      [
        'Validar no portal publico:',
        'https://app.sgsseguranca.invalid/',
        'validar/NC-2026-53-3A75403E?',
        'Tecnico SST B',
        'token=ZUZrNDUZRRGTFjIjtlw0yMAtrQul8_vrW',
        '8A3BrzKal0',
        'Registrado no SGS',
        'Documento oficial emitido pelo SGS',
      ].join('\n'),
    );
    expect(
      comparator.diffDocumentTokens(ncBefore, ncAfter).unexpectedMissing,
    ).toEqual([]);

    // Real words on lines adjacent to a wrapped token must never be stripped.
    const realDropBefore = comparator.tokenizePdfText(
      [
        'PIN CONFIRMADO',
        'F88D60AF',
        'https://app.sgsseguranca.invalid/validar/NC-2026-53-3A75403E',
        '?token=E_AWuLwcRdObKBE1sfXZKlQay1MB8CB5v',
        'Aprovada',
        'Referencia',
      ].join('\n'),
    );
    const realDropAfter = comparator.tokenizePdfText(
      [
        'https://app.sgsseguranca.invalid/validar/NC-2026-53-3A75403E',
        '?token=6oPv_8dFRHyizvc6L6Uqd4Eop0oVf3Hsud382FHQCA',
      ].join('\n'),
    );
    expect(
      comparator.diffDocumentTokens(realDropBefore, realDropAfter)
        .unexpectedMissing,
    ).toEqual(['aprovada', 'confirmado', 'pin', 'referencia']);
  });
});
