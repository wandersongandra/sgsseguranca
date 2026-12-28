import { InternalServerErrorException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

const ORIGIN_ENV_KEYS = [
  'FRONTEND_URL',
  'NEXT_PUBLIC_APP_URL',
  'APP_URL',
] as const;

function readEnvValue(
  key: string,
  configService?: Pick<ConfigService, 'get'>,
): string {
  const fromConfig = configService?.get<string>(key);
  if (typeof fromConfig === 'string' && fromConfig.trim()) {
    return fromConfig.trim();
  }
  return String(process.env[key] ?? '').trim();
}

function isDevOrTestEnv(configService?: Pick<ConfigService, 'get'>): boolean {
  const nodeEnv = readEnvValue('NODE_ENV', configService).toLowerCase();
  return nodeEnv === 'development' || nodeEnv === 'test';
}

export function resolvePublicAppOrigin(
  configService?: Pick<ConfigService, 'get'>,
): string {
  const isDevOrTest = isDevOrTestEnv(configService);
  let lastErrorMessage =
    'Origem pública da aplicação (FRONTEND_URL) não configurada.';

  for (const key of ORIGIN_ENV_KEYS) {
    const raw = readEnvValue(key, configService);
    if (!raw) {
      continue;
    }

    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      lastErrorMessage = `Origem pública inválida em ${key}: informe uma URL http(s) absoluta.`;
      continue;
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      lastErrorMessage = `Origem pública inválida em ${key}: protocolo ${parsed.protocol} não permitido.`;
      continue;
    }

    if (!isDevOrTest && parsed.protocol !== 'https:') {
      throw new InternalServerErrorException(
        `Origem pública em ${key} deve usar HTTPS fora de desenvolvimento/teste.`,
      );
    }

    return parsed.origin;
  }

  throw new InternalServerErrorException(lastErrorMessage);
}

export function tryResolvePublicAppOrigin(
  configService?: Pick<ConfigService, 'get'>,
): string | null {
  try {
    return resolvePublicAppOrigin(configService);
  } catch {
    return null;
  }
}

export function buildPublicValidationUrl(
  code: string,
  token?: string | null,
  configService?: Pick<ConfigService, 'get'>,
): string {
  const origin = resolvePublicAppOrigin(configService);
  const url = new URL(`/validar/${encodeURIComponent(code)}`, origin);
  if (token?.trim()) {
    url.searchParams.set('token', token.trim());
  }
  return url.toString();
}
