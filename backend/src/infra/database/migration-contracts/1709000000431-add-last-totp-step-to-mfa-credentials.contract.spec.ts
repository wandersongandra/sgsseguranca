import { getMetadataArgsStorage } from 'typeorm';
import type { QueryRunner } from 'typeorm';
import { UserMfaCredential } from '../../../modules/auth/entities/user-mfa-credential.entity';
import {
  AddLastTotpStepToMfaCredentials1709000000431,
  MFA_CREDENTIALS_TABLE,
} from '../migrations/1709000000431-add-last-totp-step-to-mfa-credentials';

type QueryRunnerDouble = {
  query: jest.Mock;
  hasTable: jest.Mock;
  connection: { options: { type: string } };
};

function createQueryRunner(
  options: { driver?: string; tableMissing?: boolean } = {},
): QueryRunnerDouble {
  return {
    connection: { options: { type: options.driver ?? 'postgres' } },
    hasTable: jest.fn(() => Promise.resolve(!options.tableMissing)),
    query: jest.fn().mockResolvedValue(undefined),
  };
}

const asQueryRunner = (double: QueryRunnerDouble) =>
  double as unknown as QueryRunner;

const normalize = (sql: unknown): string => String(sql).replace(/\s+/g, ' ');

describe('0431 user_mfa_credentials last_totp_step migration contract', () => {
  it('adiciona last_totp_step anulável, idempotente e sem reescrever a tabela', async () => {
    const queryRunner = createQueryRunner();
    const migration = new AddLastTotpStepToMfaCredentials1709000000431();

    await migration.up(asQueryRunner(queryRunner));

    const statements = queryRunner.query.mock.calls.map(([sql]) =>
      normalize(sql),
    );
    expect(statements).toEqual([
      "SET LOCAL lock_timeout = '5s'",
      `ALTER TABLE "${MFA_CREDENTIALS_TABLE}" ADD COLUMN IF NOT EXISTS "last_totp_step" integer`,
    ]);
  });

  it('falha fechado, sem alterar nada, se a tabela não existir', async () => {
    const queryRunner = createQueryRunner({ tableMissing: true });
    const migration = new AddLastTotpStepToMfaCredentials1709000000431();

    await expect(migration.up(asQueryRunner(queryRunner))).rejects.toThrow(
      '0431 requires table user_mfa_credentials',
    );
    expect(queryRunner.query).not.toHaveBeenCalled();
  });

  it('é um no-op no SQLite', async () => {
    const queryRunner = createQueryRunner({ driver: 'better-sqlite3' });
    const migration = new AddLastTotpStepToMfaCredentials1709000000431();

    await migration.up(asQueryRunner(queryRunner));
    await migration.down(asQueryRunner(queryRunner));

    expect(queryRunner.query).not.toHaveBeenCalled();
    expect(queryRunner.hasTable).not.toHaveBeenCalled();
  });

  it('down remove só a coluna adicionada', async () => {
    const queryRunner = createQueryRunner();
    const migration = new AddLastTotpStepToMfaCredentials1709000000431();

    await migration.down(asQueryRunner(queryRunner));

    const drops = queryRunner.query.mock.calls
      .map(([sql]) => normalize(sql))
      .filter((sql) => sql.startsWith('ALTER TABLE'));
    expect(drops).toEqual([
      `ALTER TABLE "${MFA_CREDENTIALS_TABLE}" DROP COLUMN IF EXISTS "last_totp_step"`,
    ]);
  });
});

describe('0431 user_mfa_credentials last_totp_step entity contract', () => {
  it('UserMfaCredential mapeia last_totp_step como integer anulável', () => {
    const column = getMetadataArgsStorage().columns.find(
      (candidate) =>
        candidate.target === UserMfaCredential &&
        candidate.propertyName === 'last_totp_step',
    );

    expect(column?.options.type).toBe('integer');
    expect(column?.options.nullable).toBe(true);
  });
});
