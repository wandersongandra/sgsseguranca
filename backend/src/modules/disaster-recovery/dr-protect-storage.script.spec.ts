jest.mock('../../../scripts/disaster-recovery/common', () => {
  const actual = jest.requireActual<
    typeof import('../../../scripts/disaster-recovery/common')
  >('../../../scripts/disaster-recovery/common');

  return {
    ...actual,
    appendAuditLog: jest.fn().mockResolvedValue(undefined),
    createStandaloneReplicaStorageService: jest.fn(),
    withNestAppContext: jest.fn(),
  };
});

import {
  classifySafeStorageFailure,
  main,
  runCli,
} from '../../../scripts/dr-protect-storage';
import * as common from '../../../scripts/disaster-recovery/common';

type UploadInput = {
  key: string;
  buffer: Buffer;
  contentType: string;
  metadata?: Record<string, string>;
};

type CliStorageMock = {
  uploadBuffer: jest.Mock<Promise<void>, [UploadInput]>;
  downloadFileBuffer: jest.Mock<Promise<Buffer>, [string]>;
  deleteObject: jest.Mock<Promise<void>, [string]>;
};

const buildStorageMock = (): CliStorageMock => ({
  uploadBuffer: jest
    .fn<Promise<void>, [UploadInput]>()
    .mockResolvedValue(undefined),
  downloadFileBuffer: jest.fn<Promise<Buffer>, [string]>(),
  deleteObject: jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined),
});

const getUploadedInput = (storage: CliStorageMock): UploadInput => {
  const upload = storage.uploadBuffer.mock.calls[0]?.[0];
  if (!upload) {
    throw new Error('Synthetic probe upload was not captured.');
  }
  return upload;
};

describe('dr-protect-storage synthetic CLI mode', () => {
  const createStandaloneReplicaStorageService =
    common.createStandaloneReplicaStorageService as jest.Mock;
  const withNestAppContext = common.withNestAppContext as jest.MockedFunction<
    typeof common.withNestAppContext
  >;
  const appendAuditLog = common.appendAuditLog as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('classifica falhas sem expor mensagens ou códigos desconhecidos', () => {
    const databaseFailure = Object.assign(new Error('synthetic detail'), {
      name: 'QueryFailedError',
      driverError: { code: '42501' },
    });

    expect(classifySafeStorageFailure(databaseFailure)).toBe('postgres_42501');
    expect(
      classifySafeStorageFailure(new Error('synthetic private detail')),
    ).toBe('runtime_error');
  });

  it('classifica assinaturas seguras presentes em mensagens de bootstrap', () => {
    expect(
      classifySafeStorageFailure(
        new Error('connect ECONNREFUSED 127.0.0.1:5432'),
      ),
    ).toBe('network');
    expect(
      classifySafeStorageFailure(
        new Error('database startup failed, SQLSTATE 42501'),
      ),
    ).toBe('postgres_42501');
    expect(
      classifySafeStorageFailure(
        new Error('Nest cannot resolve dependencies of a synthetic provider'),
      ),
    ).toBe('nest_dependency_resolution');
  });

  it('emite classificações seguras no erro do modo manifest', async () => {
    const databaseUrl = process.env.DR_BACKUP_DATABASE_URL;
    delete process.env.DR_BACKUP_DATABASE_URL;
    const errorSpy = jest.spyOn(console, 'error').mockImplementation();
    const logSpy = jest.spyOn(console, 'log').mockImplementation();

    try {
      await expect(runCli(['--trail=manifest', '--execute'])).resolves.toBe(1);
      expect(logSpy).toHaveBeenCalledWith('[DR][STORAGE] phase=cli_started');
      expect(errorSpy).toHaveBeenCalledWith(
        '[DR][STORAGE] status=failed DR_STORAGE_FAILURE_CLASS=database_url_missing DR_STORAGE_FAILURE_SOURCE=application_provider',
      );
    } finally {
      if (databaseUrl === undefined) {
        delete process.env.DR_BACKUP_DATABASE_URL;
      } else {
        process.env.DR_BACKUP_DATABASE_URL = databaseUrl;
      }
      errorSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it('classifica bootstrap do modo manifest sem imprimir detalhes privados', async () => {
    const syntheticEnv: Record<string, string> = {
      NODE_ENV: 'test',
      DR_BACKUP_DATABASE_URL: 'postgresql://sgs_backup@127.0.0.1:5432/sgs_test',
      DR_BACKUP_NAME: 'synthetic-backup',
      AWS_BUCKET_NAME: 'synthetic-primary',
      AWS_REGION: 'us-east-1',
      AWS_ENDPOINT: 'http://127.0.0.1:9000',
      AWS_ACCESS_KEY_ID: 'synthetic-primary-key',
      AWS_SECRET_ACCESS_KEY: 'synthetic-primary-secret',
      DR_STORAGE_REPLICA_BUCKET: 'synthetic-replica',
      DR_STORAGE_REPLICA_REGION: 'us-east-1',
      DR_STORAGE_REPLICA_ENDPOINT: 'http://127.0.0.1:9001',
      DR_STORAGE_REPLICA_ACCESS_KEY_ID: 'synthetic-replica-key',
      DR_STORAGE_REPLICA_SECRET_ACCESS_KEY: 'synthetic-replica-secret',
      DR_STORAGE_REPLICA_FORCE_PATH_STYLE: 'true',
    };
    const previousValues = new Map<string, string | undefined>();

    for (const [key, value] of Object.entries(syntheticEnv)) {
      previousValues.set(key, process.env[key]);
      process.env[key] = value;
    }

    const errorSpy = jest.spyOn(console, 'error').mockImplementation();
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    try {
      const privateMessage = 'connect ECONNREFUSED 127.0.0.1:5432';
      withNestAppContext.mockImplementationOnce(
        (_overrides, _callback, options) => {
          const logger = options?.logger;
          if (!logger || Array.isArray(logger)) {
            throw new Error('Synthetic bootstrap logger was not provided.');
          }
          logger.error(privateMessage);
          return Promise.reject(new Error('private bootstrap details'));
        },
      );

      await expect(runCli(['--trail=manifest', '--execute'])).resolves.toBe(1);

      const contextCall = withNestAppContext.mock.calls[0];
      expect(contextCall).toBeDefined();
      expect(contextCall?.[0].DATABASE_URL).toBe(
        syntheticEnv.DR_BACKUP_DATABASE_URL,
      );
      expect(contextCall?.[0].DATABASE_ADMIN_URL).toBeUndefined();
      expect(contextCall?.[0].DATABASE_MIGRATION_URL).toBeUndefined();
      const options = contextCall?.[2];
      expect(options?.abortOnError).toBe(false);
      expect(options?.logger).not.toBe(false);
      expect(Array.isArray(options?.logger)).toBe(false);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringMatching(
          /^\[DR\]\[STORAGE\] status=failed DR_STORAGE_FAILURE_CLASS=network DR_STORAGE_FAILURE_SOURCE=(postgres_driver|typeorm|redis|object_storage_sdk|nestjs_injector|application_provider|node_runtime|unknown)$/,
        ),
      );
      expect(
        `${errorSpy.mock.calls.flat().join(' ')}${logSpy.mock.calls.flat().join(' ')}`,
      ).not.toContain(privateMessage);
      expect(errorSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('private bootstrap details'),
      );
    } finally {
      errorSpy.mockRestore();
      logSpy.mockRestore();
      for (const [key, value] of previousValues.entries()) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  });

  it('não inicializa Nest/DB nem chama o fluxo de artefatos governados', async () => {
    const storage = buildStorageMock();
    storage.downloadFileBuffer.mockImplementation(() => {
      const upload = getUploadedInput(storage);
      return Promise.resolve(upload.buffer);
    });
    createStandaloneReplicaStorageService.mockReturnValue(storage);

    await main(['--execute', '--synthetic-probe']);

    expect(withNestAppContext).not.toHaveBeenCalled();
    expect(storage.uploadBuffer).toHaveBeenCalledTimes(1);
    expect(storage.downloadFileBuffer).toHaveBeenCalledTimes(1);
    expect(storage.deleteObject).toHaveBeenCalledTimes(1);
  });

  it('mapeia falha do probe para código não zero', async () => {
    const storage = buildStorageMock();
    storage.uploadBuffer.mockRejectedValue(new Error('upload failed'));
    createStandaloneReplicaStorageService.mockReturnValue(storage);
    const errorSpy = jest.spyOn(console, 'error').mockImplementation();

    await expect(runCli(['--execute', '--synthetic-probe'])).resolves.toBe(1);

    expect(appendAuditLog).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(
      '[DR][STORAGE] Falha:',
      'upload failed',
    );
    expect(storage.downloadFileBuffer).not.toHaveBeenCalled();
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });
});
