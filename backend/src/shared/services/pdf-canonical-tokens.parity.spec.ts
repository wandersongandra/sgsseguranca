import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as ts from 'typescript';
import { INSTITUTIONAL_PDF_TOKENS } from './pdf-institutional-template';

const FRONTEND_TOKEN_FILES = {
  canonicalTokens: path.resolve(
    __dirname,
    '../../../../frontend/src/lib/pdf-system/tokens/canonicalTokens.ts',
  ),
  './pdfColors': path.resolve(
    __dirname,
    '../../../../frontend/src/lib/pdf-system/tokens/pdfColors.ts',
  ),
  './pdfSpacing': path.resolve(
    __dirname,
    '../../../../frontend/src/lib/pdf-system/tokens/pdfSpacing.ts',
  ),
  './pdfTypography': path.resolve(
    __dirname,
    '../../../../frontend/src/lib/pdf-system/tokens/pdfTypography.ts',
  ),
} as const;

type FrontendTokenKey = keyof typeof FRONTEND_TOKEN_FILES;

function isFrontendTokenKey(value: string): value is FrontendTokenKey {
  return value in FRONTEND_TOKEN_FILES;
}

function loadFrontendTokenModule(
  key: FrontendTokenKey,
  cache: Map<FrontendTokenKey, Record<string, unknown>>,
): Record<string, unknown> {
  const cached = cache.get(key);
  if (cached) return cached;

  const filePath = FRONTEND_TOKEN_FILES[key];
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filePath,
  });

  const exportsObj: Record<string, unknown> = {};
  const moduleObj = { exports: exportsObj };
  cache.set(key, exportsObj);

  const localRequire = (specifier: string): Record<string, unknown> => {
    if (!isFrontendTokenKey(specifier)) {
      throw new Error(
        `Unexpected import in canonical token file: ${specifier}`,
      );
    }
    return loadFrontendTokenModule(specifier, cache);
  };

  vm.runInNewContext(
    transpiled.outputText,
    { require: localRequire, module: moduleObj, exports: exportsObj },
    { filename: filePath },
  );

  cache.set(key, moduleObj.exports);
  return moduleObj.exports;
}

describe('PDF canonical tokens parity (frontend source <-> backend mirror)', () => {
  it('keeps INSTITUTIONAL_PDF_TOKENS in exact parity with frontend CANONICAL_PDF_TOKENS', () => {
    expect(fs.existsSync(FRONTEND_TOKEN_FILES.canonicalTokens)).toBe(true);
    const mod = loadFrontendTokenModule('canonicalTokens', new Map());
    const frontendCanonical = mod.CANONICAL_PDF_TOKENS;

    expect(frontendCanonical).toBeDefined();
    expect(INSTITUTIONAL_PDF_TOKENS).toEqual(frontendCanonical);
  });

  it('enforces industrialBlue #1F4E79 as the single accent color', () => {
    expect(INSTITUTIONAL_PDF_TOKENS.accentKey).toBe('industrialBlue');
    expect(INSTITUTIONAL_PDF_TOKENS.accentHex).toBe('#1F4E79');
    expect(INSTITUTIONAL_PDF_TOKENS.accentRgb).toEqual([31, 78, 121]);
    expect(INSTITUTIONAL_PDF_TOKENS.colors.industrialBlue).toEqual({
      rgb: [31, 78, 121],
      hex: '#1F4E79',
    });
  });
});
