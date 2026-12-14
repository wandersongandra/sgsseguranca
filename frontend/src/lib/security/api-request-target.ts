import { safeExternalArtifactUrl } from './safe-external-url';

/**
 * Para onde uma requisição do cliente `api` vai, e o que pode ir junto.
 *
 * - `first-party`: o próprio SGS (API, proxy ou aplicação) — vai autenticada.
 * - `storage`: armazenamento de arquivos permitido (URL assinada) ou `blob:` —
 *   vai sem nada da sessão.
 * - `blocked`: qualquer outro destino.
 *
 * É uma proteção do cliente; a autorização continua sendo do servidor.
 */
export type ApiRequestTarget = 'first-party' | 'storage' | 'blocked';

function originOf(value: string | undefined, pageOrigin: string): string | null {
  const raw = value?.trim();
  if (!raw) return null;

  try {
    return new URL(raw, pageOrigin).origin;
  } catch {
    return null;
  }
}

/**
 * @param fullUrl URL final da requisição, como o axios a montaria.
 * @param apiBaseUrl base configurada da API (absoluta ou relativa à página).
 */
export function classifyApiRequestTarget(fullUrl: string, apiBaseUrl: string): ApiRequestTarget {
  const pageOrigin =
    typeof window !== 'undefined'
      ? window.location.origin
      : originOf(process.env.NEXT_PUBLIC_APP_URL, '') || originOf(apiBaseUrl, '');

  let target: URL;
  try {
    target = new URL(fullUrl, pageOrigin || apiBaseUrl || undefined);
  } catch {
    return 'blocked';
  }

  if (target.protocol === 'blob:') {
    return safeExternalArtifactUrl(target.href) ? 'storage' : 'blocked';
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') {
    return 'blocked';
  }
  if (target.username || target.password) return 'blocked';

  const firstPartyOrigins = [
    pageOrigin,
    originOf(apiBaseUrl, pageOrigin || ''),
    originOf(process.env.NEXT_PUBLIC_API_URL, pageOrigin || ''),
    originOf(process.env.NEXT_PUBLIC_APP_URL, pageOrigin || ''),
  ].filter((origin): origin is string => Boolean(origin));
  if (firstPartyOrigins.includes(target.origin)) return 'first-party';

  return safeExternalArtifactUrl(target.href) ? 'storage' : 'blocked';
}
