import type { QueryRunner } from 'typeorm';
import { AddMedicalExamResultSearchHash1709000000406 } from '../migrations/1709000000406-add-medical-exam-result-search-hash';

describe('AddMedicalExamResultSearchHash1709000000406', () => {
  const originalEncryptionKey = process.env.FIELD_ENCRYPTION_KEY;

  afterEach(() => {
    if (originalEncryptionKey === undefined) {
      delete process.env.FIELD_ENCRYPTION_KEY;
    } else {
      process.env.FIELD_ENCRYPTION_KEY = originalEncryptionKey;
    }
  });

  it('falha antes de alterar o schema quando a chave de decifragem está inválida', async () => {
    process.env.FIELD_ENCRYPTION_KEY = 'invalid-key';
    const query = jest.fn();
    const migration = new AddMedicalExamResultSearchHash1709000000406();

    await expect(
      migration.up({ query } as unknown as QueryRunner),
    ).rejects.toThrow('0406 requires a valid FIELD_ENCRYPTION_KEY');

    expect(query).not.toHaveBeenCalled();
  });
});
