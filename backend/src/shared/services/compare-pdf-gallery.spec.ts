import * as fs from 'node:fs';
import * as path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const comparator = require('../../../scripts/compare-pdf-gallery.cjs') as {
  tokenizePdfText: (raw: string) => Set<string>;
  buildCompactPdfText: (raw: string) => string;
  diffDocumentTokens: (
    beforeTokens: Set<string>,
    afterTokens: Set<string>,
    globalAllow: Set<string>,
    docAllow: Set<string>,
    options?: { afterCompactText?: string; deltaDays?: number },
  ) => { allowlistedMissing: string[]; unexpectedMissing: string[] };
};

describe('compare-pdf-gallery data-loss version normalization', () => {
  it('treats vN and Rev. N as equivalent data tokens', () => {
    const before = comparator.tokenizePdfText(
      'Versão v1 emitida em 19/03/2026',
    );
    const after = comparator.tokenizePdfText('Rev. 1 emitida em 19/03/2026');
    const diff = comparator.diffDocumentTokens(
      before,
      after,
      new Set(['versao']),
      new Set(),
    );
    expect(diff.unexpectedMissing).toEqual([]);
  });

  it('fails when version number changes (v1 -> Rev. 2) or is dropped', () => {
    const before = comparator.tokenizePdfText('Revisão v1 documento oficial');
    const afterChanged = comparator.tokenizePdfText('Rev. 2 documento oficial');
    const afterDropped = comparator.tokenizePdfText('documento oficial');

    const diffChanged = comparator.diffDocumentTokens(
      before,
      afterChanged,
      new Set(['revisao']),
      new Set(),
    );
    const diffDropped = comparator.diffDocumentTokens(
      before,
      afterDropped,
      new Set(['revisao']),
      new Set(),
    );

    expect(diffChanged.unexpectedMissing).toContain('v1');
    expect(diffDropped.unexpectedMissing).toContain('v1');
  });

  it('does not include "v1" in pdf-gallery-text-allowlist.json global list', () => {
    const allowlistPath = path.resolve(
      __dirname,
      '../../../scripts/pdf-gallery-text-allowlist.json',
    );
    const parsed = JSON.parse(fs.readFileSync(allowlistPath, 'utf8')) as {
      global: string[];
    };
    expect(parsed.global).not.toContain('v1');
  });

  it('compares CNPJ, CPF and phone tokens by digits only', () => {
    const before = comparator.tokenizePdfText(
      'CNPJ 30261217000116 CPF 12345678900 Tel 11999998888',
    );
    const after = comparator.tokenizePdfText(
      'CNPJ 30.261.217/0001-16 CPF 123.456.789-00 Tel (11) 99999-8888',
    );
    const diff = comparator.diffDocumentTokens(
      before,
      after,
      new Set(),
      new Set(),
    );
    expect(diff.unexpectedMissing).toEqual([]);
  });

  it('treats line-wrapped tokens as present when whitespace is removed', () => {
    const before = comparator.tokenizePdfText(
      'Arquivo foto-sintetica-de\nseguranca.png anexado',
    );
    const afterRaw = 'Arquivo foto-sintetica-de-seguranca.png anexado';
    const after = comparator.tokenizePdfText(afterRaw);
    const diff = comparator.diffDocumentTokens(
      before,
      after,
      new Set(),
      new Set(),
      { afterCompactText: comparator.buildCompactPdfText(afterRaw) },
    );
    expect(diff.unexpectedMissing).toEqual([]);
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
      comparator.diffDocumentTokens(
        before,
        afterShifted,
        new Set(),
        new Set(),
        {
          deltaDays: 1,
        },
      ).unexpectedMissing,
    ).toEqual([]);
    expect(
      comparator.diffDocumentTokens(
        before,
        afterDropped,
        new Set(),
        new Set(),
        {
          deltaDays: 1,
        },
      ).unexpectedMissing,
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
      comparator.diffDocumentTokens(
        before,
        afterNextDay,
        new Set(),
        new Set(),
        { deltaDays: 0 },
      ).unexpectedMissing,
    ).toContain('19/12/2027');
  });
});
