import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as ts from 'typescript';
import { INSTITUTIONAL_PDF_TOKENS } from './pdf-institutional-template';

function loadFrontendModule(
  filePath: string,
  cache: Map<string, Record<string, unknown>>,
): Record<string, unknown> {
  const resolved = path.resolve(filePath);
  const cached = cache.get(resolved);
  if (cached) return cached;

  const source = fs.readFileSync(resolved, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: resolved,
  });

  const exportsObj: Record<string, unknown> = {};
  const moduleObj = { exports: exportsObj };
  cache.set(resolved, exportsObj);

  const localRequire = (specifier: string): Record<string, unknown> => {
    if (!specifier.startsWith('.')) {
      throw new Error(`Unexpected external import in token file: ${specifier}`);
    }
    const base = path.resolve(path.dirname(resolved), specifier);
    const candidate = fs.existsSync(`${base}.ts`) ? `${base}.ts` : base;
    return loadFrontendModule(candidate, cache);
  };

  vm.runInNewContext(
    transpiled.outputText,
    { require: localRequire, module: moduleObj, exports: exportsObj },
    { filename: resolved },
  );

  cache.set(resolved, moduleObj.exports);
  return moduleObj.exports;
}

describe('PDF canonical tokens parity (frontend source <-> backend mirror)', () => {
  const repoRoot = path.resolve(__dirname, '../../../..');
  const frontendTokensPath = path.join(
    repoRoot,
    'frontend/src/lib/pdf-system/tokens/canonicalTokens.ts',
  );

  it('keeps INSTITUTIONAL_PDF_TOKENS in exact parity with frontend CANONICAL_PDF_TOKENS', () => {
    expect(fs.existsSync(frontendTokensPath)).toBe(true);
    const mod = loadFrontendModule(frontendTokensPath, new Map());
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
