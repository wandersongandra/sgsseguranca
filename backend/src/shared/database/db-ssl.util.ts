type DbSslOptions = false | { rejectUnauthorized: boolean; ca?: string };

type ResolveDbSslInput = {
  isProduction: boolean;
  sslEnabled: boolean;
  sslCA?: string | null;
  allowInsecure: boolean;
};

export function parseBooleanFlag(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    return /^true$/i.test(value.trim());
  }
  return false;
}

export function resolveDatabaseHostname(input: {
  url?: string | null;
  host?: string | null;
}): string {
  if (typeof input.url === 'string' && input.url.trim().length > 0) {
    try {
      return new URL(input.url).hostname;
    } catch {
      // noop
    }
  }

  return typeof input.host === 'string' ? input.host.trim() : '';
}

export function isNeonPoolerHost(hostname: string | null | undefined): boolean {
  if (typeof hostname !== 'string') {
    return false;
  }

  const normalized = hostname.toLowerCase();
  return normalized.endsWith('.neon.tech') && normalized.includes('-pooler.');
}

/**
 * Nome da primeira configuração de conexão que aponta para o pooler da Neon.
 *
 * Vale para toda conexão que depende de estado de sessão: o contexto RLS do
 * runtime e da réplica, e as flags da conexão administrativa. Com pooler em
 * modo transação, esse estado pode ser entregue a outro cliente. A conexão de
 * migrations fica de fora.
 */
export function findNeonPoolerSetting(
  settings: Array<{
    name: string;
    url?: string | null;
    host?: string | null;
  }>,
): string | undefined {
  return settings.find(({ url, host }) =>
    isNeonPoolerHost(resolveDatabaseHostname({ url, host })),
  )?.name;
}

export function isTlsCertificateError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message.toLowerCase()
      : typeof error === 'string'
        ? error.toLowerCase()
        : '';

  return (
    message.includes('self-signed certificate') ||
    message.includes('certificate has expired') ||
    message.includes('certificate chain') ||
    message.includes('unable to verify')
  );
}

export function doesDatabaseUrlRequireSsl(url?: string | null): boolean {
  if (typeof url !== 'string' || url.trim().length === 0) {
    return false;
  }

  try {
    const parsed = new URL(url);
    const sslMode = parsed.searchParams.get('sslmode')?.trim().toLowerCase();
    return (
      parsed.protocol === 'postgresqls:' ||
      ['prefer', 'require', 'verify-ca', 'verify-full'].includes(sslMode ?? '')
    );
  } catch {
    return false;
  }
}

export function stripDatabaseUrlSslMode(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete('sslmode');
    return parsed.toString();
  } catch {
    return url;
  }
}

export function resolveDbSslOptions(input: ResolveDbSslInput): DbSslOptions {
  const sslCA = input.sslCA?.trim();

  if (input.allowInsecure) {
    throw new Error(
      'DATABASE_SSL_ALLOW_INSECURE não é suportado. Configure DATABASE_SSL_CA ou use um certificado confiável.',
    );
  }

  if (!input.isProduction) {
    if (!input.sslEnabled) {
      return false;
    }
    if (sslCA) {
      return { rejectUnauthorized: true, ca: sslCA };
    }
    return { rejectUnauthorized: true };
  }

  if (!input.sslEnabled) {
    throw new Error('DATABASE_SSL=true é obrigatório em produção.');
  }

  if (sslCA) {
    return { rejectUnauthorized: true, ca: sslCA };
  }

  return { rejectUnauthorized: true };
}
