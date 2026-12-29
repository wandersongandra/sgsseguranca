'use strict';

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
  'ficha-epi-pin-api.pdf',
  'relatorio-fotografico-sintetico-api.pdf',
  'relatorio-mensal-api.pdf',
  'relatorio-fotografico-word-preview.pdf',
  'checklist-backend-api.pdf',
  'checklist-backend-pin-api.pdf',
  'dossie-colaborador-backend-api.pdf',
  'pacote-semanal-bundle-api.pdf',
  'apr-template-rascunho.pdf',
  'apr-template-final-assinada.pdf',
  'pt-template-final.pdf',
  'pet-template-final.pdf',
  'checklist-template-final-assinado.pdf',
  'auditoria-template-final.pdf',
  'dds-template-final-assinado.pdf',
  'dds-template-equipe-grande.pdf',
  'certificado-treinamento-template.pdf',
  'comprovante-treinamento-template.pdf',
  'relatorio-mensal-template.pdf',
  'rdo-template-final-assinado.pdf',
  'arr-template-final.pdf',
  'cat-template-fechada-assinada.pdf',
  'did-template-executado.pdf',
  'dossie-colaborador-template.pdf',
  'dossie-unidade-template.pdf',
  'relatorio-diario-template.pdf',
  'pt-template-rascunho.pdf',
  'pet-template-rascunho.pdf',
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
  'pt-template-texto-longo.pdf',
  'rdo-template-texto-longo.pdf',
  'checklist-template-texto-longo.pdf',
  'apr-final-api-texto-longo.pdf',
  'apr-template-texto-longo.pdf',
];

const longTextPdfs = [
  'nc-final-api-texto-longo.pdf',
  'pt-template-texto-longo.pdf',
  'rdo-template-texto-longo.pdf',
  'checklist-template-texto-longo.pdf',
  'apr-final-api-texto-longo.pdf',
  'apr-template-texto-longo.pdf',
];

// Amostras não-rascunho isentas da exigência de token= na URL de validação:
// - 2 APRs de navegador (em produção aprGenerator.ts é apenas rascunho; o backend não
//   expõe /aprs/:id/validation-context).
// A verificação de que o código da URL aparece como texto no documento vale para todos os 48 PDFs.
const OFFICIAL_TOKEN_EXEMPT_PDFS = new Set([
  'apr-template-final-assinada.pdf',
  'apr-template-texto-longo.pdf',
]);

// Amostras consolidadas ou geradas sem link público próprio de validação.
const OFFICIAL_VALIDATION_URL_OPTIONAL_PDFS = new Set([
  'relatorio-fotografico-word-preview.pdf',
  'pacote-semanal-bundle-api.pdf',
  'relatorio-diario-template.pdf',
]);

const STANDALONE_UPPERCASE_DATA_VALUES = new Set([
  'SIM',
  'NÃO',
  'NAO',
  'N/A',
  'OK',
  'MEDIUM',
  'HIGH',
  'LOW',
  'CRITICAL',
  'ABERTA',
  'FECHADA',
  'APROVADA',
  'PENDENTE',
  'CONFORME',
  'NÃO CONFORME',
  'NAO CONFORME',
  'ATIVO',
  'INATIVO',
  'VÁLIDO',
  'VALIDO',
  'VENCIDO',
  'EMITIDO',
  'TRATADA',
  'EXECUTADO',
  'PUBLICADO',
  'ENCERRADA',
]);

function decodeXmlEntities(text) {
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseXmlAttributes(attrText) {
  const attrs = {};
  const attrRe = /([A-Za-z0-9_-]+)="([^"]*)"/g;
  let match;
  while ((match = attrRe.exec(attrText)) !== null) {
    attrs[match[1]] = match[2];
  }
  return attrs;
}

/**
 * Converte a saída XML de `pdftotext -bbox <arquivo> -` em páginas com palavras
 * posicionadas (`xMin`, `yMin`, `xMax`, `yMax`, `text`).
 */
function parseBboxPages(bboxXml) {
  const pages = [];
  const pageRe = /<page\b([^>]*)>([\s\S]*?)<\/page>/g;
  const wordRe = /<word\b([^>]*)>([\s\S]*?)<\/word>/g;
  let pageMatch;
  let pageIndex = 0;

  while ((pageMatch = pageRe.exec(String(bboxXml || ''))) !== null) {
    pageIndex += 1;
    const pageAttrs = parseXmlAttributes(pageMatch[1]);
    const width = Number(pageAttrs.width || 0);
    const height = Number(pageAttrs.height || 0);
    const body = pageMatch[2];
    const words = [];
    let wordMatch;

    while ((wordMatch = wordRe.exec(body)) !== null) {
      const attrs = parseXmlAttributes(wordMatch[1]);
      const text = decodeXmlEntities(wordMatch[2]).trim();
      if (!text) continue;
      words.push({
        xMin: Number(attrs.xMin || 0),
        yMin: Number(attrs.yMin || 0),
        xMax: Number(attrs.xMax || 0),
        yMax: Number(attrs.yMax || 0),
        text,
      });
    }

    pages.push({ pageNumber: pageIndex, width, height, words });
  }

  return pages;
}

function groupPageWordsIntoLines(words) {
  const sorted = [...(words || [])].sort((a, b) => {
    const bucketA = Math.round(a.yMin / 3.0);
    const bucketB = Math.round(b.yMin / 3.0);
    if (bucketA !== bucketB) return bucketA - bucketB;
    return a.xMin - b.xMin;
  });

  const lines = [];
  for (const word of sorted) {
    const prev = lines[lines.length - 1];
    if (!prev || Math.abs(word.yMin - prev.yMin) > 3.5) {
      lines.push({
        yMin: word.yMin,
        yMax: word.yMax,
        words: [word],
      });
    } else {
      prev.yMax = Math.max(prev.yMax, word.yMax);
      prev.words.push(word);
    }
  }

  for (const line of lines) {
    line.words.sort((a, b) => a.xMin - b.xMin);
    line.text = line.words.map((w) => w.text).join(' ');
    line.xMin = line.words[0]?.xMin ?? 0;
    line.xMax = line.words[line.words.length - 1]?.xMax ?? 0;
  }

  lines.sort((a, b) => a.yMin - b.yMin);
  return lines;
}

function isWatermarkWord(word) {
  if (!word) return false;
  const height = Number(word.yMax || 0) - Number(word.yMin || 0);
  const low = String(word.text || '')
    .normalize('NFC')
    .toLocaleLowerCase('pt-BR')
    .trim();
  if (height > 25 && (low.includes('rascunho') || low.includes('supersed'))) {
    return true;
  }
  if (
    height > 22 &&
    (/^[a-zà-ü]$/i.test(low) ||
      /^(?:[rascunho]+|vers[aã]o|supersedida)$/.test(low))
  ) {
    return true;
  }
  return false;
}

function isWatermarkLine(lineText) {
  const low = String(lineText || '')
    .normalize('NFC')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/g, ' ')
    .trim();
  return (
    low === 'rascunho' ||
    low.includes('rascunho - não é documento oficial') ||
    low.includes('rascunho - nao e documento oficial') ||
    low.includes('versão supersedida') ||
    low.includes('versao supersedida') ||
    low.includes('v e r s ã o')
  );
}

function isPageHeaderLine(line) {
  return Number(line.yMax || 0) <= 80;
}

function isPageFooterLine(line, pageHeight) {
  if (!pageHeight || line.yMin < pageHeight - 50) {
    return false;
  }
  const low = String(line.text || '')
    .normalize('NFC')
    .toLocaleLowerCase('pt-BR');
  return [
    'página ',
    'pagina ',
    'emitido pelo sgs',
    'gerado em ',
    'sgs · segurança do trabalho',
    'sgs - sistema de gestão',
    'documento eletrônico sgs',
    'prévia — documento não oficial',
    'prévia - documento não oficial',
    'previa - documento nao oficial',
    'código:',
    'codigo:',
    'id ',
    'capa ·',
    'documento confidencial',
  ].some((marker) => low.includes(marker));
}

function isOrphanHeadingOrLabelLine(lineText) {
  const trimmed = String(lineText || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
  if (!trimmed) return false;
  if (/https?:\/\//i.test(trimmed) || /\/validar\//i.test(trimmed)) {
    return false;
  }

  // Rótulo de campo terminando com ":" sem valor na mesma linha ou abaixo.
  if (/[A-Za-zÀ-ÖØ-öø-ÿ]\s*:$/.test(trimmed)) {
    return true;
  }

  // Título de seção ou rótulo(s) de campo em caixa alta sem conteúdo abaixo.
  const hasLetters = /[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/.test(trimmed);
  const hasLowercase = /[a-zà-öø-ÿ]/.test(trimmed);
  if (!hasLetters || hasLowercase) {
    return false;
  }

  // Ignora valores puros de dados em caixa alta (datas, hashes, códigos e enums simples).
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) return false;
  if (/\b[0-9A-F]{16,}\b/.test(trimmed)) return false;
  if (/^[A-Z]{2,14}(?:-[A-Z0-9]+)*-\d+[A-Z0-9-]*$/.test(trimmed)) {
    return false;
  }
  if (STANDALONE_UPPERCASE_DATA_VALUES.has(trimmed)) {
    return false;
  }

  return true;
}

function isWrappedValidationTokenContinuation(lineText, previousLineText) {
  const candidate = String(lineText || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
  const prev = String(previousLineText || '').trim();
  if (!candidate || !prev || !/^[A-Za-z0-9_-]{1,27}$/.test(candidate)) {
    return false;
  }
  const tokenMatch = /(?:^|[?&])token=([A-Za-z0-9_-]{16,42})$/i.exec(prev);
  if (!tokenMatch) {
    return false;
  }
  const totalLength = tokenMatch[1].length + candidate.length;
  return totalLength >= 42 && totalLength <= 44;
}

/**
 * Check 5a: nenhuma página termina com um título de seção ou rótulo de campo
 * sem conteúdo abaixo dele.
 */
function checkOrphanPageEndings(pages) {
  const violations = [];

  for (const page of pages || []) {
    const nonWatermarkWords = (page.words || []).filter(
      (w) => !isWatermarkWord(w),
    );
    const lines = groupPageWordsIntoLines(nonWatermarkWords);
    const bodyLines = lines.filter(
      (line) =>
        !isWatermarkLine(line.text) && !isPageFooterLine(line, page.height),
    );
    if (bodyLines.length === 0) continue;

    const lastLine = bodyLines[bodyLines.length - 1];
    const previousLine =
      bodyLines.length >= 2 ? bodyLines[bodyLines.length - 2] : null;
    if (
      isWrappedValidationTokenContinuation(
        lastLine.text,
        previousLine ? previousLine.text : '',
      )
    ) {
      continue;
    }
    if (isOrphanHeadingOrLabelLine(lastLine.text)) {
      violations.push({
        page: page.pageNumber,
        line: lastLine.text,
      });
    }
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

/**
 * Check 5d (PR 5 item 7.3): nenhuma página pode conter apenas cabeçalho,
 * rodapé e marca d'água (página em branco).
 */
function checkEmptyContentPages(pages) {
  const violations = [];

  for (const page of pages || []) {
    const nonWatermarkWords = (page.words || []).filter(
      (w) => !isWatermarkWord(w),
    );
    const lines = groupPageWordsIntoLines(nonWatermarkWords);
    const bodyLines = lines.filter(
      (line) =>
        !isWatermarkLine(line.text) &&
        !isPageHeaderLine(line) &&
        !isPageFooterLine(line, page.height),
    );
    if (bodyLines.length === 0) {
      violations.push({ page: page.pageNumber });
    }
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

/**
 * Check 5e (PR 5 item 7.3): caixas de palavras sobrepostas em mais de 1 pt
 * de largura e mais de 45% da altura reprovam (ignorando marca d'água).
 */
function checkOverlappingText(pages) {
  const violations = [];

  for (const page of pages || []) {
    const words = (page.words || []).filter(
      (w) => !isWatermarkWord(w) && !isWatermarkLine(w.text),
    );
    for (let i = 0; i < words.length; i += 1) {
      const a = words[i];
      const hA = a.yMax - a.yMin;
      if (hA <= 0) continue;
      for (let j = i + 1; j < words.length; j += 1) {
        const b = words[j];
        const hB = b.yMax - b.yMin;
        if (hB <= 0) continue;

        const overlapW = Math.min(a.xMax, b.xMax) - Math.max(a.xMin, b.xMin);
        if (overlapW <= 1) continue;

        const overlapH = Math.min(a.yMax, b.yMax) - Math.max(a.yMin, b.yMin);
        if (overlapH <= 0) continue;

        const minH = Math.min(hA, hB);
        const overlapRatio = overlapH / minH;
        if (overlapRatio > 0.45) {
          violations.push({
            page: page.pageNumber,
            wordA: a.text,
            wordB: b.text,
            overlapW: Number(overlapW.toFixed(2)),
            overlapRatio: Number(overlapRatio.toFixed(2)),
          });
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

// Amostras cujo gerador de navegador em produção só emite cópia local
// de contingência (rascunho), embora o nome do arquivo não contenha "rascunho".
const DRAFT_ONLY_GALLERY_PDFS = new Set(['relatorio-mensal-template.pdf']);

function isDraftFilename(filename) {
  const name = String(filename || '');
  return /rascunho/i.test(name) || DRAFT_ONLY_GALLERY_PDFS.has(name);
}

function parseValidationUrlDetails(rawUrl) {
  const cleaned = String(rawUrl || '').trim();
  let code = null;
  let token = null;
  let parsed = null;

  try {
    // Sem URL base de fallback: link relativo (/validar/... ou /public/...)
    // deve falhar na conversão e reprovar a amostra oficial.
    parsed = new URL(cleaned);
  } catch {
    parsed = null;
  }

  const isAbsoluteHttps = parsed !== null && parsed.protocol === 'https:';
  const validarPathMatch = parsed
    ? /^\/validar\/([^/?#\s]+)$/i.exec(parsed.pathname)
    : null;
  const isApiVerifyPath = parsed
    ? /\/public\/[^/?#\s]+\/verify/i.test(parsed.pathname)
    : /\/public\/[^/?#\s]+\/verify/i.test(cleaned);
  const hasLegacyQueryParams = Boolean(
    parsed &&
    (parsed.searchParams.has('module') || parsed.searchParams.has('mode')),
  );

  if (parsed) {
    token = parsed.searchParams.get('token');
    if (validarPathMatch) {
      code = decodeURIComponent(validarPathMatch[1]);
    } else if (/\/public\/[^/]+\/verify$/i.test(parsed.pathname)) {
      code = parsed.searchParams.get('code');
    }
  } else {
    const validarMatch = /\/validar\/([^/?#\s]+)/i.exec(cleaned);
    if (validarMatch) {
      code = validarMatch[1];
    }
    const tokenMatch = /[?&]token=([^&\s]+)/i.exec(cleaned);
    if (tokenMatch) {
      token = tokenMatch[1];
    }
  }

  return {
    url: cleaned,
    code: code ? code.trim() : null,
    token: token ? token.trim() : null,
    isAbsoluteHttps,
    isValidPublicValidarPath: Boolean(validarPathMatch),
    isApiVerifyPath,
    hasLegacyQueryParams,
  };
}

// O fim de linha pode cair em qualquer ponto do endereço, inclusive logo depois
// do domínio. A leitura parte do começo da URL e só depois confere o caminho.
const URL_START_RE = /^https?:\/\/|\/validar\/|\/public\/[^\s]*\/verify/i;
const VALIDATION_PATH_RE = /\/validar\/|\/public\/[^/?#\s]+\/verify/i;

const URL_CONTINUATION_STOP_RE =
  /^(?:status:|c[oó]digo:|hash:|emitido\s|gerado\s|sgs\b|este\s+pdf|p[aá]gina\s|id:|tenant\s|assinatura\b)/i;
const URL_CHUNK_RE = /^[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/;

function extractValidationUrlsFromPages(pages) {
  const results = [];

  for (const page of pages || []) {
    const lines = groupPageWordsIntoLines(page.words);

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const anchorWord = line.words.find((w) => URL_START_RE.test(w.text));
      if (!anchorWord) continue;

      const sameLineWords = line.words.filter(
        (w) => w.xMin >= anchorWord.xMin - 2,
      );
      const urlWords = [...sameLineWords];
      let urlStr = sameLineWords.map((w) => w.text).join('');
      let prevYMax = line.yMax;
      const isCenteredLayout =
        page.width > 0 &&
        anchorWord.xMin < page.width * 0.45 &&
        line.xMax > page.width * 0.6;
      const minContinuationX = isCenteredLayout ? 0 : anchorWord.xMin - 2;

      for (let j = i + 1; j < lines.length; j += 1) {
        const nextLine = lines[j];
        if (nextLine.yMin - prevYMax > 10) break;

        const candidateWords = nextLine.words.filter(
          (w) => w.xMin >= minContinuationX,
        );
        if (candidateWords.length === 0) break;

        const candidateText = candidateWords.map((w) => w.text).join(' ');
        if (URL_CONTINUATION_STOP_RE.test(candidateText)) break;
        if (!URL_CHUNK_RE.test(candidateText)) break;

        urlWords.push(...candidateWords);
        urlStr += candidateText;
        prevYMax = nextLine.yMax;
      }

      if (!VALIDATION_PATH_RE.test(urlStr)) continue;

      const details = parseValidationUrlDetails(urlStr);
      results.push({
        page: page.pageNumber,
        ...details,
        urlWords,
      });
    }
  }

  return results;
}

/**
 * Check 5b:
 * - amostra oficial que imprime URL de validação também imprime token=;
 *   (exceção explícita apenas para os 3 blocos legados removidos na PR 3 e as
 *    2 APRs de navegador, mantendo a checagem de código nos 48 PDFs);
 * - o código presente na URL aparece também como texto fora da URL no documento.
 */
function checkValidationUrls(filename, pages, fullText) {
  const urls = extractValidationUrlsFromPages(pages);
  const violations = [];
  const isDraft = isDraftFilename(filename);
  const requireToken = !isDraft && !OFFICIAL_TOKEN_EXEMPT_PDFS.has(filename);

  // Exclui exatamente os nós de palavra pertencentes às URLs de validação
  // (por identidade do objeto de palavra), preservando todas as demais
  // ocorrências do código no cabeçalho, corpo e rodapé.
  const urlWordSet = new Set();
  for (const item of urls) {
    for (const word of item.urlWords || []) {
      urlWordSet.add(word);
    }
  }

  let hasBboxWords = false;
  const nonUrlTokens = [];
  for (const page of pages || []) {
    for (const word of page.words || []) {
      hasBboxWords = true;
      if (!urlWordSet.has(word)) {
        nonUrlTokens.push(word.text);
      }
    }
  }
  // Quando há palavras posicionadas (bbox), nunca voltar para fullText caso
  // nonUrlTokens fique vazio: um PDF contendo apenas a própria URL não pode
  // usar a URL para validar a si mesmo.
  const compactDocText = (
    hasBboxWords ? nonUrlTokens.join('') : String(fullText || '')
  )
    .normalize('NFC')
    .replace(/\s+/g, '')
    .toUpperCase();

  // Endereço impresso que a leitura não reconhece reprova. Sem isto, uma quebra
  // de linha diferente faria a amostra passar sem nenhuma verificação.
  const compactPrintedText = (
    hasBboxWords
      ? pages.flatMap((page) => page.words.map((word) => word.text)).join('')
      : String(fullText || '')
  ).replace(/\s+/g, '');

  // PR 5 item 7.3: rascunhos não podem imprimir nenhum link de validação.
  if (isDraft) {
    if (urls.length > 0 || VALIDATION_PATH_RE.test(compactPrintedText)) {
      violations.push('rascunho não pode conter link de validação');
    }
    return {
      ok: violations.length === 0,
      urls: urls.map(({ page, url, code, token }) => ({
        page,
        url,
        code,
        hasToken: Boolean(token),
      })),
      violations,
    };
  }

  if (urls.length === 0 && VALIDATION_PATH_RE.test(compactPrintedText)) {
    violations.push(
      'URL de validação impressa, mas não reconhecida pela checagem',
    );
  } else if (
    urls.length === 0 &&
    !OFFICIAL_VALIDATION_URL_OPTIONAL_PDFS.has(filename)
  ) {
    violations.push(
      'amostra oficial sem URL absoluta https://.../validar/<code>',
    );
  }

  for (const item of urls) {
    if (item.isApiVerifyPath) {
      violations.push(
        `pág. ${item.page}: URL de validação aponta para rota de API em vez de /validar/ (${item.url})`,
      );
    } else if (!item.isAbsoluteHttps) {
      violations.push(
        `pág. ${item.page}: URL de validação oficial deve ser https:// absoluta (${item.url})`,
      );
    } else if (!item.isValidPublicValidarPath) {
      violations.push(
        `pág. ${item.page}: URL de validação oficial deve usar o caminho /validar/<code> (${item.url})`,
      );
    }

    if (item.hasLegacyQueryParams) {
      violations.push(
        `pág. ${item.page}: URL de validação não pode conter module= ou mode= (${item.url})`,
      );
    }

    if (requireToken && !item.token) {
      violations.push(
        `pág. ${item.page}: URL de validação oficial sem parâmetro token= (${item.url})`,
      );
    }

    if (!item.code) {
      violations.push(
        `pág. ${item.page}: URL de validação sem código identificável (${item.url})`,
      );
    } else if (!compactDocText.includes(item.code.toUpperCase())) {
      violations.push(
        `pág. ${item.page}: código "${item.code}" da URL de validação não aparece como texto no documento`,
      );
    }
  }

  return {
    ok: violations.length === 0,
    urls: urls.map(({ page, url, code, token }) => ({
      page,
      url,
      code,
      hasToken: Boolean(token),
    })),
    violations,
  };
}

/**
 * Check 5c: todo rascunho declara ser rascunho e nunca afirma ser documento válido.
 */
function checkDraftValidityWording(filename, fullText) {
  if (!isDraftFilename(filename)) {
    return { ok: true, violations: [] };
  }

  const normalized = String(fullText || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
  const lower = normalized.toLocaleLowerCase('pt-BR');
  const violations = [];

  if (!lower.includes('rascunho')) {
    violations.push('rascunho não informa explicitamente a palavra "rascunho"');
  }

  const forbiddenPatterns = [
    {
      re: /documento\s+(?:final\s+)?v[aá]lido/i,
      label: 'afirma ser "documento válido"',
    },
    {
      re: /documento\s+eletr[oô]nico\s+sgs/i,
      label: 'exibe rodapé oficial "Documento eletrônico SGS"',
    },
    {
      re: /emitido\s+pelo\s+sistema\s+sgs/i,
      label: 'afirma ter sido "emitido pelo sistema SGS"',
    },
    {
      re: /status\s*:\s*(?:documento\s+)?(?:final\s+)?(?:v[aá]lido|oficial)/i,
      label: 'status declara documento válido/oficial',
    },
  ];

  for (const { re, label } of forbiddenPatterns) {
    if (re.test(normalized)) {
      violations.push(`rascunho ${label}`);
    }
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

function validatePdfQuality({ filename, pages, fullText }) {
  const orphanCheck = checkOrphanPageEndings(pages);
  const emptyPageCheck = checkEmptyContentPages(pages);
  const overlapCheck = checkOverlappingText(pages);
  const validationUrlCheck = checkValidationUrls(filename, pages, fullText);
  const draftCheck = checkDraftValidityWording(filename, fullText);

  const errors = [];
  if (!orphanCheck.ok) {
    const details = orphanCheck.violations
      .map((v) => `pág. ${v.page} ("${v.line}")`)
      .join('; ');
    errors.push(`título ou rótulo órfão no fim da página: ${details}`);
  }
  if (!emptyPageCheck.ok) {
    const details = emptyPageCheck.violations
      .map((v) => `pág. ${v.page}`)
      .join(', ');
    errors.push(
      `página em branco ou apenas com cabeçalho e rodapé: ${details}`,
    );
  }
  if (!overlapCheck.ok) {
    const details = overlapCheck.violations
      .slice(0, 5)
      .map(
        (v) =>
          `pág. ${v.page} ("${v.wordA}" sobre "${v.wordB}", ${v.overlapW}pt/${Math.round(v.overlapRatio * 100)}%)`,
      )
      .join('; ');
    errors.push(`texto sobreposto detectado: ${details}`);
  }
  if (!validationUrlCheck.ok) {
    errors.push(validationUrlCheck.violations.join('; '));
  }
  if (!draftCheck.ok) {
    errors.push(draftCheck.violations.join('; '));
  }

  return {
    ok: errors.length === 0,
    orphanCheck,
    emptyPageCheck,
    overlapCheck,
    validationUrlCheck,
    draftCheck,
    errors,
  };
}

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
  ['dossie-colaborador-template.pdf', 2],
  ['dossie-colaborador-backend-api.pdf', 2],
  ['dds-template-equipe-grande.pdf', 2],
  ['dds-template-final-assinado.pdf', 1],
  ['dds-template-rascunho.pdf', 1],
  ['certificado-treinamento-template.pdf', 1],
  ['comprovante-treinamento-template.pdf', 1],
  ['checklist-template-final-assinado.pdf', 1],
  ['checklist-template-rascunho.pdf', 1],
  ['rdo-template-final-assinado.pdf', 2],
  ['rdo-template-rascunho.pdf', 2],
  ['rdo-template-sem-logo.pdf', 2],
  ['rdo-template-texto-longo.pdf', 3],
  ['pt-template-final.pdf', 8],
  ['pt-template-rascunho.pdf', 8],
  ['pt-template-sem-logo.pdf', 8],
  ['pt-template-texto-longo.pdf', 9],
  ['apr-template-rascunho.pdf', 3],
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
      source: 'api',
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
      source: 'api',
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
      source: 'api',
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
    source: 'api',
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
    const bboxXml = execFileSync('pdftotext', ['-bbox', entry.file, '-'], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    const bboxPages = parseBboxPages(bboxXml);
    const normalizedText = text.normalize('NFC').toLocaleLowerCase('pt-BR');
    const monthlyOfficialTemplateMissing =
      entry.filename === 'relatorio-mensal-api.pdf' &&
      !normalizedText.includes('indicadores consolidados do período');
    const quality = validatePdfQuality({
      filename: entry.filename,
      pages: bboxPages,
      fullText: text,
    });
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

    const failureReasons = [];
    if (pageCountMismatch) {
      failureReasons.push(
        `paginação sintética inesperada (${pages}; esperado ${expectedPageCount})`,
      );
    }
    if (monthlyOfficialTemplateMissing) {
      failureReasons.push(
        'template mensal oficial não carregado no runtime compilado',
      );
    }
    if (!quality.ok) {
      failureReasons.push(...quality.errors);
    }
    if (entry.error) {
      failureReasons.push(entry.error);
    }

    return {
      ...entry,
      pages,
      sizeBytes,
      placeholderTokens,
      qualityChecks: {
        orphanPageEndings: quality.orphanCheck.ok ? 'PASS' : 'FAIL',
        emptyContentPages: quality.emptyPageCheck.ok ? 'PASS' : 'FAIL',
        overlappingText: quality.overlapCheck.ok ? 'PASS' : 'FAIL',
        validationUrls: quality.validationUrlCheck.ok ? 'PASS' : 'FAIL',
        draftWording: quality.draftCheck.ok ? 'PASS' : 'FAIL',
      },
      previewDirectory: path.relative(root, previewDir),
      contactSheet: path.relative(root, contactFile),
      status:
        entry.status === 'OK' && failureReasons.length === 0 ? 'OK' : 'ERRO',
      error: failureReasons.length > 0 ? failureReasons.join(' | ') : undefined,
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
      `| ${entry.document} | ${entry.endpoint} | ${entry.pages} | ${(entry.sizeBytes / 1024).toFixed(1)} | ${entry.elapsedMs} | ${entry.status}${entry.error ? ` (${entry.error})` : ''} |`,
  );
  const content = [
    '## Galeria de PDFs',
    '',
    '| Documento | Endpoint / gerador | Páginas | KB | Emissão (ms) | Status |',
    '|---|---|---:|---:|---:|---|',
    ...rows,
    '',
    `PDFs sem página válida ou com falha de checagem: ${invalid.length}.`,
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
    const apiFile = locateFile(apiDir, filename);
    const templateFile = apiFile ? null : locateFile(templatesDir, filename);
    const file = apiFile || templateFile;
    const source = apiFile
      ? 'api'
      : templateFile
        ? 'browser'
        : String(record?.endpoint || '').startsWith('frontend/')
          ? 'browser'
          : 'api';
    return {
      filename,
      document: record?.document || filename.replace(/\.pdf$/, ''),
      endpoint: record?.endpoint || 'não emitido',
      source,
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
    for (const entry of invalid) {
      process.stderr.write(
        `Falha em ${entry.filename}: ${entry.error || 'inválido'}\n`,
      );
    }
    process.stderr.write(
      `${invalid.length} documento(s) sem emissão ou prévia válida.\n`,
    );
    process.exitCode = 1;
  }
}

if (require.main === module) {
  try {
    main();
  } catch {
    process.stderr.write(
      'Falha ao preparar a galeria de PDFs. Consulte a etapa de conversão/renderização.\n',
    );
    process.exitCode = 1;
  }
}

module.exports = {
  OFFICIAL_TOKEN_EXEMPT_PDFS,
  parseBboxPages,
  groupPageWordsIntoLines,
  isOrphanHeadingOrLabelLine,
  checkOrphanPageEndings,
  checkEmptyContentPages,
  checkOverlappingText,
  extractValidationUrlsFromPages,
  parseValidationUrlDetails,
  checkValidationUrls,
  isDraftFilename,
  checkDraftValidityWording,
  validatePdfQuality,
  inspectPdf,
};
