const REDACTED = '[REDACTED]';
const MAX_TEXT_LENGTH = 4000;
const MAX_DEPTH = 12;
const SENSITIVE_KEY_PATTERN =
  /password|passwd|secret|token|authorization|cookie|headers?|body|form|email|cpf|cnpj|phone|telefone|mobile|address|endereco|medical|health|diagnos|laudo|anamnese|queixa|tratamento|prescri|atestado|user|tenant|company|document|query|payload|vars|ipaddress/i;
const SENSITIVE_REQUEST_KEYS = new Set([
  'body',
  'cookies',
  'data',
  'env',
  'form',
  'headers',
  'querystring',
]);

const TOKEN_PATH_SEGMENT_RE =
  /^(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?|[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+|[A-Za-z0-9_-]{16,})$/;

function redactPathTokenSegments(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => {
      if (!segment) return segment;
      const match = /^([^.,;:!?)]+)([.,;:!?)]*)$/.exec(segment);
      const core = match?.[1] ?? segment;
      const suffix = match?.[2] ?? '';
      return TOKEN_PATH_SEGMENT_RE.test(core) ? `${REDACTED}${suffix}` : segment;
    })
    .join('/');
}

function scrubUrlsAndPathTokensInText(text: string): string {
  return text.replace(/(?:https?:\/\/[^\s"'<>#]+|(?<=^|[\s"'(\[<:,=])\/[^\s"'<>#]*)/gi, (raw) => {
    const clean = raw.split('?')[0]?.split('#')[0] || raw;
    if (/^https?:\/\//i.test(clean)) {
      try {
        const parsed = new URL(clean);
        const redactedPath = redactPathTokenSegments(parsed.pathname);
        const hasExplicitSlash = clean.slice(parsed.origin.length).startsWith('/');
        return hasExplicitSlash ? `${parsed.origin}${redactedPath}` : parsed.origin;
      } catch {
        return clean;
      }
    }
    return redactPathTokenSegments(clean);
  });
}

export function scrubbedText(text: string): string {
  const bounded = text.length > MAX_TEXT_LENGTH ? text.slice(0, MAX_TEXT_LENGTH) : text;

  return scrubUrlsAndPathTokensInText(bounded)
    .replace(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g, '[CPF]')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL]')
    .replace(/(\d{2}\.?\d{3}\.?\d{3}-?\d|\d{2}\.?\d{3}\.?\d{3})/g, '[RG]')
    .replace(/(?:\+55\s?)?\(?\d{2}\)?\s?\d{4,5}-?\d{4}/g, '[TELEFONE]')
    .replace(
      /(medico_responsavel|crm_medico|observacoes|observacao|diagnostico|laudo|resultado_exame|resultado|relato|historico|anamnese|queixa|tratamento|prescricao|atestado|crm):\s*[^,\n"]{1,200}/gi,
      '$1: [REDACTED]',
    );
}

function normalizedKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

function isSentryProtocolIdentifier(key: string, value: string): boolean {
  const normalized = normalizedKey(key);
  if (normalized === 'eventid' || normalized === 'traceid') {
    return /^[a-f0-9]{32}$/i.test(value);
  }
  return normalized === 'spanid' && /^[a-f0-9]{16}$/i.test(value);
}

function isSensitiveKey(key: string): boolean {
  const normalized = normalizedKey(key);
  return (
    normalized === 'id' ||
    normalized === 'uuid' ||
    normalized === 'querystring' ||
    normalized === 'referer' ||
    normalized === 'referrer' ||
    /(?:userid|tenantid|companyid|documentid|employeeid|personid|customerid|accountid|sessionid|requestid|resourceid|recordid|siteid|fileid|uploadid|participantid|patientid|workerid|professionalid|externalid)$/.test(
      normalized,
    ) ||
    SENSITIVE_KEY_PATTERN.test(normalized)
  );
}

function scrubUrl(value: string): string {
  if (value.startsWith('/')) {
    const cleanPath = value.split('?')[0]?.split('#')[0] || '';
    return cleanPath ? redactPathTokenSegments(cleanPath) : REDACTED;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return REDACTED;
    }
    return url.origin;
  } catch {
    return REDACTED;
  }
}

function scrubObjectValue(
  value: object,
  key: string,
  seen: WeakSet<object>,
  depth: number,
): unknown {
  if (depth >= MAX_DEPTH || seen.has(value)) {
    return REDACTED;
  }
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return REDACTED;
  }

  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => scrubValue(item, key, seen, depth + 1));
  }

  const sanitized: Record<string, unknown> = {};
  const parentIsRequest = normalizedKey(key) === 'request';
  for (const [childKey, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      continue;
    }
    if (
      isSensitiveKey(childKey) ||
      (parentIsRequest && SENSITIVE_REQUEST_KEYS.has(normalizedKey(childKey)))
    ) {
      continue;
    }
    Object.defineProperty(sanitized, childKey, {
      value: scrubValue(descriptor.value, childKey, seen, depth + 1),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return sanitized;
}

function scrubValue(value: unknown, key: string, seen: WeakSet<object>, depth: number): unknown {
  if (typeof value === 'string') {
    if (isSentryProtocolIdentifier(key, value)) {
      return value;
    }
    return normalizedKey(key).includes('url') ? scrubUrl(value) : scrubbedText(value);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return scrubObjectValue(value, key, seen, depth);
}

export function scrubSentryEvent<T extends object>(event: T): T | null {
  try {
    return scrubValue(event, '', new WeakSet<object>(), 0) as T;
  } catch {
    return null;
  }
}

export function scrubSentrySpan<T extends object>(span: T): T {
  const sanitized = scrubSentryEvent(span);
  if (sanitized) {
    return sanitized;
  }

  const readSafe = (key: string): unknown => {
    try {
      const descriptor = Object.getOwnPropertyDescriptor(span, key);
      return descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')
        ? descriptor.value
        : undefined;
    } catch {
      return undefined;
    }
  };
  const safeString = (key: string, fallback: string): string => {
    const value = readSafe(key);
    return typeof value === 'string' ? value : fallback;
  };
  const safeTimestamp = (key: string): number => {
    const value = readSafe(key);
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  };

  return {
    trace_id: safeString('trace_id', '00000000000000000000000000000000'),
    span_id: safeString('span_id', '0000000000000000'),
    start_timestamp: safeTimestamp('start_timestamp'),
    timestamp: safeTimestamp('timestamp'),
    op: 'unknown',
    description: REDACTED,
    data: {},
  } as T;
}
