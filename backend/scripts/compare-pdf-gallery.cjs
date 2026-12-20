'use strict';

const { execFileSync } = require('node:child_process');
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
    '',
    '| Documento | ' +
      summary.runs.map((r) => `Págs (${r.runId})`).join(' | ') +
      ' | Pranchas |',
    '|---|' + summary.runs.map(() => '---:').join('|') + '|---:|',
    ...summary.comparedDocuments.map((doc) => {
      const counts = summary.runs
        .map((r) => String(doc.pagesByRun[r.runId] ?? 0))
        .join(' | ');
      return `| ${doc.slug} | ${counts} | ${doc.maxPages} |`;
    }),
    '',
  ];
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
    return { runId, sha: sha || null, shortSha, dir, slugs };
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
        buildComparisonSheet({
          runs: perRun,
          slug,
          pageIndex,
          width,
          height,
          fontBold,
          outputPath: sheetOut,
          tmpDir,
        });
        totalSheets += 1;
      }

      const pagesByRun = {};
      for (const r of perRun) {
        pagesByRun[r.runId] = r.pages.length;
      }
      comparedDocuments.push({
        slug,
        pagesByRun,
        maxPages,
        missingPageSheets: missingForDoc,
      });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    runs: runs.map(({ runId, sha, shortSha, slugs }) => ({
      runId,
      sha,
      shortSha,
      documentCount: slugs.length,
    })),
    comparedDocuments,
    onlyInSomeRuns,
    totalSheets,
    sheetsWithMissingPages,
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
}

main();
