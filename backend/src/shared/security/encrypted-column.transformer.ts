import { ValueTransformer } from 'typeorm';
import {
  decryptSensitiveValue,
  encryptSensitiveValue,
} from './field-encryption.util';

const ENCRYPTION_PREFIX = 'enc:v1:';

function columnEncryptionWriteEnabled(): boolean {
  return (
    process.env.FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED?.trim().toLowerCase() ===
    'true'
  );
}

export const encryptedTextTransformer: ValueTransformer = {
  to(value: string | null | undefined): string | null | undefined {
    if (
      value === null ||
      value === undefined ||
      value.startsWith(ENCRYPTION_PREFIX)
    ) {
      return value;
    }
    if (!columnEncryptionWriteEnabled()) return value;
    const encrypted = encryptSensitiveValue(value);
    return encrypted?.startsWith(ENCRYPTION_PREFIX) ? encrypted : value;
  },
  from(value: string | null | undefined): string | null | undefined {
    if (
      value === null ||
      value === undefined ||
      !value.startsWith(ENCRYPTION_PREFIX)
    ) {
      return value;
    }
    const decrypted = decryptSensitiveValue(value);
    if (decrypted === null) {
      throw new Error('Unable to decrypt encrypted database field');
    }
    return decrypted;
  },
};

export const encryptedJsonTransformer: ValueTransformer = {
  to(value: unknown): unknown {
    if (value === null || value === undefined) return value;
    if (!columnEncryptionWriteEnabled()) return value;
    if (typeof value === 'string' && value.startsWith(ENCRYPTION_PREFIX)) {
      return value;
    }
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return value;
    const encrypted = encryptSensitiveValue(serialized);
    return encrypted?.startsWith(ENCRYPTION_PREFIX) ? encrypted : value;
  },
  from(value: unknown): unknown {
    if (typeof value !== 'string' || !value.startsWith(ENCRYPTION_PREFIX)) {
      return value;
    }
    const decrypted = decryptSensitiveValue(value);
    if (decrypted === null) {
      throw new Error('Unable to decrypt encrypted database field');
    }
    try {
      return JSON.parse(decrypted) as unknown;
    } catch {
      throw new Error('Encrypted database field is not valid JSON');
    }
  },
};
