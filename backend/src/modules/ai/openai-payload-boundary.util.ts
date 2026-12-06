type LooseRecord = Record<string, unknown>;

const CPF_PATTERN = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const EMAIL_PATTERN = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g;
const PHONE_PATTERN = /\b(?:\+?55\s?)?(?:\(?\d{2}\)?\s?)?(?:9?\d{4})-?\d{4}\b/g;
const CNPJ_PATTERN = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g;
// Brazilian RG (7-9 dígitos com separadores opcionais + dígito verificador)
const RG_PATTERN = /\b\d{1,2}\.?\d{3}\.?\d{3}-?[0-9Xx]\b/g;
// PIS / NIS / PASEP (11 dígitos com separadores)
const PIS_PATTERN = /\b\d{3}\.?\d{5}\.?\d{2}-?\d\b/g;
// CNH (11 dígitos numéricos sem separadores usuais)
const CNH_PATTERN = /\bCNH\s*[:nº°]*\s*\d{9,11}\b/gi;
// Código CID (classificação internacional de doenças)
const CID_PATTERN = /\bCID[- ]?[A-Z]\d{2,3}(?:\.\d{1,2})?\b/gi;
// Nomes precedidos de honoríficos — melhor esforço; falso positivo preferível a vazar PII
const HONORIFIC_NAME_PATTERN =
  /\b(?:Sr\.?|Sra\.?|Dr\.?|Dra\.?|Prof\.?|Profa\.?|Eng\.?|Enfª?\.?)\s+[A-ZÀ-Ú][a-zà-ú]+(?:\s+(?:de|da|do|dos|das|e|el)?\s*[A-ZÀ-Ú][a-zà-ú]+){0,4}/g;

const DIRECT_REDACTION_KEYS = new Set([
  'nome',
  'name',
  'fullname',
  'full_name',
  'workername',
  'worker_name',
  'email',
  'cpf',
  'cnpj',
  'telefone',
  'phone',
  'celular',
]);

const CONTEXT_REDACTION_KEYS = new Set([
  'funcao',
  'função',
  'cargo',
  'role',
  'site',
  'site_name',
  'sitename',
  'company_name',
  'companyname',
  'obra',
  'participants',
  'participant',
  'workers',
  'worker',
  'trabalhadores',
  'trabalhador',
  'employees',
  'employee',
]);

// Campos de narrativa livre com alta densidade de PII (LGPD art. 5, V — dado sensível)
// O conteúdo passa pelo sanitizePrimitiveString mas NÃO é suprimido por completo,
// pois o modelo de IA precisa do texto para análise SST. Nomes sem honorífico e
// sem campo de identidade correlato continuam sendo risco residual.
const SENSITIVE_NARRATIVE_KEYS = new Set([
  'observacoes',
  'observacao',
  'observações',
  'observação',
  'diagnostico',
  'diagnóstico',
  'laudo',
  'resultado',
  'resultado_exame',
  'descricao',
  'descrição',
  'descricao_risco',
  'descricao_incidente',
  'relato',
  'historico',
  'histórico',
  'anamnese',
  'queixa',
  'tratamento',
  'prescricao',
  'prescrição',
  'atestado',
  'cid',
  'medico_responsavel',
  'medicoresponsavel',
  'crm',
  'crm_medico',
]);

const JSON_STYLE_PATTERNS: Array<[RegExp, string]> = [
  [/("nome"\s*:\s*")[^"]*(")/gi, '$1[REDACTED_NAME]$2'],
  [/("name"\s*:\s*")[^"]*(")/gi, '$1[REDACTED_NAME]$2'],
  [/("full_?name"\s*:\s*")[^"]*(")/gi, '$1[REDACTED_NAME]$2'],
  [/("worker_?name"\s*:\s*")[^"]*(")/gi, '$1[REDACTED_NAME]$2'],
  [/("func(?:ao|ão)"\s*:\s*")[^"]*(")/gi, '$1[REDACTED_ROLE]$2'],
  [/("cargo"\s*:\s*")[^"]*(")/gi, '$1[REDACTED_ROLE]$2'],
  [/("role"\s*:\s*")[^"]*(")/gi, '$1[REDACTED_ROLE]$2'],
  [/("site(?:_name)?"\s*:\s*")[^"]*(")/gi, '$1[REDACTED_SITE]$2'],
  [/("company_?name"\s*:\s*")[^"]*(")/gi, '$1[REDACTED_COMPANY]$2'],
];

function normalizeKey(key: string): string {
  return key
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toLowerCase();
}

function sanitizePrimitiveString(value: string): string {
  return value
    .replace(CPF_PATTERN, '[CPF]')
    .replace(CNPJ_PATTERN, '[CNPJ]')
    .replace(RG_PATTERN, '[RG]')
    .replace(PIS_PATTERN, '[PIS]')
    .replace(CNH_PATTERN, '[CNH]')
    .replace(CID_PATTERN, '[CID]')
    .replace(EMAIL_PATTERN, '[EMAIL]')
    .replace(PHONE_PATTERN, '[PHONE]')
    .replace(HONORIFIC_NAME_PATTERN, '[NOME]');
}

type KnownSensitiveValue = {
  value: string;
  replacement: string;
  words: string[];
};

function redactionForKey(key: string): string | null {
  const normalizedKey = normalizeKey(key);
  if (DIRECT_REDACTION_KEYS.has(normalizedKey)) {
    if (normalizedKey === 'email') return '[EMAIL]';
    if (normalizedKey === 'cpf') return '[CPF]';
    if (normalizedKey === 'cnpj') return '[CNPJ]';
    if (['telefone', 'phone', 'celular'].includes(normalizedKey)) {
      return '[PHONE]';
    }
    return '[REDACTED_NAME]';
  }
  if (!CONTEXT_REDACTION_KEYS.has(normalizedKey)) return null;
  if (['funcao', 'cargo', 'role'].includes(normalizedKey)) {
    return '[REDACTED_ROLE]';
  }
  if (['site', 'sitename', 'obra'].includes(normalizedKey)) {
    return '[REDACTED_SITE]';
  }
  return '[REDACTED_CONTEXT]';
}

function collectKnownSensitiveValues(
  value: unknown,
  key: string,
  path: string[],
  values: Map<string, KnownSensitiveValue>,
): void {
  if (typeof value === 'string' || typeof value === 'number') {
    const replacement = redactionForKey(key);
    const raw = String(value).trim();
    if (
      replacement &&
      raw.length >= 3 &&
      raw.length <= 256 &&
      !/^\[[A-Z_]+\]$/.test(raw) &&
      !isOpenAiProtocolStringPath(path, normalizeKey(key))
    ) {
      values.set(`${replacement}:${raw.toLowerCase()}`, {
        value: raw,
        replacement,
        words: raw.split(/\s+/u),
      });
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectKnownSensitiveValues(item, key, path, values);
    }
  } else if (isLooseRecord(value)) {
    for (const [childKey, childValue] of Object.entries(value)) {
      collectKnownSensitiveValues(
        childValue,
        childKey,
        [...path, childKey],
        values,
      );
    }
  }
}

function getKnownSensitiveValues(value: unknown): KnownSensitiveValue[] {
  const values = new Map<string, KnownSensitiveValue>();
  collectKnownSensitiveValues(value, '', [], values);
  return [...values.values()].sort(
    (left, right) => right.value.length - left.value.length,
  );
}

function codePointAt(value: string, offset: number): string | undefined {
  const codePoint = value.codePointAt(offset);
  return codePoint === undefined ? undefined : String.fromCodePoint(codePoint);
}

function codePointBefore(value: string, offset: number): string | undefined {
  if (offset <= 0) return undefined;
  const last = value.charCodeAt(offset - 1);
  const start =
    last >= 0xdc00 && last <= 0xdfff && offset >= 2 ? offset - 2 : offset - 1;
  return value.slice(start, offset);
}

function isWordCharacter(value: string | undefined): boolean {
  return value !== undefined && /[\p{L}\p{N}_]/u.test(value);
}

function matchSensitiveValueAt(
  input: string,
  start: number,
  sensitive: KnownSensitiveValue,
): number | null {
  let offset = start;

  for (let wordIndex = 0; wordIndex < sensitive.words.length; wordIndex += 1) {
    for (const expected of Array.from(sensitive.words[wordIndex])) {
      const actual = codePointAt(input, offset);
      if (!actual || actual.toLowerCase() !== expected.toLowerCase()) {
        return null;
      }
      offset += actual.length;
    }

    if (wordIndex < sensitive.words.length - 1) {
      let whitespace = codePointAt(input, offset);
      if (!whitespace || !/\s/u.test(whitespace)) return null;
      while (whitespace && /\s/u.test(whitespace)) {
        offset += whitespace.length;
        whitespace = codePointAt(input, offset);
      }
    }
  }

  return offset;
}

function redactKnownSensitiveValues(
  value: string,
  sensitiveValues: KnownSensitiveValue[],
): string {
  const result: string[] = [];
  let offset = 0;

  while (offset < value.length) {
    let matched: { end: number; replacement: string } | undefined;
    if (!isWordCharacter(codePointBefore(value, offset))) {
      for (const sensitive of sensitiveValues) {
        const end = matchSensitiveValueAt(value, offset, sensitive);
        if (end !== null && !isWordCharacter(codePointAt(value, end))) {
          matched = { end, replacement: sensitive.replacement };
          break;
        }
      }
    }

    if (matched) {
      result.push(matched.replacement);
      offset = matched.end;
      continue;
    }

    const current = codePointAt(value, offset);
    if (!current) break;
    result.push(current);
    offset += current.length;
  }

  return result.join('');
}

function sanitizeStructuredString(value: string): string {
  return JSON_STYLE_PATTERNS.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    sanitizePrimitiveString(value),
  );
}

function sanitizeByKey(key: string, value: string): string {
  const normalizedKey = normalizeKey(key);

  if (SENSITIVE_NARRATIVE_KEYS.has(normalizedKey)) {
    // Aplica scrubbing completo em campos de narrativa livre (documentos, laudos, relatos)
    return sanitizePrimitiveString(value);
  }

  if (DIRECT_REDACTION_KEYS.has(normalizedKey)) {
    if (normalizedKey === 'email') {
      return '[EMAIL]';
    }
    if (normalizedKey === 'cpf') {
      return '[CPF]';
    }
    if (normalizedKey === 'cnpj') {
      return '[CNPJ]';
    }
    if (
      normalizedKey === 'telefone' ||
      normalizedKey === 'phone' ||
      normalizedKey === 'celular'
    ) {
      return '[PHONE]';
    }
    return '[REDACTED_NAME]';
  }

  if (CONTEXT_REDACTION_KEYS.has(normalizedKey)) {
    if (
      normalizedKey === 'funcao' ||
      normalizedKey === 'cargo' ||
      normalizedKey === 'role'
    ) {
      return '[REDACTED_ROLE]';
    }

    if (
      normalizedKey === 'site' ||
      normalizedKey === 'sitename' ||
      normalizedKey === 'obra'
    ) {
      return '[REDACTED_SITE]';
    }

    if (
      normalizedKey === 'companyname' ||
      normalizedKey === 'participant' ||
      normalizedKey === 'participants' ||
      normalizedKey === 'worker' ||
      normalizedKey === 'workers' ||
      normalizedKey === 'trabalhador' ||
      normalizedKey === 'trabalhadores' ||
      normalizedKey === 'employee' ||
      normalizedKey === 'employees'
    ) {
      return '[REDACTED_CONTEXT]';
    }
  }

  return sanitizeStructuredString(value);
}

const isLooseRecord = (value: unknown): value is LooseRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const OPENAI_PROTOCOL_STRING_KEYS = new Set([
  'model',
  'type',
  'tool_call_id',
  'tool_choice',
  'reasoning_effort',
  'response_format',
]);

const BASE64_IMAGE_DATA_URL_PREFIX = /^data:image\/[a-z0-9.+-]+;base64,/i;

function isBase64ImageDataUrlField(value: string, path: string[]): boolean {
  if (!BASE64_IMAGE_DATA_URL_PREFIX.test(value)) return false;

  const normalizedPath = path.map((part) => normalizeKey(part));
  const key = normalizedPath[normalizedPath.length - 1] || '';
  const parent = normalizedPath[normalizedPath.length - 2] || '';

  return key === 'imageurl' || (key === 'url' && parent === 'imageurl');
}

function sanitizeUnknown(
  value: unknown,
  path: string[],
  sensitiveValues: KnownSensitiveValue[] = [],
): unknown {
  if (typeof value === 'string') {
    if (isBase64ImageDataUrlField(value, path)) return value;
    const parentKey = path[path.length - 1];
    const redactedValue = redactKnownSensitiveValues(value, sensitiveValues);
    return parentKey
      ? sanitizeByKey(parentKey, redactedValue)
      : sanitizeStructuredString(redactedValue);
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeUnknown(item, path, sensitiveValues));
  }

  if (isLooseRecord(value)) {
    const result: LooseRecord = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] = sanitizeUnknown(entry, [...path, key], sensitiveValues);
    }
    return result;
  }

  return value;
}

export function sanitizeForAi(value: unknown): unknown {
  return sanitizeUnknown(value, [], getKnownSensitiveValues(value));
}

export function sanitizeOpenAiRequestBody(
  body: Record<string, unknown>,
): Record<string, unknown> {
  const sensitiveValues = getKnownSensitiveValues(body);
  return sanitizeOpenAiProtocolValue(body, [], sensitiveValues) as Record<
    string,
    unknown
  >;
}

function sanitizeOpenAiProtocolValue(
  value: unknown,
  path: string[],
  sensitiveValues: KnownSensitiveValue[],
): unknown {
  if (typeof value === 'string') {
    if (isBase64ImageDataUrlField(value, path)) return value;
    const parentKey = path[path.length - 1] || '';
    const normalizedKey = normalizeKey(parentKey);
    if (isOpenAiProtocolStringPath(path, normalizedKey)) {
      return sanitizePrimitiveString(value);
    }
    const redactedValue = redactKnownSensitiveValues(value, sensitiveValues);
    if (parentKey) {
      return sanitizeByKey(parentKey, redactedValue);
    }
    return sanitizeStructuredString(redactedValue);
  }

  if (Array.isArray(value)) {
    return value.map((item) =>
      sanitizeOpenAiProtocolValue(item, path, sensitiveValues),
    );
  }

  if (isLooseRecord(value)) {
    const result: LooseRecord = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] = sanitizeOpenAiProtocolValue(
        entry,
        [...path, key],
        sensitiveValues,
      );
    }
    return result;
  }

  return value;
}

function isOpenAiProtocolStringPath(
  path: string[],
  normalizedKey: string,
): boolean {
  if (OPENAI_PROTOCOL_STRING_KEYS.has(normalizedKey)) {
    return true;
  }

  const normalizedPath = path.map((part) => normalizeKey(part));
  const parent = normalizedPath[normalizedPath.length - 2] || '';
  const grandparent = normalizedPath[normalizedPath.length - 3] || '';

  if (normalizedKey === 'role' && parent === 'messages') {
    return true;
  }

  if (normalizedKey === 'name' && parent === 'function') {
    return true;
  }

  if (
    normalizedKey === 'name' &&
    parent === 'tool' &&
    grandparent === 'tools'
  ) {
    return true;
  }

  return false;
}
