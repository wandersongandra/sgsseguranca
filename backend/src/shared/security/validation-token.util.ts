import { BadRequestException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import * as jwt from 'jsonwebtoken';

export type ValidationTokenPayload = {
  jti: string;
  code: string;
  companyId: string;
  portal: string;
};

export const SHORT_VALIDATION_TOKEN_LENGTH = 43;
export const SHORT_VALIDATION_TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isShortValidationTokenShape(value: string): boolean {
  return SHORT_VALIDATION_TOKEN_REGEX.test(value);
}

export function createShortValidationToken(companyId: string): string {
  const normalized = String(companyId || '').trim();
  if (!UUID_REGEX.test(normalized)) {
    throw new BadRequestException(
      'Empresa inválida para emitir token público.',
    );
  }
  const companyBytes = Buffer.from(normalized.replace(/-/g, ''), 'hex');
  return Buffer.concat([companyBytes, randomBytes(16)]).toString('base64url');
}

export function extractCompanyIdFromShortValidationToken(
  token: string,
): string {
  const bytes = Buffer.from(token, 'base64url');
  if (bytes.length !== 32) {
    throw new BadRequestException('Token de validação inválido.');
  }
  const hex = bytes.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function hashPublicValidationToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

const getSecret = (): string => {
  const secret = process.env.VALIDATION_TOKEN_SECRET?.trim();
  if (!secret) {
    throw new Error('VALIDATION_TOKEN_SECRET não configurado');
  }
  return secret;
};

export const signValidationToken = (
  payload: ValidationTokenPayload,
  options?: { expiresIn?: string | number },
): string => {
  const expiresIn = (options?.expiresIn ??
    '7d') as jwt.SignOptions['expiresIn'];

  return jwt.sign(payload, getSecret(), {
    algorithm: 'HS256',
    expiresIn,
  });
};

export const verifyValidationToken = (
  token: string,
  options?: { ignoreExpiration?: boolean },
): ValidationTokenPayload => {
  const decoded = jwt.verify(token, getSecret(), {
    algorithms: ['HS256'],
    ignoreExpiration: options?.ignoreExpiration ?? false,
  }) as jwt.JwtPayload;

  const jti = String(decoded.jti || '').trim();
  const code = String(decoded.code || '').trim();
  const companyId = String(decoded.companyId || '').trim();
  const portal = String(decoded.portal || '').trim();

  if (!jti || !code || !companyId || !portal) {
    throw new Error('payload inválido no validation token');
  }

  return { jti, code, companyId, portal };
};
