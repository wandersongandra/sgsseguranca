import {
  encryptedJsonTransformer,
  encryptedTextTransformer,
} from './encrypted-column.transformer';

describe('encrypted-column.transformer', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      FIELD_ENCRYPTION_ENABLED: 'true',
      FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED: 'true',
      FIELD_ENCRYPTION_KEY:
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      NODE_ENV: 'test',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('round-trips encrypted narrative text and reads legacy plaintext', () => {
    const encrypted: unknown =
      encryptedTextTransformer.to('narrativa sensível');

    expect(encrypted).toMatch(/^enc:v1:/);
    expect(typeof encrypted).toBe('string');
    if (typeof encrypted !== 'string')
      throw new Error('Expected encrypted text');
    const decrypted: unknown = encryptedTextTransformer.from(encrypted);
    expect(decrypted).toBe('narrativa sensível');
    expect(encryptedTextTransformer.from('texto legado')).toBe('texto legado');
  });

  it('round-trips objects through a JSON string column representation', () => {
    const encrypted: unknown = encryptedJsonTransformer.to({
      relato: 'dado médico',
    });

    expect(encrypted).toMatch(/^enc:v1:/);
    const decrypted: unknown = encryptedJsonTransformer.from(encrypted);
    expect(decrypted).toEqual({ relato: 'dado médico' });
    expect(encryptedJsonTransformer.from({ legado: true })).toEqual({
      legado: true,
    });
  });

  it('fails closed when an encrypted value cannot be decrypted', () => {
    process.env.FIELD_ENCRYPTION_KEY = 'f'.repeat(64);
    const decryptInvalidValue = (): unknown =>
      encryptedTextTransformer.from('enc:v1:bad:bad:bad');
    expect(decryptInvalidValue).toThrow(
      'Unable to decrypt encrypted database field',
    );
  });
});
