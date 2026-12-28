'use strict';

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');

const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const PAGE_FILE_RE = /^pagina-(\d+)\.png$/;

function toDirUrl(dirPath) {
  const resolved = path.resolve(dirPath);
  return pathToFileURL(
    resolved.endsWith(path.sep) ? resolved : `${resolved}${path.sep}`,
  );
}

function childPath(parentDir, segment) {
  if (!SAFE_SEGMENT_RE.test(segment) || segment === '.' || segment === '..') {
    throw new Error(`Segmento de caminho inválido: ${segment}`);
  }
  return fileURLToPath(new URL(segment, toDirUrl(parentDir)));
}

function resolveFontFile(pattern) {
  try {
    const out = execFileSync('fc-match', ['-f', '%{file}', pattern], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    if (out && fs.existsSync(out)) {
      return out;
    }
  } catch {
    // Fallback to ImageMagick default font resolution
  }
  return 'Liberation-Sans';
}

function listDocSlugs(runDir) {
  const pagesDir = childPath(runDir, 'pages');
  if (!fs.existsSync(pagesDir)) {
    return [];
  }
  return fs
    .readdirSync(pagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && SAFE_SEGMENT_RE.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

function listPagePngs(runDir, slug) {
  const pagesDir = childPath(runDir, 'pages');
  const slugDir = childPath(pagesDir, slug);
  if (!fs.existsSync(slugDir)) {
    return [];
  }
  return fs
    .readdirSync(slugDir)
    .filter((name) => PAGE_FILE_RE.test(name))
    .sort((left, right) => {
      const a = Number(PAGE_FILE_RE.exec(left)?.[1] || 0);
      const b = Number(PAGE_FILE_RE.exec(right)?.[1] || 0);
      return a - b;
    })
    .map((name) => childPath(slugDir, name));
}

function readManifestMeta(runDir) {
  const manifestFile = childPath(runDir, 'manifest.json');
  if (!fs.existsSync(manifestFile)) {
    return {};
  }
  try {
    return JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  } catch {
    return {};
  }
}

function readImageDimensions(pngPath) {
  const raw = execFileSync('identify', ['-format', '%w %h', pngPath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const [wStr, hStr] = raw.split(/\s+/);
  const width = Number(wStr);
  const height = Number(hStr);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 1 ||
    height < 1
  ) {
    throw new Error(`Dimensões inválidas para imagem: ${pngPath} (${raw})`);
  }
  return { width, height };
}

function buildColumnTile({
  pagePath,
  label,
  width,
  height,
  fontBold,
  tileOut,
  tmpDir,
  colIndex,
}) {
  const bannerHeight = 56;
  const bannerOut = childPath(tmpDir, `banner-${colIndex}.png`);
  const bodyOut = childPath(tmpDir, `body-${colIndex}.png`);

  execFileSync(
    'convert',
    [
      '-size',
      `${width}x${bannerHeight}`,
      'xc:#f1f5f9',
      '-fill',
      '#1F4E79',
      '-draw',
      `rectangle 0,${bannerHeight - 4} ${width - 1},${bannerHeight - 1}`,
      '-fill',
      '#0f172a',
      '-font',
      fontBold,
      '-pointsize',
      '20',
      '-gravity',
      'Center',
      '-annotate',
      '+0-2',
      label,
      bannerOut,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  if (pagePath) {
    execFileSync(
      'convert',
      [
        pagePath,
        '-background',
        '#ffffff',
        '-gravity',
        'NorthWest',
        '-extent',
        `${width}x${height}`,
        bodyOut,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } else {
    execFileSync(
      'convert',
      [
        '-size',
        `${width}x${height}`,
        'xc:#ffffff',
        '-stroke',
        '#cbd5e1',
        '-strokewidth',
        '2',
        '-fill',
        'none',
        '-draw',
        `rectangle 16,16 ${width - 17},${height - 17}`,
        '-stroke',
        'none',
        '-fill',
        '#475569',
        '-font',
        fontBold,
        '-pointsize',
        '36',
        '-gravity',
        'Center',
        '-annotate',
        '+0+0',
        'sem página',
        bodyOut,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
  }

  execFileSync(
    'convert',
    [
      bannerOut,
      bodyOut,
      '-append',
      '-bordercolor',
      '#cbd5e1',
      '-border',
      '2',
      tileOut,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
}

function computeChangedPercent(changedPixels, totalPixels) {
  const safeChanged = Math.max(0, Number(changedPixels || 0));
  const safeTotal = Math.max(0, Number(totalPixels || 0));
  if (safeTotal === 0) return 0;
  return Number(((safeChanged / safeTotal) * 100).toFixed(4));
}

function formatChangedPercent(changedPixels, totalPixels) {
  const safeChanged = Math.max(0, Number(changedPixels || 0));
  const safeTotal = Math.max(0, Number(totalPixels || 0));
  if (safeChanged === 0 || safeTotal === 0) return '0%';
  const pct = (safeChanged / safeTotal) * 100;
  if (pct < 0.01) return '<0.01%';
  return `${pct.toFixed(2)}%`;
}

function measureCanvasChangedPixels(
  beforeBodyPath,
  afterBodyPath,
  width,
  height,
) {
  const totalPixels = Math.max(1, width * height);
  const res = spawnSync(
    'compare',
    ['-metric', 'AE', beforeBodyPath, afterBodyPath, 'null:'],
    { encoding: 'utf8' },
  );
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0 && res.status !== 1) {
    throw new Error(
      `Falha ao comparar pixels (${beforeBodyPath} vs ${afterBodyPath}): exit=${res.status} ${res.stderr || ''}`,
    );
  }
  const rawMetric = String(res.stderr || res.stdout || '')
    .trim()
    .split(/\s+/)[0];
  const changedPixels = Number(rawMetric);
  if (!Number.isFinite(changedPixels) || changedPixels < 0) {
    throw new Error(
      `Métrica AE inválida ao comparar pixels (${beforeBodyPath} vs ${afterBodyPath}): "${rawMetric}"`,
    );
  }
  return {
    changedPixels: Math.min(totalPixels, Math.round(changedPixels)),
    totalPixels,
    changedPercent: computeChangedPercent(
      Math.min(totalPixels, Math.round(changedPixels)),
      totalPixels,
    ),
    changedPercentLabel: formatChangedPercent(
      Math.min(totalPixels, Math.round(changedPixels)),
      totalPixels,
    ),
  };
}

function buildComparisonSheet({
  runs,
  slug,
  pageIndex,
  width,
  height,
  fontBold,
  outputPath,
  tmpDir,
}) {
  const tiles = [];
  const bodyPaths = [];
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i];
    const pagePath = run.pages[pageIndex] || null;
    const tileOut = childPath(tmpDir, `tile-${i}.png`);
    buildColumnTile({
      pagePath,
      label: `Run ${run.runId} · ${run.shortSha}`,
      width,
      height,
      fontBold,
      tileOut,
      tmpDir,
      colIndex: i,
    });
    tiles.push(tileOut);
    bodyPaths.push({
      hasPage: Boolean(pagePath),
      bodyPath: childPath(tmpDir, `body-${i}.png`),
    });
  }

  const firstBody = bodyPaths[0];
  const lastBody = bodyPaths[bodyPaths.length - 1];
  let pixelDiff;
  if (!firstBody?.hasPage || !lastBody?.hasPage) {
    const totalPixels = Math.max(1, width * height);
    pixelDiff = {
      page: pageIndex + 1,
      changedPixels: totalPixels,
      totalPixels,
      changedPercent: 100,
      changedPercentLabel: '100.00%',
    };
  } else {
    pixelDiff = {
      page: pageIndex + 1,
      ...measureCanvasChangedPixels(
        firstBody.bodyPath,
        lastBody.bodyPath,
        width,
        height,
      ),
    };
  }

  const spacerPath = childPath(tmpDir, 'spacer.png');
  const firstTileDims = readImageDimensions(tiles[0]);
  execFileSync(
    'convert',
    ['-size', `16x${firstTileDims.height}`, 'xc:#e2e8f0', spacerPath],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const appendArgs = [];
  for (let i = 0; i < tiles.length; i += 1) {
    if (i > 0) appendArgs.push(spacerPath);
    appendArgs.push(tiles[i]);
  }

  execFileSync(
    'convert',
    [
      ...appendArgs,
      '+append',
      '-bordercolor',
      '#e2e8f0',
      '-border',
      '16',
      '-strip',
      outputPath,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  return pixelDiff;
}

function extractPdfText(pdfPath) {
  return execFileSync('pdftotext', [pdfPath, '-'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function normalizeDigitIdentifiers(text) {
  // Normalize formatted CNPJ (00.000.000/0000-00), CPF (000.000.000-00) and
  // Brazilian phone numbers ((00) 90000-0000 / 00 9000-0000) to digits only so
  // visual formatting never forces a raw value into a document.
  return text
    .replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, (m) =>
      m.replace(/\D/g, ''),
    )
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, (m) => m.replace(/\D/g, ''))
    .replace(/(?:\+?55\s*)?\(?\d{2}\)?\s*9?\d{4}-\d{4}\b/g, (m) =>
      m.replace(/\D/g, ''),
    )
    .replace(/\b9?\d{4}-\d{4}\b/g, (m) => m.replace(/\D/g, ''));
}

function normalizeToken(token) {
  // Also normalize any standalone CNPJ/CPF/phone-like numeric token (8-14 digits
  // with punctuation, excluding dd/mm/yyyy dates) to digits only.
  if (
    /^[0-9][0-9./-]*[0-9]$/.test(token) &&
    !/^\d{2}\/\d{2}\/\d{4}$/.test(token)
  ) {
    const digits = token.replace(/\D/g, '');
    if (digits.length >= 8 && digits.length <= 14) {
      return digits;
    }
  }
  return token;
}

function isLikelyWrappedUrlTokenTail(candidate, headLength, immediateNextLine) {
  if (!/^[A-Za-z0-9_-]{1,27}$/.test(candidate)) {
    return false;
  }
  const combinedLength = headLength + candidate.length;
  if (combinedLength < 42 || combinedLength > 44) {
    return false;
  }
  const hasLower = /[a-z]/.test(candidate);
  const hasUpper = /[A-Z]/.test(candidate);
  const hasDigit = /[0-9]/.test(candidate);
  const hasSymbol = /[_-]/.test(candidate);
  const classCount = [hasLower, hasUpper, hasDigit, hasSymbol].filter(
    Boolean,
  ).length;
  // Never strip normal lowercase/Titlecase prose words or bare numbers.
  if (/^(?:[A-Z][a-z]+|[a-z]+|\d+)$/.test(candidate)) {
    return false;
  }
  if (immediateNextLine) {
    // Allow 1-4 uppercase/digit/symbol fragments like "YM" right under ?token=...
    return candidate.length <= 4 || classCount >= 2;
  }
  // Across interleaved multi-column text, require mixed-entropy token fragment.
  return candidate.length >= 4 && classCount >= 2;
}

const URL_START_RE =
  /(?:https?:\/\/|\/(?:public|validar|verify)(?:\/|\?))[^\s)]+/gi;
const ORPHAN_TOKEN_RE = /(?:[?&]|\b)token=([A-Za-z0-9_~%.-]{16,})/gi;
const WHOLE_LINE_URL_CONTINUATION_RE =
  /^(?:[?&=][A-Za-z0-9_~%&=+./?-]*|(?:validar|public|verify)\/[^\s)]+|[^\s)]*[/?&=][A-Za-z0-9_~%&=+./?-]*)$/;

function extractShortTokenHead(segment) {
  const tm = /(?:[?&]|^)token=([A-Za-z0-9_~%.-]{16,})/i.exec(segment);
  if (!tm || tm[1].includes('.') || tm[1].length > 42) {
    return null;
  }
  return tm[1];
}

function consumeWrappedUrlLines(lines, startIndex) {
  let tokenHead = null;
  let anchorIndex = startIndex;
  for (let j = startIndex + 1; j < lines.length; j += 1) {
    const nextTrimmed = lines[j].trim();
    if (!nextTrimmed || !WHOLE_LINE_URL_CONTINUATION_RE.test(nextTrimmed)) {
      break;
    }
    const found = extractShortTokenHead(nextTrimmed);
    if (found) {
      tokenHead = found;
      anchorIndex = j;
    }
    lines[j] = '';
  }
  return { tokenHead, anchorIndex };
}

function clearSplitTokenTail(lines, tokenHead, anchorIndex) {
  if (!tokenHead) return;
  let nonEmptySeen = 0;
  for (
    let k = anchorIndex + 1;
    k < Math.min(lines.length, anchorIndex + 7);
    k += 1
  ) {
    const candidate = lines[k].trim();
    if (!candidate) continue;
    nonEmptySeen += 1;
    if (
      isLikelyWrappedUrlTokenTail(
        candidate,
        tokenHead.length,
        nonEmptySeen === 1,
      )
    ) {
      lines[k] = '';
      break;
    }
  }
}

function stripPublicValidationUrlsAndTokens(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;

    let tokenHead = null;
    let anchorIndex = i;
    const urlMatches = [...line.matchAll(URL_START_RE)];
    if (urlMatches.length > 0) {
      for (const match of urlMatches) {
        tokenHead = extractShortTokenHead(match[0]) || tokenHead;
      }
      lines[i] = lines[i].replace(URL_START_RE, ' ');
      const wrapped = consumeWrappedUrlLines(lines, i);
      if (wrapped.tokenHead) {
        tokenHead = wrapped.tokenHead;
        anchorIndex = wrapped.anchorIndex;
      }
    }

    for (const match of line.matchAll(ORPHAN_TOKEN_RE)) {
      if (!match[1].includes('.') && match[1].length <= 42) {
        tokenHead = match[1];
        anchorIndex = i;
      }
    }
    lines[i] = lines[i].replace(ORPHAN_TOKEN_RE, ' ');
    clearSplitTokenTail(lines, tokenHead, anchorIndex);
  }

  return lines.join('\n');
}

function normalizePdfTextForDiff(rawText) {
  // Strip multi-line wrapped verification/QR URLs and split token fragments first.
  let text = stripPublicValidationUrlsAndTokens(rawText);
  // Strip ephemeral 8-16 hex PIN hash previews while keeping "PIN CONFIRMADO".
  text = text.replace(/(\bpin\s+confirmado\s+)[0-9a-f]{8,16}\b/gi, '$1 ');
  // Normalize ISO timestamps and ISO dates to dd/mm/yyyy (drops per-run time)
  text = text.replace(
    /\b(20\d{2})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/gi,
    '$3/$2/$1',
  );
  text = text.replace(/\b(20\d{2})-(\d{2})-(\d{2})\b/g, '$3/$2/$1');
  // Strip page counters ("Página X de Y")
  text = text.replace(/p[aá](?:gina|g\.?)\s+\d+\s+de\s+\d+/gi, ' ');
  // Strip per-run datetime-with-seconds (e.g. Date.now() - 5h crossing midnight) and bare times
  text = text.replace(
    /\b\d{2}\/\d{2}\/20\d{2},?\s+\d{1,2}:\d{2}:\d{2}\b/g,
    ' ',
  );
  text = text.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');
  // Strip UUIDs and hex hashes (including line-wrapped SHA-256 prefixes)
  text = text.replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    ' ',
  );
  text = text.replace(
    /\b[0-9a-f]{2,64}(?:\r?\n[ \t]*[0-9a-f]{2,64})+\b/gi,
    (m) => {
      const joined = m.replace(/\s+/g, '');
      return joined.length >= 16 &&
        joined.length <= 64 &&
        /[0-9]/.test(joined) &&
        /[a-f]/i.test(joined)
        ? ' '
        : m;
    },
  );
  text = text.replace(/\b[0-9a-f]{16,64}\b/gi, ' ');
  // Strip run-specific synthetic generated codes (random hex/alnum suffix)
  text = text.replace(
    /\b(?:nonconformity|nformity|arr|dds|did|rdo|chk|pt|nc|apr|cat|epi|aud|dos|rel|rfp|rpt|rdd)-?20\d{2}-?(?:[a-z0-9]{2,4}-?)?[0-9a-f]{6,10}\b/gi,
    ' ',
  );
  text = text.replace(/\b(?:apr|nc|dos-emp)-?[0-9a-f]{8,12}\b/gi, ' ');
  text = normalizeDigitIdentifiers(text);
  text = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  // Normalize version notation ("Rev. N" / "Rev N" <-> "vN") so version numbers remain real data tokens
  text = text.replace(/\brev\.?\s*(\d+)\b/g, 'v$1');
  return text;
}

function tokenizePdfText(rawText) {
  const text = normalizePdfTextForDiff(rawText);
  const matches = text.match(/[a-z0-9]+(?:[\/.-][a-z0-9]+)*/g) || [];
  return new Set(matches.map(normalizeToken));
}

function buildCompactPdfText(rawText) {
  return normalizePdfTextForDiff(rawText).replace(/\s+/g, '');
}

function buildDehyphenatedCompactPdfText(rawText) {
  // O pdftotext (Poppler) pode remover ou preservar o hífen no fim de uma linha
  // quebrada (ex.: "foto-sintetica-de-\nseguranca.png" -> "foto-sintetica-deseguranca.png").
  // Remove somente hífens imediatamente seguidos por quebra de linha no texto bruto.
  return normalizePdfTextForDiff(
    String(rawText || '').replace(/-\r?\n[ \t]*/g, ''),
  ).replace(/\s+/g, '');
}

function findPdfPathForSlug(runDir, slug) {
  const pdfsDir = childPath(runDir, 'pdfs');
  if (!fs.existsSync(pdfsDir)) return null;
  const pdfPath = childPath(pdfsDir, `${slug}.pdf`);
  return fs.existsSync(pdfPath) ? pdfPath : null;
}

const PT_WEEKDAYS = [
  'domingo',
  'segunda-feira',
  'terca-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sabado',
];

const GALLERY_TIMEZONES = ['UTC', 'America/Sao_Paulo'];

function toTimeZoneDayUtcMs(date, timeZone) {
  if (!timeZone || timeZone === 'UTC') {
    return Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
    );
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const day = Number(parts.find((p) => p.type === 'day')?.value);
  return Date.UTC(year, month - 1, day);
}

function computeTimeZoneDayDelta(beforeIso, afterIso, timeZone) {
  if (!beforeIso || !afterIso) return 0;
  const b = new Date(beforeIso);
  const a = new Date(afterIso);
  if (Number.isNaN(b.getTime()) || Number.isNaN(a.getTime())) return 0;
  return Math.round(
    (toTimeZoneDayUtcMs(a, timeZone) - toTimeZoneDayUtcMs(b, timeZone)) /
      86400000,
  );
}

function computeInterRunDayDeltas(beforeIso, afterIso) {
  const deltas = GALLERY_TIMEZONES.map((tz) =>
    computeTimeZoneDayDelta(beforeIso, afterIso, tz),
  ).filter((delta) => delta !== 0);
  return Array.from(new Set(deltas));
}

function shiftBrDate(token, deltaDays) {
  const m = /^(\d{2})\/(\d{2})\/(20\d{2})$/.exec(token);
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
  if (Number.isNaN(dt.getTime())) return null;
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${dt.getUTCFullYear()}`;
}

function getIsoWeekLabel(isoStr, timeZone = 'UTC') {
  if (!isoStr) return null;
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return null;
  const utc = new Date(toTimeZoneDayUtcMs(d, timeZone));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc - yearStart) / 86400000 + 1) / 7);
  return `${String(weekNo).padStart(2, '0')}/${utc.getUTCFullYear()}`;
}

function computeIsoWeekPairs(beforeIso, afterIso) {
  const pairs = [];
  for (const tz of GALLERY_TIMEZONES) {
    const beforeWeek = getIsoWeekLabel(beforeIso, tz);
    const afterWeek = getIsoWeekLabel(afterIso, tz);
    if (beforeWeek && afterWeek && beforeWeek !== afterWeek) {
      pairs.push([beforeWeek, afterWeek]);
    }
  }
  return pairs;
}

function matchesDeltaShift(token, afterTokens, deltaDays) {
  const shiftedDate = shiftBrDate(token, deltaDays);
  if (shiftedDate && afterTokens.has(shiftedDate)) return true;
  const weekdayIdx = PT_WEEKDAYS.indexOf(token);
  if (weekdayIdx < 0) return false;
  const shiftedWeekday = PT_WEEKDAYS[(((weekdayIdx + deltaDays) % 7) + 7) % 7];
  return afterTokens.has(shiftedWeekday);
}

function matchesShiftedSyntheticDate(token, afterTokens, options) {
  const dayDeltas = Array.isArray(options?.dayDeltas)
    ? options.dayDeltas
    : options?.deltaDays
      ? [options.deltaDays]
      : [];
  for (const deltaDays of dayDeltas) {
    if (deltaDays && matchesDeltaShift(token, afterTokens, deltaDays)) {
      return true;
    }
  }
  const isoWeekPairs = Array.isArray(options?.isoWeekPairs)
    ? options.isoWeekPairs
    : options?.beforeIsoWeek && options?.afterIsoWeek
      ? [[options.beforeIsoWeek, options.afterIsoWeek]]
      : [];
  return isoWeekPairs.some(
    ([beforeWeek, afterWeek]) =>
      token === beforeWeek && afterTokens.has(afterWeek),
  );
}

function matchesSplitTableCellToken(token, afterTokens) {
  // Em tabelas multi-coluna, o pdftotext pode intercalar a coluna vizinha entre
  // a 1ª e a 2ª linha de uma célula quebrada (ex.: "foto-sintetica-de-" | "image/png" | "seguranca.png"),
  // enquanto na baseline o Poppler des-hifenizou a mesma célula em "foto-sintetica-deseguranca.png".
  if (!token || token.length < 10) return false;
  for (let i = 4; i <= token.length - 4; i += 1) {
    const left = token.slice(0, i);
    const right = token.slice(i);
    if (
      !/^\d+$/.test(left) &&
      !/^\d+$/.test(right) &&
      afterTokens.has(left) &&
      afterTokens.has(right)
    ) {
      return true;
    }
    if (
      token[i] === '-' &&
      i + 1 <= token.length - 4 &&
      !/^\d+$/.test(left) &&
      !/^\d+$/.test(token.slice(i + 1)) &&
      afterTokens.has(left) &&
      afterTokens.has(token.slice(i + 1))
    ) {
      return true;
    }
  }
  return false;
}

function diffDocumentTokens(beforeTokens, afterTokens, options = {}) {
  const afterCompactText =
    typeof options === 'string' ? options : options?.afterCompactText || '';
  const afterDehyphenatedCompactText =
    typeof options === 'string'
      ? ''
      : options?.afterDehyphenatedCompactText || '';
  const unexpectedMissing = [];
  for (const token of [...beforeTokens].sort()) {
    if (afterTokens.has(token)) continue;
    // Treat a token as present if it survives when whitespace is removed
    // (handles line-wrap splits such as long filenames wrapped across lines).
    if (afterCompactText && afterCompactText.includes(token)) continue;
    if (
      afterDehyphenatedCompactText &&
      afterDehyphenatedCompactText.includes(token)
    ) {
      continue;
    }
    if (matchesSplitTableCellToken(token, afterTokens)) continue;
    // When BEFORE and AFTER runs span different UTC calendar days, accept
    // synthetic fixture dates that shifted by the exact inter-run day delta.
    if (matchesShiftedSyntheticDate(token, afterTokens, options)) continue;
    unexpectedMissing.push(token);
  }
  return { unexpectedMissing };
}

function isApiDocument(slug, manifest) {
  const docs = Array.isArray(manifest?.documents) ? manifest.documents : [];
  const filename = slug.endsWith('.pdf') ? slug : `${slug}.pdf`;
  const entry = docs.find((doc) => doc && doc.filename === filename);
  if (!entry) {
    return false;
  }
  if (entry.source === 'api') return true;
  if (entry.source === 'browser') return false;
  const endpoint = String(entry.endpoint || '').trim();
  if (!endpoint) return false;
  return !endpoint.startsWith('frontend/');
}

function detectPageCountIncreases(comparedDocuments, beforeRunId, afterRunId) {
  const increases = [];
  for (const doc of comparedDocuments || []) {
    const beforePages = Number(doc.pagesByRun?.[beforeRunId] ?? 0);
    const afterPages = Number(doc.pagesByRun?.[afterRunId] ?? 0);
    if (beforePages > 0 && afterPages > beforePages) {
      increases.push({
        slug: doc.slug,
        beforePages,
        afterPages,
        delta: afterPages - beforePages,
      });
    }
  }
  return increases;
}

function runDataLossCheck(beforeRun, afterRun, options = {}) {
  const extractText = options.extractText || extractPdfText;
  const beforeSet = new Set(beforeRun.slugs);
  const sharedSlugs = afterRun.slugs.filter((slug) => beforeSet.has(slug));
  const documents = [];
  let totalUnexpectedTokens = 0;
  const rawDayDeltas = computeInterRunDayDeltas(
    beforeRun.generatedAt,
    afterRun.generatedAt,
  );
  const rawIsoWeekPairs = computeIsoWeekPairs(
    beforeRun.generatedAt,
    afterRun.generatedAt,
  );
  const afterManifest = afterRun.manifest || readManifestMeta(afterRun.dir);
  const beforeManifest = beforeRun.manifest || readManifestMeta(beforeRun.dir);

  for (const slug of sharedSlugs) {
    const beforePdf = findPdfPathForSlug(beforeRun.dir, slug);
    const afterPdf = findPdfPathForSlug(afterRun.dir, slug);
    if (!beforePdf || !afterPdf) continue;

    // A tolerância de deslocamento de dia vale somente para PDFs emitidos pela API.
    // Amostras de navegador usam relógio congelado e não podem deslocar datas.
    const allowDayShift =
      isApiDocument(slug, afterManifest) ||
      (!afterManifest?.documents?.length &&
        isApiDocument(slug, beforeManifest));

    const afterRawText = extractText(afterPdf);
    const diff = diffDocumentTokens(
      tokenizePdfText(extractText(beforePdf)),
      tokenizePdfText(afterRawText),
      {
        afterCompactText: buildCompactPdfText(afterRawText),
        afterDehyphenatedCompactText:
          buildDehyphenatedCompactPdfText(afterRawText),
        dayDeltas: allowDayShift ? rawDayDeltas : [],
        isoWeekPairs: allowDayShift ? rawIsoWeekPairs : [],
      },
    );
    totalUnexpectedTokens += diff.unexpectedMissing.length;
    documents.push({ slug, allowDayShift, ...diff });
  }

  return {
    beforeRunId: beforeRun.runId,
    afterRunId: afterRun.runId,
    checkedDocuments: documents.length,
    failedDocuments: documents.filter((d) => d.unexpectedMissing.length > 0)
      .length,
    totalUnexpectedTokens,
    documents,
  };
}

function appendDataLossSummaryLines(lines, report) {
  if (!report) return;
  const status =
    report.totalUnexpectedTokens === 0 ? 'PASS (0 tokens inesperados)' : 'FAIL';
  lines.push(
    '### Verificação de perda de dados (pdftotext BEFORE vs AFTER)',
    '',
    `- Status: **${status}** (${report.beforeRunId} → ${report.afterRunId})`,
    `- Documentos auditados: **${report.checkedDocuments}**`,
    `- Documentos com perda inesperada: **${report.failedDocuments}** (${report.totalUnexpectedTokens} token(s))`,
    '',
  );

  const failed = report.documents.filter((d) => d.unexpectedMissing.length > 0);
  if (failed.length > 0) {
    lines.push('| Documento | Tokens ausentes |', '|---|---|');
    for (const doc of failed) {
      lines.push(`| ${doc.slug} | ${doc.unexpectedMissing.join(', ')} |`);
    }
    lines.push('');
  }
}

function readLongTextCompleteness(runDir) {
  try {
    const manifest = readManifestMeta(runDir);
    return Array.isArray(manifest.longTextCompleteness)
      ? manifest.longTextCompleteness
      : [];
  } catch {
    return [];
  }
}

function appendLongTextCompletenessLines(lines, entries) {
  lines.push('### Variantes de texto longo: todas as palavras presentes', '');
  if (!entries.length) {
    lines.push('- Nenhuma variante de texto longo registrada.', '');
    return;
  }
  const failed = entries.filter((entry) => entry.status !== 'PASS');
  lines.push(
    '- Status: **' + (failed.length === 0 ? 'PASS' : 'FAIL') + '**',
    '',
    '| Arquivo | Palavras distintas conferidas | Status |',
    '|---|---:|---|',
    ...entries.map(
      (entry) =>
        '| ' +
        entry.filename +
        ' | ' +
        entry.checkedWords +
        ' | ' +
        entry.status +
        ' |',
    ),
    '',
  );
}

function writeStepSummary(summary) {
  const stepSummaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!stepSummaryPath) return;

  const colHeaders = summary.runs
    .map((r) => `Run ${r.runId} (${r.shortSha})`)
    .join(' | ');
  const lines = [
    '',
    '## Comparação lado a lado (Galeria de PDFs)',
    '',
    `Colunas (esquerda → direita): **${colHeaders}**`,
    '',
    `- Documentos em comum comparados: **${summary.comparedDocuments.length}**`,
    `- Total de pranchas geradas: **${summary.totalSheets}**`,
    `- Pranchas com coluna "sem página": **${summary.sheetsWithMissingPages}**`,
    `- Documentos que ganharam página(s): **${(summary.pageCountIncreases || []).length}**`,
    '',
    '| Documento | ' +
      summary.runs.map((r) => `Págs (${r.runId})`).join(' | ') +
      ' | Pranchas | % pixels alterados (total) | % por página |',
    '|---|' + summary.runs.map(() => '---:').join('|') + '|---:|---:|---|',
    ...summary.comparedDocuments.map((doc) => {
      const counts = summary.runs
        .map((r) => String(doc.pagesByRun[r.runId] ?? 0))
        .join(' | ');
      const perPage = (doc.pagePixelDiffs || [])
        .map((p) => `p${p.page}: ${p.changedPercentLabel}`)
        .join(', ');
      return `| ${doc.slug} | ${counts} | ${doc.maxPages} | ${doc.changedPercentLabel ?? '0%'} | ${perPage || '-'} |`;
    }),
    '',
  ];
  if (summary.pageCountIncreases?.length) {
    lines.push(
      '### Aumento de páginas detectado (FAIL)',
      '',
      '| Documento | Antes | Depois | Delta |',
      '|---|---:|---:|---:|',
      ...summary.pageCountIncreases.map(
        (inc) =>
          `| ${inc.slug} | ${inc.beforePages} | ${inc.afterPages} | +${inc.delta} |`,
      ),
      '',
    );
  }
  appendDataLossSummaryLines(lines, summary.dataLossReport);
  appendLongTextCompletenessLines(lines, summary.longTextCompleteness || []);
  fs.appendFileSync(stepSummaryPath, lines.join('\n'), 'utf8');
}

function main() {
  const rawRuns = process.env.COMPARE_RUNS_JSON;
  const outputDir = process.env.COMPARE_OUTPUT_DIR;
  if (!rawRuns || !outputDir) {
    throw new Error('COMPARE_RUNS_JSON e COMPARE_OUTPUT_DIR são obrigatórios.');
  }

  const parsedRuns = JSON.parse(rawRuns);
  if (!Array.isArray(parsedRuns) || parsedRuns.length < 2) {
    throw new Error(
      'COMPARE_RUNS_JSON deve conter ao menos 2 runs (anterior + atual).',
    );
  }

  const runs = parsedRuns.map((item) => {
    const runId = String(item.runId || '').trim();
    if (!/^\d+$/.test(runId)) {
      throw new Error(`runId inválido: ${runId}`);
    }
    const dir = path.resolve(String(item.dir || ''));
    if (!fs.existsSync(dir)) {
      throw new Error(`Diretório do run ${runId} não encontrado: ${dir}`);
    }
    const manifest = readManifestMeta(dir);
    const sha = String(item.sha || manifest.commitSha || '').trim();
    const shortSha = sha
      ? sha.slice(0, 8)
      : String(manifest.shortSha || 'unknown');
    const slugs = listDocSlugs(dir);
    const generatedAt = manifest.generatedAt || null;
    return {
      runId,
      sha: sha || null,
      shortSha,
      dir,
      slugs,
      generatedAt,
      manifest,
    };
  });

  // Compare every document slug present in the current run (last column).
  // Documents absent from an earlier baseline run render with a "sem página" column.
  const currentRun = runs[runs.length - 1];
  const commonSlugs = [...currentRun.slugs];

  const onlyInSomeRuns = {};
  const commonSet = new Set(commonSlugs);
  for (const run of runs) {
    const extras = run.slugs.filter((slug) => !commonSet.has(slug));
    if (extras.length > 0) {
      onlyInSomeRuns[run.runId] = extras;
    }
  }

  const resolvedOutputDir = path.resolve(outputDir);
  fs.mkdirSync(resolvedOutputDir, { recursive: true });

  const fontBold = resolveFontFile('Liberation Sans:bold');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-gallery-compare-'));
  const comparedDocuments = [];
  let totalSheets = 0;
  let sheetsWithMissingPages = 0;

  try {
    for (const slug of commonSlugs) {
      const perRun = runs.map((run) => ({
        ...run,
        pages: listPagePngs(run.dir, slug),
      }));
      const maxPages = Math.max(...perRun.map((r) => r.pages.length), 0);
      if (maxPages < 1) {
        continue;
      }

      const slugOutDir = childPath(resolvedOutputDir, slug);
      fs.mkdirSync(slugOutDir, { recursive: true });

      let missingForDoc = 0;
      const pagePixelDiffs = [];
      for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
        const hasMissing = perRun.some((r) => !r.pages[pageIndex]);
        if (hasMissing) {
          missingForDoc += 1;
          sheetsWithMissingPages += 1;
        }
        const pageDims = perRun
          .map((r) => r.pages[pageIndex])
          .filter(Boolean)
          .map((pngPath) => readImageDimensions(pngPath));
        const width = Math.max(...pageDims.map((d) => d.width));
        const height = Math.max(...pageDims.map((d) => d.height));
        const sheetName = `page-${String(pageIndex + 1).padStart(2, '0')}.png`;
        const sheetOut = childPath(slugOutDir, sheetName);
        const pixelDiff = buildComparisonSheet({
          runs: perRun,
          slug,
          pageIndex,
          width,
          height,
          fontBold,
          outputPath: sheetOut,
          tmpDir,
        });
        pagePixelDiffs.push(pixelDiff);
        totalSheets += 1;
      }

      const pagesByRun = {};
      for (const r of perRun) {
        pagesByRun[r.runId] = r.pages.length;
      }
      const totalChangedPixels = pagePixelDiffs.reduce(
        (acc, item) => acc + item.changedPixels,
        0,
      );
      const totalPixels = pagePixelDiffs.reduce(
        (acc, item) => acc + item.totalPixels,
        0,
      );
      comparedDocuments.push({
        slug,
        pagesByRun,
        maxPages,
        missingPageSheets: missingForDoc,
        pagePixelDiffs,
        totalChangedPixels,
        totalPixels,
        changedPercent: computeChangedPercent(totalChangedPixels, totalPixels),
        changedPercentLabel: formatChangedPercent(
          totalChangedPixels,
          totalPixels,
        ),
      });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const pageCountIncreases = detectPageCountIncreases(
    comparedDocuments,
    runs[0].runId,
    currentRun.runId,
  );
  const dataLossReport = runDataLossCheck(runs[0], currentRun);
  const longTextCompleteness = readLongTextCompleteness(currentRun.dir);

  const summary = {
    generatedAt: new Date().toISOString(),
    runs: runs.map(({ runId, sha, shortSha, slugs }) => ({
      runId,
      sha,
      shortSha,
      documentCount: slugs.length,
    })),
    comparedDocuments,
    pageCountIncreases,
    onlyInSomeRuns,
    totalSheets,
    sheetsWithMissingPages,
    dataLossReport,
    longTextCompleteness,
  };

  fs.writeFileSync(
    childPath(resolvedOutputDir, 'comparison-summary.json'),
    `${JSON.stringify(summary, null, 2)}\n`,
    'utf8',
  );
  writeStepSummary(summary);
  console.log(
    `Comparação concluída: ${comparedDocuments.length} documentos, ${totalSheets} pranchas (${sheetsWithMissingPages} com "sem página").`,
  );
  for (const doc of comparedDocuments) {
    const perPage = doc.pagePixelDiffs
      .map((p) => `p${p.page}=${p.changedPercentLabel}`)
      .join(', ');
    console.log(
      `  [pixels] ${doc.slug}: total=${doc.changedPercentLabel} (${perPage})`,
    );
  }
  console.log(
    `Verificação de perda de dados: ${dataLossReport.checkedDocuments} documentos auditados, ${dataLossReport.totalUnexpectedTokens} token(s) ausente(s) fora da allowlist.`,
  );
  const longTextFailed =
    longTextCompleteness.length === 0 ||
    longTextCompleteness.some((entry) => entry.status !== 'PASS');
  console.log(
    'Variantes de texto longo: ' +
      longTextCompleteness
        .map(
          (entry) =>
            entry.filename +
            '=' +
            entry.status +
            ' (' +
            entry.checkedWords +
            ' palavras)',
        )
        .join('; '),
  );
  if (pageCountIncreases.length > 0) {
    for (const inc of pageCountIncreases) {
      console.error(
        `::error::Documento ganhou página(s): ${inc.slug} (${inc.beforePages} -> ${inc.afterPages}).`,
      );
    }
    process.exitCode = 1;
  }
  if (longTextFailed) {
    console.error(
      '::error::Variante de texto longo sem prova de que todas as palavras estão presentes.',
    );
    process.exitCode = 1;
  }
  if (dataLossReport.totalUnexpectedTokens > 0) {
    for (const doc of dataLossReport.documents) {
      if (doc.unexpectedMissing.length > 0) {
        console.error(
          `::error::Perda de conteúdo detectada em ${doc.slug}: ${doc.unexpectedMissing.join(', ')}`,
        );
      }
    }
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  diffDocumentTokens,
  runDataLossCheck,
  buildCompactPdfText,
  buildDehyphenatedCompactPdfText,
  tokenizePdfText,
  isApiDocument,
  detectPageCountIncreases,
  computeChangedPercent,
  formatChangedPercent,
};
