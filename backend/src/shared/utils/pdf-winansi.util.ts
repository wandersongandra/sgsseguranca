// Windows-1252 (WinAnsi) codepoints in the 0x80..0x9F range
const WINANSI_EXTRA_CODEPOINTS = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022,
  0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

const EXPLICIT_GLYPH_MAP: Record<string, string> = {
  '\u2265': '>=',
  '\u2264': '<=',
  '\u2192': '->',
  '\u2190': '<-',
  '\u2713': 'OK',
  '\u2714': 'OK',
  '\u2717': 'X',
  '\u2718': 'X',
  '\u2080': '0',
  '\u2081': '1',
  '\u2082': '2',
  '\u2083': '3',
  '\u2084': '4',
  '\u2085': '5',
  '\u2086': '6',
  '\u2087': '7',
  '\u2088': '8',
  '\u2089': '9',
  '\u2018': "'",
  '\u2019': "'",
  '\u201A': "'",
  '\u201B': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u201E': '"',
  '\u201F': '"',
  '\u2013': '-',
  '\u2014': '-',
  '\u2212': '-',
  '\u2026': '...',
  '\u2022': '-',
  '\u00A0': ' ',
};

function isStrippedCodePoint(cp: number): boolean {
  if (
    (cp >= 0x00 && cp <= 0x08) ||
    cp === 0x0b ||
    cp === 0x0c ||
    (cp >= 0x0e && cp <= 0x1f) ||
    cp === 0x7f
  ) {
    return true;
  }
  return (
    (cp >= 0x200b && cp <= 0x200d) ||
    cp === 0xfeff ||
    cp === 0xfe0e ||
    cp === 0xfe0f
  );
}

function isNativeWinAnsiCodePoint(cp: number): boolean {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return true;
  if (cp >= 0x20 && cp <= 0x7e) return true;
  if (cp >= 0xa0 && cp <= 0xff) return true;
  return WINANSI_EXTRA_CODEPOINTS.has(cp);
}

/**
 * Fallback de glifos WinAnsi em tempo de desenho para renderizadores jsPDF do
 * backend (Seção 6 de docs/pdf-design-standard.md). Nunca muta dados persistidos.
 */
export function normalizePdfWinAnsiText(input: string): string {
  const normalizedNewlines = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  let out = '';
  for (const ch of normalizedNewlines) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && isStrippedCodePoint(cp)) {
      continue;
    }
    const mapped = EXPLICIT_GLYPH_MAP[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    if (cp !== undefined && isNativeWinAnsiCodePoint(cp)) {
      out += ch;
    } else {
      out += '?';
    }
  }
  return out;
}
