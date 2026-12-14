import {
  buildOtpauthUri,
  findTotpStep,
  generateRecoveryCode,
  generateTotpCode,
  verifyTotpCode,
} from './totp.util';

describe('totp.util', () => {
  it('gera e valida um TOTP determinístico', () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const time = new Date('2026-04-13T12:00:00.000Z');
    const code = generateTotpCode({ secret, time });

    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode({ secret, code, time })).toBe(true);
  });

  it('rejeita código fora da janela', () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const generatedAt = new Date('2026-04-13T12:00:00.000Z');
    const validationAt = new Date('2026-04-13T12:03:00.000Z');
    const code = generateTotpCode({ secret, time: generatedAt });

    expect(verifyTotpCode({ secret, code, time: validationAt })).toBe(false);
  });

  it('informa o passo de tempo do código aceito, inclusive dentro da janela', () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const time = new Date('2026-04-13T12:00:00.000Z');
    const step = Math.floor(time.getTime() / 1000 / 30);
    const previous = generateTotpCode({
      secret,
      time: new Date(time.getTime() - 30_000),
    });

    expect(
      findTotpStep({ secret, code: generateTotpCode({ secret, time }), time }),
    ).toBe(step);
    expect(findTotpStep({ secret, code: previous, time })).toBe(step - 1);
    expect(findTotpStep({ secret, code: 'abc123', time })).toBeNull();
  });

  it('recusa código numérico de tamanho diferente sem lançar exceção', () => {
    const secret = 'JBSWY3DPEHPK3PXP';

    expect(() => verifyTotpCode({ secret, code: '12345678' })).not.toThrow();
    expect(verifyTotpCode({ secret, code: '12345678' })).toBe(false);
    expect(findTotpStep({ secret, code: '1234567' })).toBeNull();
  });

  it('gera recovery code e otpauth URI seguros', () => {
    const recoveryCode = generateRecoveryCode();
    const otpAuthUrl = buildOtpauthUri({
      issuer: 'SGS Segurança',
      label: '12345678900',
      secret: 'JBSWY3DPEHPK3PXP',
    });

    expect(recoveryCode).toMatch(/^[A-F0-9]{4}(-[A-F0-9]{4}){3}$/);
    expect(otpAuthUrl).toContain('otpauth://totp/');
    expect(otpAuthUrl).toContain('issuer=SGS%20Seguran%C3%A7a');
  });
});
