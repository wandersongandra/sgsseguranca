import * as fs from "fs";
import * as path from "path";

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

function isWinAnsi(cp: number): boolean {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return true;
  if (cp >= 0x20 && cp <= 0x7e) return true;
  if (cp >= 0xa0 && cp <= 0xff) return true;
  return WINANSI_EXTRA.has(cp);
}

function extractStringLiterals(source: string): string[] {
  const strings: string[] = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let buf = "";
      i += 1;
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\" && i + 1 < n) {
          buf += source.slice(i, i + 2);
          i += 2;
        } else {
          buf += source[i];
          i += 1;
        }
      }
      i += 1;
      strings.push(buf);
      continue;
    }
    if (ch === "`") {
      let buf = "";
      i += 1;
      while (i < n && source[i] !== "`") {
        if (source[i] === "\\" && i + 1 < n) {
          buf += source.slice(i, i + 2);
          i += 2;
        } else if (source[i] === "$" && source[i + 1] === "{") {
          strings.push(buf);
          buf = "";
          i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            if (source[i] === "{") depth += 1;
            else if (source[i] === "}") depth -= 1;
            i += 1;
          }
        } else {
          buf += source[i];
          i += 1;
        }
      }
      i += 1;
      if (buf) strings.push(buf);
      continue;
    }
    i += 1;
  }
  return strings;
}

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__fixtures__") continue;
      results.push(...walkTsFiles(full));
    } else if (
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith(".spec.ts") &&
      !entry.name.endsWith(".test.tsx") &&
      !entry.name.endsWith(".spec.tsx")
    ) {
      results.push(full);
    }
  }
  return results.sort();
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
  const joinedStrings = extractStringLiterals(text).join("\n");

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
  const repoRoot = path.resolve(__dirname, "../../../..");
  const scanRoots = [
    path.join(repoRoot, "frontend/src/lib/pdf-system"),
    path.join(repoRoot, "frontend/src/lib/pdf"),
  ];
  const allowlistPath = path.join(
    __dirname,
    "__fixtures__/pdf-design-lint-allowlist.json",
  );
  const allowlist = JSON.parse(
    fs.readFileSync(allowlistPath, "utf8"),
  ) as AllowlistFile;

  const sourceFiles = scanRoots
    .flatMap((root) => walkTsFiles(root))
    .map((abs) => path.relative(repoRoot, abs).split(path.sep).join("/"))
    .sort();

  it("scans all frontend pdf-system and pdf source files with no orphaned allowlist entries", () => {
    expect(sourceFiles.length).toBeGreaterThan(0);
    const scannedSet = new Set(sourceFiles);
    for (const rel of Object.keys(allowlist.files)) {
      expect(scannedSet.has(rel)).toBe(true);
    }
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

    for (const rel of sourceFiles) {
      const rawBuffer = fs.readFileSync(path.join(repoRoot, rel));
      const actual = scanFrontendFile(rel, rawBuffer);
      const allowedEntry = allowlist.files[rel] ?? {};

      for (const metric of METRICS) {
        const actualCount = actual[metric];
        const allowedCount = allowedEntry[metric] ?? 0;

        if (actualCount > allowedCount) {
          errors.push(
            `[NEW VIOLATION] ${rel} -> ${metric}: actual ${actualCount} > allowed ${allowedCount}`,
          );
        } else if (actualCount < allowedCount) {
          errors.push(
            `[STALE ALLOWLIST] ${rel} -> ${metric}: actual ${actualCount} < allowed ${allowedCount} (shrink allowlist)`,
          );
        }
      }
    }

    expect(errors).toEqual([]);
  });
});
