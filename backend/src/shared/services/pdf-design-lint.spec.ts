import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';

type BackendViolationMetric =
  'gradients' | 'shadows' | 'borderRadiusGt2px' | 'emoji' | 'nonStandardFonts';

const METRICS: readonly BackendViolationMetric[] = [
  'gradients',
  'shadows',
  'borderRadiusGt2px',
  'emoji',
  'nonStandardFonts',
];

const BACKEND_PDF_INVENTORY: readonly string[] = [
  'backend/src/modules/aprs/services/aprs-pdf.service.ts',
  'backend/src/modules/nonconformities/services/nonconformities-pdf.service.ts',
  'backend/src/modules/photographic-reports/photographic-reports.renderer.ts',
  'backend/src/modules/photographic-reports/photographic-reports.service.ts',
  'backend/src/modules/photographic-reports/photographic-reports.word.ts',
  'backend/src/modules/reports/reports.service.ts',
  'backend/src/modules/reports/templates/monthly-report.template.html',
  'backend/src/modules/epi-assignments/epi-assignment-pdf.template.ts',
  'backend/src/modules/epi-assignments/epi-assignments.service.ts',
  'backend/src/shared/services/pdf-institutional-template.ts',
  'backend/src/shared/services/pdf-branding.ts',
  'backend/src/shared/services/pdf-standard-jspdf.ts',
  'backend/src/modules/arrs/arr-official-pdf.ts',
  'backend/src/modules/audits/audit-official-pdf.ts',
  'backend/src/modules/dds/dds-official-pdf.ts',
  'backend/src/modules/dids/did-official-pdf.ts',
  'backend/src/modules/pts/pt-official-pdf.ts',
  'backend/src/modules/checklists/checklist-official-pdf.ts',
  'backend/src/modules/checklists/checklists.service.ts',
  'backend/src/modules/rdos/rdo-official-pdf.ts',
  'backend/src/modules/dossiers/dossiers.service.ts',
  'backend/src/shared/services/document-bundle.service.ts',
];

/**
 * `pdf.service.ts` defines `generateFromHtml(` (the shared Puppeteer wrapper)
 * rather than rendering a document template itself, so it is excluded from
 * renderer discovery.
 */
const DISCOVERY_EXCLUDED_FILES = new Set<string>([
  'backend/src/shared/services/pdf.service.ts',
]);

const GENERATE_FROM_HTML_RE = /\bgenerateFromHtml\s*\(/;
const JSPDF_IMPORT_RE =
  /(?:from\s+['"]jspdf['"]|require\(\s*['"]jspdf['"]\s*\)|import\(\s*['"]jspdf['"]\s*\))/;
const PDFLIB_IMPORT_RE =
  /(?:from\s+['"]pdf-lib['"]|require\(\s*['"]pdf-lib['"]\s*\)|import\(\s*['"]pdf-lib['"]\s*\))/;

const BANNED_FONT_RE =
  /\b(Arial|Inter|Roboto|Segoe UI|system-ui|-apple-system|BlinkMacSystemFont|Calibri|Verdana|Tahoma|Open Sans|Montserrat|Poppins|Lato|Noto Sans|Times New Roman|Georgia|Courier New)\b/gi;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;
const GRADIENT_RE = /(?:linear|radial|conic)-gradient\s*\(/gi;
const SHADOW_RE = /(?:box|text)-shadow\s*:\s*(?!none\b)[^;}"'`\n]+/gi;

function countBorderRadiusGt2px(content: string): number {
  let count = 0;
  const re = /border-radius\s*:\s*([^;}"'`\n]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const raw = match[1].trim();
    const parts = raw.split(/[\s/]+/).filter(Boolean);
    for (const part of parts) {
      const pct = part.match(/^([0-9.]+)%$/);
      if (pct && parseFloat(pct[1]) > 0) {
        count += 1;
        break;
      }
      const px = part.match(/^([0-9.]+)px$/i);
      if (px && parseFloat(px[1]) > 2) {
        count += 1;
        break;
      }
      const pt = part.match(/^([0-9.]+)pt$/i);
      if (pt && parseFloat(pt[1]) * 1.3333 > 2) {
        count += 1;
        break;
      }
      const mm = part.match(/^([0-9.]+)mm$/i);
      if (mm && parseFloat(mm[1]) * 3.7795 > 2) {
        count += 1;
        break;
      }
      const rem = part.match(/^([0-9.]+)(?:rem|em)$/i);
      if (rem && parseFloat(rem[1]) * 16 > 2) {
        count += 1;
        break;
      }
    }
  }
  return count;
}

function scanBackendFile(
  content: string,
): Record<BackendViolationMetric, number> {
  return {
    gradients: (content.match(GRADIENT_RE) ?? []).length,
    shadows: (content.match(SHADOW_RE) ?? []).length,
    borderRadiusGt2px: countBorderRadiusGt2px(content),
    emoji: (content.match(EMOJI_RE) ?? []).length,
    nonStandardFonts: (content.match(BANNED_FONT_RE) ?? []).length,
  };
}

function discoverBackendPdfRenderers(
  backendSrcDir: string,
): Array<{ file: string; reasons: string[] }> {
  const baseUrl = pathToFileURL(
    backendSrcDir.endsWith(path.sep)
      ? backendSrcDir
      : `${backendSrcDir}${path.sep}`,
  );
  const entries = fs.readdirSync(backendSrcDir, {
    recursive: true,
    withFileTypes: false,
  }) as string[];

  const discovered: Array<{ file: string; reasons: string[] }> = [];

  for (const rawRel of entries) {
    const relFromSrc = String(rawRel).replace(/\\/g, '/');
    if (
      relFromSrc.includes('__fixtures__/') ||
      relFromSrc.includes('__mocks__/') ||
      relFromSrc.endsWith('.spec.ts') ||
      relFromSrc.endsWith('.test.ts')
    ) {
      continue;
    }

    const isTemplateHtml = relFromSrc.endsWith('.template.html');
    const isCodeFile =
      relFromSrc.endsWith('.ts') ||
      relFromSrc.endsWith('.js') ||
      relFromSrc.endsWith('.cjs') ||
      relFromSrc.endsWith('.mjs');

    if (!isTemplateHtml && !isCodeFile) {
      continue;
    }

    const repoRel = `backend/src/${relFromSrc}`;
    if (DISCOVERY_EXCLUDED_FILES.has(repoRel)) {
      continue;
    }

    const fileUrl = new URL(relFromSrc, baseUrl);
    if (!fs.statSync(fileUrl).isFile()) {
      continue;
    }

    const reasons: string[] = [];
    if (isTemplateHtml) {
      reasons.push('*.template.html');
    } else {
      const content = fs.readFileSync(fileUrl, 'utf8');
      if (GENERATE_FROM_HTML_RE.test(content)) {
        reasons.push('generateFromHtml(');
      }
      if (JSPDF_IMPORT_RE.test(content)) {
        reasons.push('jspdf import');
      }
      if (PDFLIB_IMPORT_RE.test(content)) {
        reasons.push('pdf-lib import');
      }
    }

    if (reasons.length > 0) {
      discovered.push({ file: repoRel, reasons });
    }
  }

  return discovered.sort((a, b) => a.file.localeCompare(b.file));
}

describe('T6 PDF Design Lint (Backend — zero tolerance)', () => {
  const repoRoot = path.resolve(__dirname, '../../../..');
  const backendSrcDir = path.resolve(__dirname, '../..');

  it('discovers every backend PDF renderer/template in backend/src and fails if any is missing from BACKEND_PDF_INVENTORY', () => {
    const discovered = discoverBackendPdfRenderers(backendSrcDir);
    const inventorySet = new Set(BACKEND_PDF_INVENTORY);
    const missing = discovered.filter((item) => !inventorySet.has(item.file));

    expect(discovered.length).toBeGreaterThanOrEqual(10);
    expect(
      missing.map((item) => `${item.file} (${item.reasons.join(', ')})`),
    ).toEqual([]);
  });

  it('covers every backend PDF renderer/template in the inventory', () => {
    for (const rel of BACKEND_PDF_INVENTORY) {
      expect(fs.existsSync(path.join(repoRoot, rel))).toBe(true);
    }
  });

  it('has zero design lint violations across every backend PDF renderer/template', () => {
    const errors: string[] = [];

    for (const rel of BACKEND_PDF_INVENTORY) {
      const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      const actual = scanBackendFile(content);

      for (const metric of METRICS) {
        if (actual[metric] > 0) {
          errors.push(`[VIOLATION] ${rel} -> ${metric}: ${actual[metric]}`);
        }
      }
    }

    expect(errors).toEqual([]);
  });
});
