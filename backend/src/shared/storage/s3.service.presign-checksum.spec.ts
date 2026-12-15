import type { ConfigService } from '@nestjs/config';
import type { IntegrationResilienceService } from '../resilience/integration-resilience.service';
import { S3Service } from './s3.service';

// Sem mocks do SDK: a assinatura é local (não abre conexão) e o que importa é
// a URL que o SDK real produz.
describe('S3Service presigned upload URL', () => {
  const config = {
    get: (key: string, fallback?: string) =>
      ({
        AWS_S3_BUCKET: 'sgs-files-ci',
        AWS_REGION: 'us-east-1',
        AWS_ENDPOINT: 'http://s3mock:9090',
        AWS_ACCESS_KEY_ID: 'synthetic-access-key',
        AWS_SECRET_ACCESS_KEY: 'synthetic-secret-key',
      })[key] ?? fallback,
  } as unknown as ConfigService;
  const integration = {
    execute: <T>(_name: string, action: () => Promise<T>) => action(),
  } as unknown as IntegrationResilienceService;

  it('does not sign a checksum the client cannot know in advance', async () => {
    const service = new S3Service(config, integration);
    try {
      const url = new URL(
        await service.getPresignedUploadUrl(
          'quarantine/company-1/file.pdf',
          'application/pdf',
          600,
          1234,
        ),
      );

      const params = [...url.searchParams.keys()].map((key) =>
        key.toLowerCase(),
      );
      expect(params).toContain('x-amz-signature');
      expect(params.filter((key) => key.includes('checksum'))).toEqual([]);
    } finally {
      service.onModuleDestroy();
    }
  });
});
