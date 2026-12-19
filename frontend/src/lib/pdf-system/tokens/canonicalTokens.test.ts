import * as fs from "fs";
import * as path from "path";
import * as vm from "vm";
import * as ts from "typescript";
import { CANONICAL_PDF_TOKENS } from "./canonicalTokens";
import { pdfColors } from "./pdfColors";
import { pdfSpacing } from "./pdfSpacing";
import { pdfTypography } from "./pdfTypography";

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (channel: number): number => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(
  a: [number, number, number],
  b: [number, number, number],
): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function loadBackendInstitutionalTokens(filePath: string): unknown {
  const source = fs.readFileSync(filePath, "utf8");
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
  vm.runInNewContext(
    transpiled.outputText,
    { module: moduleObj, exports: exportsObj },
    { filename: filePath },
  );
  return moduleObj.exports.INSTITUTIONAL_PDF_TOKENS;
}

describe("CANONICAL_PDF_TOKENS", () => {
  it("uses industrialBlue #1F4E79 as the single accent with verified contrast >= 8.6:1 on white", () => {
    expect(CANONICAL_PDF_TOKENS.accentKey).toBe("industrialBlue");
    expect(CANONICAL_PDF_TOKENS.accentHex).toBe("#1F4E79");
    expect(CANONICAL_PDF_TOKENS.accentRgb).toEqual(pdfColors.industrialBlue);

    const ratio = contrastRatio(
      CANONICAL_PDF_TOKENS.accentRgb,
      CANONICAL_PDF_TOKENS.colors.white.rgb,
    );
    expect(ratio).toBeGreaterThanOrEqual(8.6);
  });

  it("mirrors pdfTypography and pdfSpacing scales without drift", () => {
    expect(CANONICAL_PDF_TOKENS.typography.title).toBe(pdfTypography.title);
    expect(CANONICAL_PDF_TOKENS.typography.body).toBe(pdfTypography.body);
    expect(CANONICAL_PDF_TOKENS.typography.footer).toBe(pdfTypography.footer);
    expect(CANONICAL_PDF_TOKENS.spacing.pageMargin).toBe(pdfSpacing.pageMargin);
    expect(CANONICAL_PDF_TOKENS.spacing.radius).toBe(pdfSpacing.radius);
    expect(CANONICAL_PDF_TOKENS.spacing.minPageMarginMm).toBe(12);
    expect(CANONICAL_PDF_TOKENS.spacing.maxBorderRadiusPx).toBe(2);
  });

  it("stays in exact parity with backend INSTITUTIONAL_PDF_TOKENS", () => {
    const repoRoot = path.resolve(__dirname, "../../../../..");
    const backendTemplatePath = path.join(
      repoRoot,
      "backend/src/shared/services/pdf-institutional-template.ts",
    );
    expect(fs.existsSync(backendTemplatePath)).toBe(true);

    const backendTokens = loadBackendInstitutionalTokens(backendTemplatePath);
    expect(backendTokens).toEqual(CANONICAL_PDF_TOKENS);
  });
});
