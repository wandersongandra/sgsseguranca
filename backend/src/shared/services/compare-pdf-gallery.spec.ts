import * as fs from 'node:fs';
import * as path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const comparator = require('../../../scripts/compare-pdf-gallery.cjs') as {
  tokenizePdfText: (raw: string) => Set<string>;
  diffDocumentTokens: (
    beforeTokens: Set<string>,
    afterTokens: Set<string>,
    globalAllow: Set<string>,
    docAllow: Set<string>,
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
});
