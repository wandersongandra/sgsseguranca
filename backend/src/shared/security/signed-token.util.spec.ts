import { BadRequestException } from '@nestjs/common';
import {
  assertValidPublicValidationToken,
  assertValidSignedToken,
  isLikelyPublicValidationToken,
  isLikelySignedToken,
  normalizeSignedToken,
} from './signed-token.util';
import {
  createShortValidationToken,
  extractCompanyIdFromShortValidationToken,
  hashPublicValidationToken,
} from './validation-token.util';

describe('signed-token.util', () => {
  const COMPANY_ID = '11111111-1111-4111-8111-111111111111';

  it('normaliza token com trim', () => {
    expect(normalizeSignedToken('  aaa.bbb.ccc  ')).toBe('aaa.bbb.ccc');
  });

  it('reconhece token assinado com formato esperado', () => {
    expect(isLikelySignedToken('aaa.bbb.ccc')).toBe(true);
  });

  it('rejeita token bruto sem separadores de assinatura', () => {
    expect(isLikelySignedToken('token-bruto')).toBe(false);
  });

  it('lança BadRequestException para token inválido', () => {
    expect(() => assertValidSignedToken('token-bruto')).toThrow(
      BadRequestException,
    );
  });

  it('emite token curto de 43 caracteres sem pontos, recupera companyId e gera hash SHA-256 hex', () => {
    const token = createShortValidationToken(COMPANY_ID);
    expect(token).toHaveLength(43);
    expect(token).not.toContain('.');
    expect(extractCompanyIdFromShortValidationToken(token)).toBe(COMPANY_ID);
    expect(hashPublicValidationToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('assertValidPublicValidationToken aceita token curto de 43 chars e JWT, mas recusa malformado; assertValidSignedToken continua exigindo JWT', () => {
    const shortToken = createShortValidationToken(COMPANY_ID);
    expect(isLikelyPublicValidationToken(shortToken)).toBe(true);
    expect(isLikelyPublicValidationToken('aaa.bbb.ccc')).toBe(true);
    expect(assertValidPublicValidationToken(`  ${shortToken}  `)).toBe(
      shortToken,
    );
    expect(assertValidPublicValidationToken('aaa.bbb.ccc')).toBe('aaa.bbb.ccc');

    // Convites de assinatura de DDS continuam aceitando apenas JWT
    expect(() => assertValidSignedToken(shortToken)).toThrow(
      BadRequestException,
    );

    for (const malformed of [
      '',
      'token-bruto',
      shortToken.slice(0, 42),
      `${shortToken}A`,
      `${shortToken.slice(0, 42)}.`,
    ]) {
      expect(() => assertValidPublicValidationToken(malformed)).toThrow(
        BadRequestException,
      );
    }
  });
});
