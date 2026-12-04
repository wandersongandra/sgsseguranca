/**
 * Regras do proxy same-origin (`app/proxy/[...path]`).
 *
 * Princípios:
 * - o destino é sempre a origem do backend configurada no ambiente; o caminho
 *   recebido só preenche o `pathname`, um segmento por vez e recodificado;
 * - só passam as rotas e os cabeçalhos que o cliente usa;
 * - redirecionamento do backend não é seguido e HTML não é repassado.
 */

/**
 * Primeiro segmento das rotas da API usadas pelo frontend. O teste
 * `api-prefixes.test.ts` falha quando o código passa a chamar um prefixo que
 * não está aqui.
 */
export const ALLOWED_API_PREFIXES: ReadonlySet<string> = new Set([
  'activities',
  'ai',
  'aprs',
  'arrs',
  'audits',
  'auth',
  'calendar',
  'cats',
  'checklists',
  'companies',
  'corrective-actions',
  'dashboard',
  'dds',
  'dids',
  'document-registry',
  'documents',
  'dossiers',
  'epi-assignments',
  'epis',
  'expenses',
  'health',
  'machines',
  'mail',
  'medical-exams',
  'nonconformities',
  'notifications',
  'photographic-reports',
  'privacy-requests',
  'profiles',
  'pts',
  'public',
  'rdos',
  'reports',
  'risks',
  'service-orders',
  'signatures',
  'sites',
  // URLs de download concedidas pelo backend (`/storage/download/:token`).
  'storage',
  'tenant-lifecycle',
  'tools',
  'trainings',
  'users',
]);

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'accept-language',
  'authorization',
  'baggage',
  'cache-control',
  'content-type',
  'cookie',
  'idempotency-key',
  'if-modified-since',
  'if-none-match',
  // O backend confere a origem no refresh de sessão.
  'origin',
  'pragma',
  'range',
  'referer',
  'sentry-trace',
  'user-agent',
  'x-client-fingerprint',
  'x-company-id',
  'x-csrf-token',
  'x-idempotency-key',
  'x-refresh-csrf',
  'x-request-id',
  'x-step-up-token',
] as const;

const FORWARDED_RESPONSE_HEADERS = [
  'accept-ranges',
  'cache-control',
  'content-disposition',
  'content-language',
  'content-range',
  'content-type',
  'etag',
  'expires',
  'last-modified',
  'pragma',
  'ratelimit-limit',
  'ratelimit-remaining',
  'ratelimit-reset',
  'retry-after',
  'vary',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-reset',
  'x-request-id',
] as const;

const BLOCKED_RESPONSE_TYPES = new Set(['text/html', 'application/xhtml+xml']);
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

/** Barra, contrabarra e caracteres Unicode que se parecem com elas. */
const SEPARATOR_LIKE = /[/\\\u2044\u2215\u2216\u29F5\u29F8\u29F9\uFE68\uFF0F\uFF3C]/;
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F-\u009F]/;
const PERCENT_SEQUENCE = /(?:%[0-9a-fA-F]{2})+/g;
const MAX_DECODE_ROUNDS = 5;

const DEV_FALLBACK_ORIGIN = 'http://localhost:3011';

export type SegmentRejection = 'empty' | 'dot' | 'separator' | 'control' | 'encoding';

export type TargetRejection =
  { status: 400; reason: SegmentRejection | 'origin' } | { status: 404; reason: 'prefix' };

export type TargetResult = { ok: true; url: URL } | ({ ok: false } & TargetRejection);

/**
 * Valida um segmento já decodificado uma vez pelo Next. Continua decodificando
 * até estabilizar, para que codificação repetida não esconda um separador.
 */
export function inspectPathSegment(segment: string): SegmentRejection | null {
  let current = segment;

  for (let round = 0; round < MAX_DECODE_ROUNDS; round += 1) {
    if (current.length === 0) return 'empty';
    const normalized = current.normalize('NFKC');
    if (normalized === '.' || normalized === '..') return 'dot';
    if (SEPARATOR_LIKE.test(current) || SEPARATOR_LIKE.test(normalized)) {
      return 'separator';
    }
    if (CONTROL_CHARACTER.test(current)) return 'control';

    let malformed = false;
    const decoded = current.replace(PERCENT_SEQUENCE, (sequence) => {
      try {
        return decodeURIComponent(sequence);
      } catch {
        malformed = true;
        return sequence;
      }
    });
    if (malformed) return 'encoding';
    if (decoded === current) return null;
    current = decoded;
  }

  return 'encoding';
}

export function buildBackendTarget(
  backendOrigin: string,
  segments: readonly string[],
  search: string,
): TargetResult {
  if (segments.length === 0) {
    return { ok: false, status: 404, reason: 'prefix' };
  }

  for (const segment of segments) {
    const rejection = inspectPathSegment(segment);
    if (rejection) {
      return { ok: false, status: 400, reason: rejection };
    }
  }

  const [prefix = ''] = segments;
  if (!ALLOWED_API_PREFIXES.has(prefix)) {
    return { ok: false, status: 404, reason: 'prefix' };
  }

  let url: URL;
  let pathname: string;
  try {
    url = new URL(backendOrigin);
    pathname = `/${segments.map((s) => encodeURIComponent(s)).join('/')}`;
  } catch {
    // `encodeURIComponent` recusa surrogates soltos.
    return { ok: false, status: 400, reason: 'encoding' };
  }
  url.pathname = pathname;
  url.search = search;
  url.hash = '';

  if (url.origin !== new URL(backendOrigin).origin) {
    return { ok: false, status: 400, reason: 'origin' };
  }

  return { ok: true, url };
}

/** Origem do backend, ou `null` quando não há configuração utilizável. */
export function resolveBackendOrigin(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const isProduction = env.NODE_ENV === 'production';
  const configured =
    env.BACKEND_PROXY_URL?.trim() ||
    (isProduction ? '' : env.API_URL?.trim() || env.NEXT_PUBLIC_API_URL?.trim());

  if (!configured) {
    return isProduction ? null : DEV_FALLBACK_ORIGIN;
  }

  try {
    const parsed = new URL(configured);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function pickRequestHeaders(
  source: Headers,
  env: Record<string, string | undefined> = process.env,
): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = source.get(name);
    if (value !== null) headers.set(name, value);
  }

  // Na Vercel a plataforma escreve o IP do cliente; o backend só o aceita com
  // a autenticação interna do proxy configurada no ambiente server-side.
  if (env.VERCEL === '1') {
    const forwardedFor = source.get('x-forwarded-for');
    if (forwardedFor !== null) headers.set('x-forwarded-for', forwardedFor);

    const proxyAuthSecret = env.TRUSTED_PROXY_AUTH_SECRET;
    if (proxyAuthSecret) headers.set('x-sgs-proxy-auth', proxyAuthSecret);
  }

  return headers;
}

function securityLog(reason: string, method: string): void {
  // Sem o caminho: ele pode carregar tokens de rotas públicas.
  console.warn(JSON.stringify({ event: 'proxy_request_blocked', reason, method }));
}

function errorResponse(status: number, message: string): Response {
  return new Response(JSON.stringify({ statusCode: status, message }), {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
    },
  });
}

function mediaType(contentType: string | null): string {
  const [type = ''] = (contentType || '').split(';');
  return type.trim().toLowerCase();
}

export async function toProxyResponse(upstream: Response, method: string): Promise<Response> {
  const { status } = upstream;

  if (status >= 300 && status < 400 && status !== 304) {
    securityLog('upstream_redirect', method);
    return errorResponse(502, 'Resposta inesperada do servidor.');
  }

  const type = mediaType(upstream.headers.get('content-type'));
  if (BLOCKED_RESPONSE_TYPES.has(type)) {
    securityLog('upstream_html', method);
    return errorResponse(status >= 400 ? status : 502, 'Resposta inesperada do servidor.');
  }

  const headers = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  for (const cookie of upstream.headers.getSetCookie()) {
    headers.append('set-cookie', cookie);
  }
  headers.set('x-content-type-options', 'nosniff');
  headers.set(
    'content-security-policy',
    // O leitor de PDF do navegador não abre documentos em sandbox.
    type === 'application/pdf'
      ? "frame-ancestors 'none'"
      : "default-src 'none'; frame-ancestors 'none'; sandbox",
  );

  const body =
    method === 'HEAD' || NULL_BODY_STATUSES.has(status) ? null : await upstream.arrayBuffer();

  return new Response(body, { status, headers });
}

export async function handleProxyRequest(
  request: Request,
  segments: readonly string[],
): Promise<Response> {
  const method = request.method.toUpperCase();
  const backendOrigin = resolveBackendOrigin();

  if (!backendOrigin) {
    console.error(
      JSON.stringify({
        event: 'proxy_not_configured',
        message: 'BACKEND_PROXY_URL ausente ou inválida.',
      }),
    );
    return errorResponse(503, 'Proxy do backend não configurado.');
  }

  const target = buildBackendTarget(backendOrigin, segments, new URL(request.url).search);
  if (!target.ok) {
    securityLog(target.reason, method);
    return errorResponse(
      target.status,
      target.status === 404 ? 'Rota não encontrada.' : 'Requisição inválida.',
    );
  }

  const hasBody = method !== 'GET' && method !== 'HEAD';
  const body = hasBody ? await request.arrayBuffer() : undefined;

  let upstream: Response;
  try {
    upstream = await fetch(target.url, {
      method,
      headers: pickRequestHeaders(request.headers),
      body,
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'proxy_upstream_unreachable',
        errorType: error instanceof Error ? error.name : typeof error,
      }),
    );
    return errorResponse(502, 'Servidor indisponível.');
  }

  return toProxyResponse(upstream, method);
}
