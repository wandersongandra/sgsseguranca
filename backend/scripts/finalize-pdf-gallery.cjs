const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(
  process.env.PDF_GALLERY_ROOT ||
    path.join(process.env.RUNNER_TEMP || process.cwd(), 'pdf-gallery'),
);
const apiDir = path.join(root, 'api');
const templatesDir = path.join(root, 'templates');
const previewRoot = path.join(root, 'previews');
const contactRoot = path.join(root, 'contact-sheets');
const wordPreviewDir = path.join(root, 'word-preview');

const expectedPdfs = [
  'apr-final-assinada.pdf',
  'apr-final-assinada-supersedida.pdf',
  'arr-final-api.pdf',
  'nc-final-api.pdf',
  'nc-final-api-sem-logo.pdf',
  'ficha-epi-final-assinada.pdf',
  'ficha-epi-com-devolucao.pdf',
  'relatorio-fotografico-sintetico-api.pdf',
  'relatorio-mensal-api.pdf',
  'relatorio-fotografico-word-preview.pdf',
  'checklist-backend-api.pdf',
  'dossie-colaborador-backend-api.pdf',
  'pacote-semanal-bundle-api.pdf',
  'apr-template-rascunho.pdf',
  'apr-template-final-assinada.pdf',
  'pt-template-final.pdf',
  'checklist-template-final-assinado.pdf',
  'relatorio-fotografico-template-com-fotos.pdf',
  'nc-template-final.pdf',
  'auditoria-template-final.pdf',
  'dds-template-final-assinado.pdf',
  'certificado-treinamento-template.pdf',
  'relatorio-mensal-template.pdf',
  'rdo-template-final-assinado.pdf',
  'arr-template-final.pdf',
  'cat-template-fechada-assinada.pdf',
  'did-template-executado.pdf',
  'dossie-colaborador-template.pdf',
  'dossie-unidade-template.pdf',
  'relatorio-diario-template.pdf',
  'pt-template-rascunho.pdf',
  'nc-template-rascunho.pdf',
  'checklist-template-rascunho.pdf',
  'dds-template-rascunho.pdf',
  'rdo-template-rascunho.pdf',
  'arr-template-rascunho.pdf',
  'auditoria-template-rascunho.pdf',
  'cat-template-rascunho.pdf',
  'did-template-rascunho.pdf',
  'pt-template-sem-logo.pdf',
  'rdo-template-sem-logo.pdf',
  // Variantes de texto longo (revisão C4/C5): provam ausência de truncamento.
  'nc-final-api-texto-longo.pdf',
  'nc-template-texto-longo.pdf',
  'pt-template-texto-longo.pdf',
  'rdo-template-texto-longo.pdf',
  'checklist-template-texto-longo.pdf',
  'apr-final-api-texto-longo.pdf',
  'apr-template-texto-longo.pdf',
];

const longTextPdfs = [
  'nc-final-api-texto-longo.pdf',
  'nc-template-texto-longo.pdf',
  'pt-template-texto-longo.pdf',
  'rdo-template-texto-longo.pdf',
  'checklist-template-texto-longo.pdf',
  'apr-final-api-texto-longo.pdf',
  'apr-template-texto-longo.pdf',
];

function readLongTextCompleteness() {
  const records = [
    ...readRecords(path.join(apiDir, 'long-text-completeness.jsonl')),
    ...readRecords(path.join(templatesDir, 'long-text-completeness.jsonl')),
  ];
  const byFilename = new Map(
    records.map((record) => [record.filename, record]),
  );
  return longTextPdfs.map((filename) => {
    const record = byFilename.get(filename);
    return {
      filename,
      checkedWords: record ? Number(record.checkedWords || 0) : 0,
      missingWords: record ? Number(record.missingWords || 0) : null,
      status: record && record.status === 'PASS' ? 'PASS' : 'SEM REGISTRO',
    };
  });
}

const expectedPageCounts = new Map([
  ['relatorio-mensal-api.pdf', 1],
  ['relatorio-fotografico-word-preview.pdf', 3],
]);

function readRecords(file) {
  if (!fs.existsSync(file)) {
    return [];
  }
  const records = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      records.push({
        status: 'ERRO',
        filename: '',
        document: 'Registro inválido',
      });
    }
  }
  return records;
}

function locateFile(directory, filename) {
  const candidate = path.join(directory, filename);
  return fs.existsSync(candidate) ? candidate : null;
}

function makeWordPreview(records) {
  const wordRecord = records.find((record) =>
    record.contentType?.includes('wordprocessingml'),
  );
  const wordPath = wordRecord && locateFile(apiDir, wordRecord.filename);
  if (!wordRecord || !wordPath) {
    return {
      filename: 'relatorio-fotografico-word-preview.pdf',
      document: 'Relatório fotográfico · Word (prévia convertida)',
      endpoint:
        'POST /photographic-reports/:id/export/word → conversão local para prévia',
      elapsedMs: wordRecord?.elapsedMs ?? 0,
      file: null,
      status: 'ERRO',
      error: 'arquivo DOCX da exportação não encontrado',
    };
  }

  fs.mkdirSync(wordPreviewDir, { recursive: true });
  const profile = path.join(root, 'libreoffice-profile');
  try {
    execFileSync(
      'libreoffice',
      [
        `-env:UserInstallation=${new URL(`file://${profile}`).href}`,
        '--headless',
        '--convert-to',
        'pdf',
        '--outdir',
        wordPreviewDir,
        wordPath,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch {
    return {
      filename: 'relatorio-fotografico-word-preview.pdf',
      document: 'Relatório fotográfico · Word (prévia convertida)',
      endpoint: wordRecord.endpoint,
      elapsedMs: wordRecord.elapsedMs,
      file: null,
      status: 'ERRO',
      error: 'conversão do DOCX falhou no LibreOffice',
    };
  }
  const converted = path.join(
    wordPreviewDir,
    `${path.basename(wordRecord.filename, '.docx')}.pdf`,
  );
  const destination = path.join(
    wordPreviewDir,
    'relatorio-fotografico-word-preview.pdf',
  );
  if (!fs.existsSync(converted)) {
    return {
      filename: 'relatorio-fotografico-word-preview.pdf',
      document: 'Relatório fotográfico · Word (prévia convertida)',
      endpoint: wordRecord.endpoint,
      elapsedMs: wordRecord.elapsedMs,
      file: null,
      status: 'ERRO',
      error: 'conversão do DOCX não produziu PDF',
    };
  }
  fs.copyFileSync(converted, destination);
  return {
    filename: 'relatorio-fotografico-word-preview.pdf',
    document: 'Relatório fotográfico · Word (prévia convertida)',
    endpoint: wordRecord.endpoint,
    elapsedMs: wordRecord.elapsedMs,
    file: destination,
    status: 'OK',
  };
}

function pageFiles(directory) {
  return fs
    .readdirSync(directory)
    .filter((file) => /^pagina-\d+\.png$/.test(file))
    .sort(
      (left, right) =>
        Number(left.match(/\d+/)?.[0] || 0) -
        Number(right.match(/\d+/)?.[0] || 0),
    )
    .map((file) => path.join(directory, file));
}

function inspectPdf(entry) {
  if (!entry.file || !fs.existsSync(entry.file)) {
    return {
      ...entry,
      pages: 0,
      sizeBytes: 0,
      placeholderTokens: [],
      status: 'ERRO',
      error: entry.error || 'PDF não encontrado',
    };
  }

  try {
    const info = execFileSync('pdfinfo', [entry.file], { encoding: 'utf8' });
    const pages = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1] || 0);
    const sizeBytes = fs.statSync(entry.file).size;
    const text = execFileSync('pdftotext', [entry.file, '-'], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    const normalizedText = text.normalize('NFC').toLocaleLowerCase('pt-BR');
    const monthlyOfficialTemplateMissing =
      entry.filename === 'relatorio-mensal-api.pdf' &&
      !normalizedText.includes('indicadores consolidados do período');
    const aprDraftBadgeMismatch =
      entry.filename === 'apr-template-rascunho.pdf' &&
      (!normalizedText.includes('rascunho') ||
        normalizedText.includes('documento válido'));
    const placeholderTokens = [
      ...new Set(
        [...text.matchAll(/\bundefined\b|\bnull\b|\[object Object\]/gi)].map(
          (match) => match[0].toLowerCase(),
        ),
      ),
    ];
    if (pages < 1 || sizeBytes < 1) {
      return {
        ...entry,
        pages,
        sizeBytes,
        placeholderTokens,
        status: 'ERRO',
        error: 'PDF sem páginas ou vazio',
      };
    }

    const previewDir = path.join(
      previewRoot,
      path.basename(entry.filename, '.pdf'),
    );
    const contactFile = path.join(
      contactRoot,
      `${path.basename(entry.filename, '.pdf')}-contato.png`,
    );
    fs.mkdirSync(previewDir, { recursive: true });
    fs.mkdirSync(contactRoot, { recursive: true });
    execFileSync(
      'pdftoppm',
      ['-r', '110', '-png', entry.file, path.join(previewDir, 'pagina')],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const pagesRendered = pageFiles(previewDir);
    if (pagesRendered.length !== pages) {
      return {
        ...entry,
        pages,
        sizeBytes,
        placeholderTokens,
        status: 'ERRO',
        error: `prévia incompleta (${pagesRendered.length}/${pages} páginas)`,
      };
    }
    execFileSync(
      'montage',
      [
        ...pagesRendered,
        '-thumbnail',
        '420x594',
        '-tile',
        '3x',
        '-geometry',
        '+8+8',
        '-background',
        '#f7f7f5',
        contactFile,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const expectedPageCount = expectedPageCounts.get(entry.filename);
    const pageCountMismatch =
      expectedPageCount !== undefined && expectedPageCount !== pages;

    return {
      ...entry,
      pages,
      sizeBytes,
      placeholderTokens,
      previewDirectory: path.relative(root, previewDir),
      contactSheet: path.relative(root, contactFile),
      status:
        entry.status === 'OK' &&
        !pageCountMismatch &&
        !monthlyOfficialTemplateMissing &&
        !aprDraftBadgeMismatch
          ? 'OK'
          : 'ERRO',
      error: pageCountMismatch
        ? `paginação sintética inesperada (${pages}; esperado ${expectedPageCount})`
        : monthlyOfficialTemplateMissing
          ? 'template mensal oficial não carregado no runtime compilado'
          : aprDraftBadgeMismatch
            ? 'prévia APR em rascunho com selo de validade incorreto'
            : entry.error,
    };
  } catch {
    return {
      ...entry,
      pages: 0,
      sizeBytes: fs.existsSync(entry.file) ? fs.statSync(entry.file).size : 0,
      placeholderTokens: [],
      status: 'ERRO',
      error: 'falha na inspeção ou renderização da prévia',
    };
  }
}

function stageArtifact(entries) {
  const artifactRoot = path.join(root, 'artifact');
  const pdfOutput = path.join(artifactRoot, 'pdfs');
  const previewOutput = path.join(artifactRoot, 'pages');
  const contactOutput = path.join(artifactRoot, 'contact-sheets');
  fs.mkdirSync(pdfOutput, { recursive: true });
  fs.mkdirSync(previewOutput, { recursive: true });
  fs.mkdirSync(contactOutput, { recursive: true });

  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'),
  );
  for (const document of manifest.documents) {
    document.pdfPath = path.posix.join('pdfs', document.filename);
    if (document.previewDirectory) {
      const directory = document.previewDirectory.replace(/\\/g, '/');
      document.previewDirectory = path.posix.join(
        'pages',
        path.posix.basename(directory),
      );
    }
    if (document.contactSheet) {
      const contactSheet = document.contactSheet.replace(/\\/g, '/');
      document.contactSheet = path.posix.join(
        'contact-sheets',
        path.posix.basename(contactSheet),
      );
    }
  }
  fs.writeFileSync(
    path.join(artifactRoot, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );

  for (const entry of entries) {
    if (entry.file && fs.existsSync(entry.file)) {
      fs.copyFileSync(entry.file, path.join(pdfOutput, entry.filename));
    }

    if (entry.previewDirectory) {
      const source = path.resolve(root, entry.previewDirectory);
      const destination = path.join(
        previewOutput,
        path.basename(entry.previewDirectory),
      );
      fs.mkdirSync(destination, { recursive: true });
      for (const page of pageFiles(source)) {
        fs.copyFileSync(page, path.join(destination, path.basename(page)));
      }
    }

    if (entry.contactSheet) {
      const source = path.resolve(root, entry.contactSheet);
      if (fs.existsSync(source)) {
        fs.copyFileSync(
          source,
          path.join(contactOutput, path.basename(source)),
        );
      }
    }
  }
}

function writeSummary(entries, invalid) {
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (!summary) return;
  const rows = entries.map(
    (entry) =>
      `| ${entry.document} | ${entry.endpoint} | ${entry.pages} | ${(entry.sizeBytes / 1024).toFixed(1)} | ${entry.elapsedMs} | ${entry.status} |`,
  );
  const content = [
    '## Galeria de PDFs',
    '',
    '| Documento | Endpoint / gerador | Páginas | KB | Emissão (ms) | Status |',
    '|---|---|---:|---:|---:|---|',
    ...rows,
    '',
    `PDFs sem página válida: ${invalid.length}.`,
    '',
    '### Variantes de texto longo: todas as palavras presentes',
    '',
    '| Arquivo | Palavras distintas conferidas | Status |',
    '|---|---:|---|',
    ...readLongTextCompleteness().map(
      (entry) =>
        `| ${entry.filename} | ${entry.checkedWords} | ${entry.status} |`,
    ),
    `Pré-validação de campos sentinela: ${entries.filter((entry) => entry.placeholderTokens?.length).length} documento(s) com possível texto placeholder; revisar nas prévias.`,
    `Paridade de renderização backend: ${process.env.PDF_GALLERY_BACKEND_PARITY === 'production-dockerfile' ? 'PRODUCTION-EQUIVALENT (backend/Dockerfile · ' + (process.env.PDF_GALLERY_CHROMIUM_VERSION || 'Chromium Debian') + ' · fonts-liberation)' : 'NOT PRODUCTION-EQUIVALENT'}.`,
    'Os dados são sintéticos. Modelos do frontend são prévias estáticas em Node (embutimento de logo no navegador: UNVERIFIED). A foto usada foi gerada dentro do runner.',
    '',
  ].join('\n');
  fs.appendFileSync(summary, content, 'utf8');
}

function main() {
  fs.mkdirSync(root, { recursive: true });
  const records = [
    ...readRecords(path.join(apiDir, 'gallery-records.jsonl')),
    ...readRecords(path.join(templatesDir, 'gallery-records.jsonl')),
  ];
  const byFilename = new Map(
    records.map((record) => [record.filename, record]),
  );
  const wordPreview = makeWordPreview(records);

  const entries = expectedPdfs.map((filename) => {
    if (filename === 'relatorio-fotografico-word-preview.pdf') {
      return wordPreview;
    }
    const record = byFilename.get(filename);
    const file =
      locateFile(apiDir, filename) || locateFile(templatesDir, filename);
    return {
      filename,
      document: record?.document || filename.replace(/\.pdf$/, ''),
      endpoint: record?.endpoint || 'não emitido',
      elapsedMs: Number(record?.elapsedMs || 0),
      file,
      status: record?.status === 'OK' && file ? 'OK' : 'ERRO',
      error: !record
        ? 'registro de emissão ausente'
        : !file
          ? 'arquivo ausente'
          : undefined,
    };
  });
  const inspected = entries.map(inspectPdf);
  const invalid = inspected.filter(
    (entry) => entry.status !== 'OK' || entry.pages < 1,
  );
  const longTextIncomplete = readLongTextCompleteness().filter(
    (entry) => entry.status !== 'PASS',
  );
  fs.writeFileSync(
    path.join(root, 'manifest.json'),
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        runId: process.env.GITHUB_RUN_ID || null,
        commitSha: process.env.GITHUB_SHA || null,
        shortSha: process.env.GITHUB_SHA
          ? process.env.GITHUB_SHA.slice(0, 8)
          : null,
        syntheticLogoConfigured: Boolean(
          process.env.PDF_GALLERY_SYNTHETIC_LOGO_PATH,
        ),
        renderer:
          'Imagem backend/Dockerfile (Chromium Debian + fonts-liberation) para PDFs do backend; geradores jsPDF do frontend em Node para prévias de modelo',
        renderParity: {
          backendImage:
            process.env.PDF_GALLERY_BACKEND_IMAGE || 'unverified-host',
          chromiumVersion:
            process.env.PDF_GALLERY_CHROMIUM_VERSION || 'unknown',
          fontFamilies: (process.env.PDF_GALLERY_FONT_FAMILIES || '')
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean),
          backendProductionEquivalent:
            process.env.PDF_GALLERY_BACKEND_PARITY === 'production-dockerfile',
          frontendBrowserLogoEmbedding: 'UNVERIFIED (jsPDF executado em Node)',
        },
        longTextCompleteness: readLongTextCompleteness(),
        pdfCount: inspected.length,
        invalidCount: invalid.length,
        documents: inspected.map(({ file, ...entry }) => ({
          ...entry,
          sizeKB: Number((entry.sizeBytes / 1024).toFixed(1)),
        })),
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  stageArtifact(inspected);
  writeSummary(inspected, invalid);
  if (longTextIncomplete.length > 0) {
    process.stderr.write(
      'Variante(s) de texto longo sem prova de completude: ' +
        longTextIncomplete.map((entry) => entry.filename).join(', ') +
        '\n',
    );
    process.exitCode = 1;
  }
  if (invalid.length > 0) {
    process.stderr.write(
      `${invalid.length} documento(s) sem emissão ou prévia válida.\n`,
    );
    process.exitCode = 1;
  }
}

try {
  main();
} catch {
  process.stderr.write(
    'Falha ao preparar a galeria de PDFs. Consulte a etapa de conversão/renderização.\n',
  );
  process.exitCode = 1;
}
