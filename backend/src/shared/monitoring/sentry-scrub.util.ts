const REDACTED = '[REDACTED]';
const MAX_TEXT_LENGTH = 4000;
const MAX_DEPTH = 12;

const SENSITIVE_KEY_PATTERN =
  /password|passwd|secret|token|authorization|cookie|headers?|email|cpf|cnpj|phone|telefone|mobile|address|endereco|medical|health|diagnos|laudo|anamnese|queixa|tratamento|prescri|atestado|user|tenant|company|document|query|payload|vars|ipaddress/i;
const SENSITIVE_REQUEST_KEYS = new Set([
  'body',
  'cookies',
  'data',
  'env',
  'form',
  'headers',
  'querystring',
]);

function isSensitiveKey(key: string): boolean {
  const normalizedKey = key.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  return (
    normalizedKey === 'ip' ||
    normalizedKey === 'querystring' ||
    normalizedKey === 'referer' ||
    normalizedKey === 'referrer' ||
    SENSITIVE_KEY_PATTERN.test(normalizedKey)
  );
}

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
      return TOKEN_PATH_SEGMENT_RE.test(core)
        ? `${REDACTED}${suffix}`
        : segment;
    })
    .join('/');
}

function scrubUrlsAndPathTokensInText(text: string): string {
  return text.replace(
    /(?:https?:\/\/[^\s"'<>#]+|(?<=^|[\s"'(\[<:,=])\/[^\s"'<>#]*)/gi,
    (raw) => {
      const clean = raw.split('?')[0]?.split('#')[0] || raw;
      if (/^https?:\/\//i.test(clean)) {
        try {
          const parsed = new URL(clean);
          const redactedPath = redactPathTokenSegments(parsed.pathname);
          const hasExplicitSlash = clean
            .slice(parsed.origin.length)
            .startsWith('/');
          return hasExplicitSlash
            ? `${parsed.origin}${redactedPath}`
            : parsed.origin;
        } catch {
          return clean;
        }
      }
      return redactPathTokenSegments(clean);
    },
  );
}

function scrubText(text: string): string {
  const bounded =
    text.length > MAX_TEXT_LENGTH ? text.slice(0, MAX_TEXT_LENGTH) : text;

  return scrubUrlsAndPathTokensInText(bounded)
    .replace(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g, '[CPF]')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL]')
    .replace(/(?:\+55\s?)?\(?\d{2}\)?\s?\d{4,5}-?\d{4}/g, '[TELEFONE]')
    .replace(
      /(medico_responsavel|crm_medico|observacoes|observacao|diagnostico|laudo|resultado_exame|resultado|relato|historico|anamnese|queixa|tratamento|prescricao|atestado|crm):\s*[^,\n"]{1,200}/gi,
      '$1: [REDACTED]',
    );
}

function isSentryProtocolIdentifier(value: string, key: string): boolean {
  const normalizedKey = key.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const expectedLength =
    normalizedKey === 'eventid' || normalizedKey === 'traceid'
      ? 32
      : normalizedKey === 'spanid'
        ? 16
        : null;

  return (
    expectedLength !== null &&
    value.length === expectedLength &&
    /^[a-f\d]+$/i.test(value)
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
    return `${url.protocol}//${url.host}`;
  } catch {
    return REDACTED;
  }
}

function scrubValue(
  value: unknown,
  key: string,
  seen: WeakSet<object>,
  depth: number,
): unknown {
  if (typeof value === 'string') {
    if (
      key
        .replace(/[^a-zA-Z0-9]/g, '')
        .toLowerCase()
        .includes('url')
    ) {
      return scrubUrl(value);
    }
    return isSentryProtocolIdentifier(value, key) ? value : scrubText(value);
  }

  if (typeof value !== 'object' || value === null) {
    return value;
  }

  if (depth >= MAX_DEPTH || seen.has(value)) {
    return REDACTED;
  }

  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return REDACTED;
  }

  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => scrubValue(item, '', seen, depth + 1));
  }

  const sanitized: Record<string, unknown> = {};
  for (const [childKey, childValue] of Object.entries(value)) {
    const normalizedChildKey = childKey
      .replace(/[^a-zA-Z0-9]/g, '')
      .toLowerCase();
    if (
      isSensitiveKey(childKey) ||
      (key.toLowerCase() === 'request' &&
        SENSITIVE_REQUEST_KEYS.has(normalizedChildKey))
    ) {
      continue;
    }
    sanitized[childKey] = scrubValue(childValue, childKey, seen, depth + 1);
  }
  return sanitized;
}

export function scrubSentryEvent(
  event: Record<string, unknown>,
): Record<string, unknown> {
  return scrubValue(event, '', new WeakSet<object>(), 0) as Record<
    string,
    unknown
  >;
}
