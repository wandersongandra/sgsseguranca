const CANONICAL_PROD_API_ORIGIN = 'https://api.sgsseguranca.com.br';
const PROXY_PATH = '/proxy';

function isDirectUploadOriginAllowed(base: URL): boolean {
  if (base.protocol === 'http:' && process.env.NODE_ENV !== 'production') {
    return ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  }
  if (base.protocol !== 'https:') {
    return false;
  }

  const configuredOrigins = (
    process.env.NEXT_PUBLIC_DIRECT_UPLOAD_API_ORIGINS || ''
  )
    .split(',')
    .map((origin) => origin.trim())
    .flatMap((origin) => {
      try {
        const parsed = new URL(origin);
        return parsed.protocol === 'https:' && parsed.origin === origin
          ? [parsed.origin]
          : [];
      } catch {
        return [];
      }
    });
  const allowedOrigins = new Set([
    CANONICAL_PROD_API_ORIGIN,
    ...configuredOrigins,
  ]);

  return allowedOrigins.has(base.origin);
}

function readAppOrigin(): string | null {
  const rawAppUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim();

  if (!rawAppUrl) {
    return null;
  }

  try {
    const parsedAppUrl = new URL(rawAppUrl);
    const normalized = parsedAppUrl.toString();
    return normalized.endsWith('/') ? normalized.slice(0, -1) : normalized;
  } catch {
    return null;
  }
}

export function normalizePublicApiBaseUrl(
  rawApiUrl?: string | null,
): string | null {
  const value = rawApiUrl?.trim();
  if (!value) {
    return null;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(value);
  } catch {
    return value.endsWith('/') ? value.slice(0, -1) : value;
  }

  if (parsedUrl.origin === CANONICAL_PROD_API_ORIGIN) {
    const appOrigin = readAppOrigin();
    if (appOrigin) {
      return new URL(PROXY_PATH, appOrigin).toString().replace(/\/$/, '');
    }

    return CANONICAL_PROD_API_ORIGIN;
  }

  const normalized = parsedUrl.toString();
  return normalized.endsWith('/') ? normalized.slice(0, -1) : normalized;
}

export function buildDirectApiUrl(
  path: string,
  rawApiUrl?: string | null,
): string | null {
  const value = rawApiUrl?.trim();
  const requestPath = path.trim();
  if (
    !value ||
    !requestPath.startsWith('/') ||
    requestPath.startsWith('//') ||
    requestPath.includes('\\') ||
    /[?#\u0000-\u001f]/.test(requestPath) ||
    requestPath.split('/').some((segment) => segment === '.' || segment === '..')
  ) {
    return null;
  }

  try {
    const decodedPath = decodeURIComponent(requestPath);
    if (
      decodedPath.includes('\\') ||
      decodedPath
        .split('/')
        .some((segment) => segment === '.' || segment === '..')
    ) {
      return null;
    }

    const base = new URL(value);
    if (
      (base.protocol !== 'https:' && base.protocol !== 'http:') ||
      base.username ||
      base.password ||
      base.search ||
      base.hash ||
      !isDirectUploadOriginAllowed(base)
    ) {
      return null;
    }

    const basePath = base.pathname.replace(/\/+$/, '');
    return new URL(`${basePath}${requestPath}`, base.origin).toString();
  } catch {
    return null;
  }
}
