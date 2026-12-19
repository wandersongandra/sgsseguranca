import * as fs from "fs";
import * as path from "path";
import * as ts from "typescript";

type FrontendViolationMetric =
  | "bom"
  | "emoji"
  | "nonWinAnsiInStrings"
  | "bannedCopy";

type AllowlistFile = {
  files: Record<string, Partial<Record<FrontendViolationMetric, number>>>;
};

const METRICS: readonly FrontendViolationMetric[] = [
  "bom",
  "emoji",
  "nonWinAnsiInStrings",
  "bannedCopy",
];

// Windows-1252 (WinAnsi) codepoints in the 0x80..0x9F range
const WINANSI_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022,
  0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;
const BANNED_COPY_RE =
  /\b(executiv[oa]s?|governan[çc]a|consolida[çc][ãa]o institucional|rastreabilidade visual|painel executivo|leitura executiva|s[íi]ntese executiva|dossi[êe] executivo|narrativa executiva|vis[ãa]o executiva|documento corporativo|excel[êe]ncia operacional)\b/gi;

// Files that define the glyph-normalization map itself are exempt from nonWinAnsiInStrings only
const GLYPH_MAP_FILES = new Set(["frontend/src/lib/pdf-system/core/format.ts"]);

const REPO_ROOT = path.resolve(__dirname, "../../../..");
const SCAN_ROOTS: readonly { prefix: string; dir: string }[] = [
  {
    prefix: "frontend/src/lib/pdf-system",
    dir: path.resolve(__dirname, "."),
  },
  {
    prefix: "frontend/src/lib/pdf",
    dir: path.resolve(__dirname, "../pdf"),
  },
];
const ALLOWLIST_PATH = path.resolve(
  __dirname,
  "__fixtures__/pdf-design-lint-allowlist.json",
);

function isWinAnsi(cp: number): boolean {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return true;
  if (cp >= 0x20 && cp <= 0x7e) return true;
  if (cp >= 0xa0 && cp <= 0xff) return true;
  return WINANSI_EXTRA.has(cp);
}

function extractStringLiterals(filePath: string, source: string): string[] {
  const scriptKind = filePath.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const strings: string[] = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isTypeNode(node)
    ) {
      return;
    }

    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      strings.push(node.text);
      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return strings;
}

function listScannedFiles(): { rel: string; abs: string }[] {
  const results: { rel: string; abs: string }[] = [];

  for (const root of SCAN_ROOTS) {
    const entries = fs.readdirSync(root.dir, {
      recursive: true,
      encoding: "utf8",
    });

    for (const entry of entries) {
      const normalized = entry.split(path.sep).join("/");
      if (normalized.includes("__fixtures__/")) continue;
      if (
        !(normalized.endsWith(".ts") || normalized.endsWith(".tsx")) ||
        normalized.endsWith(".test.ts") ||
        normalized.endsWith(".spec.ts") ||
        normalized.endsWith(".test.tsx") ||
        normalized.endsWith(".spec.tsx")
      ) {
        continue;
      }
      results.push({
        rel: `${root.prefix}/${normalized}`,
        abs: `${root.dir}/${entry}`,
      });
    }
  }

  return results.sort((a, b) => a.rel.localeCompare(b.rel));
}

function scanFrontendFile(
  relPath: string,
  rawBuffer: Buffer,
): Record<FrontendViolationMetric, number> {
  const hasBom =
    rawBuffer.length >= 3 &&
    rawBuffer[0] === 0xef &&
    rawBuffer[1] === 0xbb &&
    rawBuffer[2] === 0xbf;
  const text = rawBuffer.toString("utf8").replace(/^\uFEFF/, "");
  const joinedStrings = extractStringLiterals(relPath, text).join("\n");

  const emoji = (joinedStrings.match(EMOJI_RE) ?? []).length;
  let nonWinAnsiInStrings = 0;
  if (!GLYPH_MAP_FILES.has(relPath)) {
    for (const ch of joinedStrings) {
      const cp = ch.codePointAt(0);
      if (cp !== undefined && !isWinAnsi(cp)) {
        nonWinAnsiInStrings += 1;
      }
    }
  }
  const bannedCopy = (joinedStrings.match(BANNED_COPY_RE) ?? []).length;

  return {
    bom: hasBom ? 1 : 0,
    emoji,
    nonWinAnsiInStrings,
    bannedCopy,
  };
}

describe("T6 PDF Design Lint Ratchet (Frontend)", () => {
  const allowlist = JSON.parse(
    fs.readFileSync(ALLOWLIST_PATH, "utf8"),
  ) as AllowlistFile;

  const sourceFiles = listScannedFiles();

  it("scans all frontend pdf-system and pdf source files with no orphaned allowlist entries", () => {
    expect(REPO_ROOT.length).toBeGreaterThan(0);
    expect(sourceFiles.length).toBeGreaterThan(0);
    const scannedSet = new Set(sourceFiles.map((file) => file.rel));
    for (const rel of Object.keys(allowlist.files)) {
      expect(scannedSet.has(rel)).toBe(true);
    }
  });

  it("inspects string literals nested inside template interpolations", () => {
    const sample =
      'const msg = `Status: ${ok ? "🔥" : "Ω"} — ${flag ? "executivo" : "ok"}`;';
    const result = scanFrontendFile(
      "frontend/src/lib/pdf-system/__synthetic__.ts",
      Buffer.from(sample, "utf8"),
    );
    expect(result.emoji).toBe(1);
    expect(result.nonWinAnsiInStrings).toBe(2);
    expect(result.bannedCopy).toBe(1);
  });

  it("fails on any new violation and on any stale or zero-value allowlist entry", () => {
    const errors: string[] = [];

    for (const [rel, entry] of Object.entries(allowlist.files)) {
      for (const [metric, allowed] of Object.entries(entry)) {
        if (allowed === undefined || allowed <= 0) {
          errors.push(
            `[ZERO ALLOWLIST] ${rel} -> ${metric}=${String(allowed)} (remove zero entries)`,
          );
        }
      }
    }

    for (const file of sourceFiles) {
      const rawBuffer = fs.readFileSync(file.abs);
      const actual = scanFrontendFile(file.rel, rawBuffer);
      const allowedEntry = allowlist.files[file.rel] ?? {};

      for (const metric of METRICS) {
        const actualCount = actual[metric];
        const allowedCount = allowedEntry[metric] ?? 0;

        if (actualCount > allowedCount) {
          errors.push(
            `[NEW VIOLATION] ${file.rel} -> ${metric}: actual ${actualCount} > allowed ${allowedCount}`,
          );
        } else if (actualCount < allowedCount) {
          errors.push(
            `[STALE ALLOWLIST] ${file.rel} -> ${metric}: actual ${actualCount} < allowed ${allowedCount} (shrink allowlist)`,
          );
        }
      }
    }

    expect(errors).toEqual([]);
  });
});
