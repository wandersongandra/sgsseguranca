import { Readable } from 'node:stream';
import { ConfigService } from '@nestjs/config';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { IntegrationResilienceService } from '../resilience/integration-resilience.service';
import { S3Service } from './s3.service';

type MockS3ClientInstance = {
  send: typeof mockS3ClientSend;
  destroy: typeof mockS3ClientDestroy;
  options: Record<string, unknown>;
};

const mockS3ClientSend = jest.fn();
const mockS3ClientDestroy = jest.fn();
const mockGetSignedUrl = jest.fn<Promise<unknown>, unknown[]>();
const mockS3ClientInstances: MockS3ClientInstance[] = [];

const getSignedUrlClient = (callIndex: number): unknown => {
  const args = mockGetSignedUrl.mock.calls[callIndex] as unknown[] | undefined;
  return args?.[0];
};

jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn().mockImplementation(function (
    this: MockS3ClientInstance,
    options: Record<string, unknown>,
  ) {
    this.options = options;
    this.send = mockS3ClientSend;
    this.destroy = mockS3ClientDestroy;
    mockS3ClientInstances.push(this);
  }),
  PutObjectCommand: jest
    .fn()
    .mockImplementation(
      (input: Record<string, unknown>): Record<string, unknown> => input,
    ),
  GetObjectCommand: jest
    .fn()
    .mockImplementation(
      (input: Record<string, unknown>): Record<string, unknown> => input,
    ),
  DeleteObjectCommand: jest
    .fn()
    .mockImplementation(
      (input: Record<string, unknown>): Record<string, unknown> => input,
    ),
  HeadObjectCommand: jest
    .fn()
    .mockImplementation(
      (input: Record<string, unknown>): Record<string, unknown> => input,
    ),
}));

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (...args: unknown[]): Promise<string> => {
    const result: unknown = mockGetSignedUrl(...args);
    return Promise.resolve(result).then((url) => {
      if (typeof url !== 'string') {
        throw new Error('Signed URL mock did not return a string.');
      }
      return url;
    });
  },
}));

const mockIntegrationExecute = jest.fn(
  (_name: string, fn: () => Promise<unknown>) => fn(),
);

const mockIntegrationResilienceService = {
  execute: mockIntegrationExecute,
} as unknown as IntegrationResilienceService;

describe('S3Service', () => {
  const createConfigService = (
    values: Record<string, string | undefined> = {},
  ): ConfigService =>
    ({
      get: jest.fn((key: string, defaultValue?: string) => {
        const value = values[key];
        return value === undefined ? defaultValue : value;
      }),
    }) as unknown as ConfigService;

  afterEach(() => {
    jest.clearAllMocks();
    mockS3ClientInstances.length = 0;
  });

  it('envia o tamanho declarado no PUT quando o corpo é um stream', async () => {
    mockS3ClientSend.mockResolvedValue({});
    const service = new S3Service(
      createConfigService({
        AWS_S3_BUCKET: 'stream-bucket',
        AWS_REGION: 'us-east-1',
        AWS_S3_ENDPOINT: 'https://r2.example.com',
        AWS_ACCESS_KEY_ID: 'test-key',
        AWS_SECRET_ACCESS_KEY: 'test-secret',
      }),
      mockIntegrationResilienceService,
    );

    await service.uploadFile(
      'documents/company/video.mp4',
      Readable.from([Buffer.from('video')]),
      'video/mp4',
      undefined,
      { contentLength: 5 },
    );

    expect(PutObjectCommand).toHaveBeenCalledWith(
      expect.objectContaining({ ContentLength: 5 }),
    );
  });

  it('habilita S3 quando existe bucket legado mesmo sem USE_S3', async () => {
    mockS3ClientSend.mockResolvedValue({});
    const service = new S3Service(
      createConfigService({
        AWS_S3_BUCKET: 'legacy-bucket',
        AWS_REGION: 'us-east-1',
        AWS_S3_ENDPOINT: 'https://r2.example.com',
        AWS_ACCESS_KEY_ID: 'test-key',
        AWS_SECRET_ACCESS_KEY: 'test-secret',
      }),
      mockIntegrationResilienceService,
    );

    await expect(
      service.uploadFile(
        'documents/company/video.mp4',
        Buffer.from('video'),
        'video/mp4',
      ),
    ).resolves.toContain('legacy-bucket');

    expect(S3Client).toHaveBeenCalledWith(
      expect.objectContaining({
        region: 'us-east-1',
        endpoint: 'https://r2.example.com',
        forcePathStyle: true,
        credentials: {
          accessKeyId: 'test-key',
          secretAccessKey: 'test-secret',
        },
      }),
    );
  });

  it('prioriza o storage governado quando as envs legadas ainda existem', async () => {
    mockS3ClientSend.mockResolvedValue({});
    const service = new S3Service(
      createConfigService({
        AWS_BUCKET_NAME: 'managed-bucket',
        AWS_S3_BUCKET: 'legacy-bucket',
        AWS_REGION: 'us-east-1',
        AWS_ENDPOINT: 'https://managed.example.com',
        AWS_S3_ENDPOINT: 'https://legacy.example.com',
        AWS_ACCESS_KEY_ID: 'test-key',
        AWS_SECRET_ACCESS_KEY: 'test-secret',
      }),
      mockIntegrationResilienceService,
    );

    await expect(
      service.uploadFile(
        'documents/company/video.mp4',
        Buffer.from('video'),
        'video/mp4',
      ),
    ).resolves.toContain('managed-bucket');

    expect(S3Client).toHaveBeenCalledWith(
      expect.objectContaining({
        region: 'us-east-1',
        endpoint: 'https://managed.example.com',
        forcePathStyle: true,
        credentials: {
          accessKeyId: 'test-key',
          secretAccessKey: 'test-secret',
        },
      }),
    );
  });

  it('permanece desabilitado quando não há bucket configurado', async () => {
    const service = new S3Service(
      createConfigService(),
      mockIntegrationResilienceService,
    );

    await expect(
      service.uploadFile(
        'documents/company/video.mp4',
        Buffer.from('video'),
        'video/mp4',
      ),
    ).rejects.toThrow('S3 is not enabled');
  });

  it('inclui tamanho esperado no PUT presignado quando informado', async () => {
    mockGetSignedUrl.mockResolvedValue('https://s3.example.com/signed-put');
    const service = new S3Service(
      createConfigService({
        AWS_S3_BUCKET: 'bucket-test',
        AWS_REGION: 'us-east-1',
        AWS_ACCESS_KEY_ID: 'test-key',
        AWS_SECRET_ACCESS_KEY: 'test-secret',
      }),
      mockIntegrationResilienceService,
    );

    await expect(
      service.getPresignedUploadUrl(
        'quarantine/company-1/file.pdf',
        'application/pdf',
        600,
        1234,
      ),
    ).resolves.toBe('https://s3.example.com/signed-put');
    expect(PutObjectCommand).toHaveBeenCalledWith({
      Bucket: 'bucket-test',
      Key: 'quarantine/company-1/file.pdf',
      ContentType: 'application/pdf',
      ContentLength: 1234,
    });
  });

  it('usa o endpoint público apenas para URLs presignadas quando configurado', async () => {
    mockGetSignedUrl.mockResolvedValue(
      'http://localhost:9000/bucket-test/file',
    );
    const service = new S3Service(
      createConfigService({
        AWS_BUCKET_NAME: 'bucket-test',
        AWS_REGION: 'us-east-1',
        AWS_ENDPOINT: 'http://s3mock-loadtest:9090',
        AWS_S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
        AWS_ACCESS_KEY_ID: 'test-key',
        AWS_SECRET_ACCESS_KEY: 'test-secret',
      }),
      mockIntegrationResilienceService,
    );

    await Promise.all([
      service.getPresignedUploadUrl('file', 'application/pdf'),
      service.getInlineViewUrl('file'),
      service.getSignedUrl('file'),
    ]);

    expect(S3Client).toHaveBeenCalledTimes(2);
    expect(mockS3ClientInstances[0].options).toEqual(
      expect.objectContaining({
        endpoint: 'http://s3mock-loadtest:9090',
      }),
    );
    expect(mockS3ClientInstances[1].options).toEqual(
      expect.objectContaining({
        endpoint: 'http://localhost:9000',
        forcePathStyle: true,
      }),
    );
    expect(mockGetSignedUrl).toHaveBeenCalledTimes(3);
    expect(getSignedUrlClient(0)).toBe(mockS3ClientInstances[1]);
    expect(getSignedUrlClient(1)).toBe(mockS3ClientInstances[1]);
    expect(getSignedUrlClient(2)).toBe(mockS3ClientInstances[1]);

    mockS3ClientSend.mockResolvedValue({});
    await service.uploadFile('file', Buffer.from('data'), 'application/pdf');
    expect(mockS3ClientSend.mock.contexts[0]).toBe(mockS3ClientInstances[0]);
    service.onModuleDestroy();
    expect(mockS3ClientDestroy).toHaveBeenCalledTimes(2);
  });

  it('mantém o cliente interno nas assinaturas quando o endpoint público não está configurado', async () => {
    mockGetSignedUrl.mockResolvedValue('https://storage.example.test/file');
    const service = new S3Service(
      createConfigService({
        AWS_BUCKET_NAME: 'bucket-test',
        AWS_REGION: 'us-east-1',
        AWS_ENDPOINT: 'https://storage.example.test',
        AWS_ACCESS_KEY_ID: 'test-key',
        AWS_SECRET_ACCESS_KEY: 'test-secret',
      }),
      mockIntegrationResilienceService,
    );

    await Promise.all([
      service.getPresignedUploadUrl('file', 'application/pdf'),
      service.getInlineViewUrl('file'),
      service.getSignedUrl('file'),
    ]);

    expect(S3Client).toHaveBeenCalledTimes(1);
    expect(mockGetSignedUrl).toHaveBeenCalledTimes(3);
    expect(getSignedUrlClient(0)).toBe(mockS3ClientInstances[0]);
    expect(getSignedUrlClient(1)).toBe(mockS3ClientInstances[0]);
    expect(getSignedUrlClient(2)).toBe(mockS3ClientInstances[0]);
    service.onModuleDestroy();
    expect(mockS3ClientDestroy).toHaveBeenCalledTimes(1);
  });

  it('aborta stream assim que o limite de bytes é excedido', async () => {
    const { Readable } = await import('node:stream');
    const { StorageObjectSizeLimitError } = await import('./s3.service');
    const service = new S3Service(
      createConfigService({
        AWS_S3_BUCKET: 'bucket-test',
        AWS_REGION: 'us-east-1',
        AWS_ACCESS_KEY_ID: 'test-key',
        AWS_SECRET_ACCESS_KEY: 'test-secret',
      }),
      mockIntegrationResilienceService,
    );
    const stream = Readable.from([Buffer.alloc(4), Buffer.alloc(4)]);
    mockS3ClientSend.mockResolvedValueOnce({ Body: stream });

    await expect(
      service.downloadFile('quarantine/company-1/file.pdf', 5),
    ).rejects.toBeInstanceOf(StorageObjectSizeLimitError);
    expect(stream.destroyed).toBe(true);
  });
});
