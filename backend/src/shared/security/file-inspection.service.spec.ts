import { Test } from '@nestjs/testing';
import {
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AddressInfo, createServer } from 'node:net';
import { Readable } from 'node:stream';
import {
  ClamAvFileInspectionProvider,
  FILE_INSPECTION_PROVIDERS,
  FileInspectionProvider,
  FileInspectionService,
} from './file-inspection.service';

const PDF_BUFFER = Buffer.from('%PDF-1.4 fake content');

function buildConfigService(env: {
  NODE_ENV?: string;
  ANTIVIRUS_PROVIDER?: string;
}): ConfigService {
  return {
    get: (key: string) => {
      if (key === 'NODE_ENV') return env.NODE_ENV ?? 'test';
      if (key === 'ANTIVIRUS_PROVIDER') return env.ANTIVIRUS_PROVIDER;
      return undefined;
    },
  } as unknown as ConfigService;
}

async function buildService(
  env: {
    NODE_ENV?: string;
    ANTIVIRUS_PROVIDER?: string;
  },
  providers: FileInspectionProvider[] = [],
): Promise<FileInspectionService> {
  const module = await Test.createTestingModule({
    providers: [
      FileInspectionService,
      {
        provide: ConfigService,
        useValue: buildConfigService(env),
      },
      {
        provide: FILE_INSPECTION_PROVIDERS,
        useValue: providers,
      },
    ],
  }).compile();

  return module.get(FileInspectionService);
}

describe('FileInspectionService — Fase 3', () => {
  it('stream inspection remains fail-closed when production has no provider', async () => {
    const service = await buildService({ NODE_ENV: 'production' });

    await expect(
      service.inspectStream(Readable.from(PDF_BUFFER), 'synthetic.pdf'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('forwards a stream to the configured inspection provider', async () => {
    const inspectedChunks: Buffer[] = [];
    const inspectBuffer = jest.fn();
    const provider: FileInspectionProvider = {
      name: 'clamav',
      inspect: inspectBuffer,
      inspectStream: jest.fn(async (stream) => {
        const chunks = stream as AsyncIterable<unknown>;
        for await (const chunk of chunks) {
          if (!Buffer.isBuffer(chunk)) {
            throw new TypeError('expected a Buffer chunk');
          }
          inspectedChunks.push(chunk);
        }
        return { clean: true, provider: 'clamav' };
      }),
    };
    const service = await buildService(
      { NODE_ENV: 'production', ANTIVIRUS_PROVIDER: 'clamav' },
      [provider],
    );

    await expect(
      service.inspectStream(Readable.from(PDF_BUFFER), 'synthetic.pdf'),
    ).resolves.toEqual({ clean: true, provider: 'clamav' });
    expect(Buffer.concat(inspectedChunks)).toEqual(PDF_BUFFER);
    expect(inspectBuffer).not.toHaveBeenCalled();
  });

  it('sends streams and buffers through the ClamAV INSTREAM protocol', async () => {
    const expectedPayloads = [
      Buffer.from('synthetic-video'),
      Buffer.from('synthetic-buffer'),
    ];
    let requestIndex = 0;
    const server = createServer((socket) => {
      const expectedPayload = expectedPayloads[requestIndex++];
      const chunks: Buffer[] = [];
      socket.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      socket.on('end', () => {
        try {
          const protocol = Buffer.concat(chunks);
          expect(protocol.subarray(0, 10).toString('utf8')).toBe('zINSTREAM\0');

          let offset = 10;
          const payload: Buffer[] = [];
          while (offset + 4 <= protocol.length) {
            const length = protocol.readUInt32BE(offset);
            offset += 4;
            if (length === 0) break;
            payload.push(protocol.subarray(offset, offset + length));
            offset += length;
          }

          expect(Buffer.concat(payload)).toEqual(expectedPayload);
          socket.end(Buffer.from('stream: OK\0'));
        } catch (error) {
          socket.destroy(error instanceof Error ? error : undefined);
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });

    try {
      const address = server.address() as AddressInfo;
      const provider = new ClamAvFileInspectionProvider({
        host: '127.0.0.1',
        port: address.port,
        timeoutMs: 1000,
      });

      await expect(
        provider.inspectStream(
          Readable.from([Buffer.from('synthetic-'), Buffer.from('video')]),
          'synthetic.mp4',
        ),
      ).resolves.toEqual({ clean: true, provider: 'clamav' });
      await expect(
        provider.inspect(Buffer.from('synthetic-buffer'), 'synthetic.mp4'),
      ).resolves.toEqual({ clean: true, provider: 'clamav' });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('sem provider em produção -> bloqueia promoção (fail closed)', async () => {
    const service = await buildService({ NODE_ENV: 'production' });

    await expect(service.inspect(PDF_BUFFER, 'doc.pdf')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('sem provider em development -> permite para DX', async () => {
    const service = await buildService({ NODE_ENV: 'development' });

    await expect(service.inspect(PDF_BUFFER, 'doc.pdf')).resolves.toEqual({
      clean: true,
      provider: 'none',
    });
  });

  it('ameaça detectada -> rejeita com 422', async () => {
    const service = await buildService(
      {
        NODE_ENV: 'production',
        ANTIVIRUS_PROVIDER: 'clamav',
      },
      [
        {
          name: 'clamav',
          inspect: jest.fn().mockResolvedValue({
            clean: false,
            provider: 'clamav',
            threat: 'Eicar-Test-Signature',
          }),
        },
      ],
    );

    await expect(service.inspect(PDF_BUFFER, 'doc.pdf')).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
  });

  it('provider indisponível -> fail closed', async () => {
    const service = await buildService(
      {
        NODE_ENV: 'production',
        ANTIVIRUS_PROVIDER: 'clamav',
      },
      [
        {
          name: 'clamav',
          inspect: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
        },
      ],
    );

    await expect(service.inspect(PDF_BUFFER, 'doc.pdf')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('provider configurado e limpo -> aprova', async () => {
    const service = await buildService(
      {
        NODE_ENV: 'production',
        ANTIVIRUS_PROVIDER: 'clamav',
      },
      [
        {
          name: 'clamav',
          inspect: jest.fn().mockResolvedValue({
            clean: true,
            provider: 'clamav',
          }),
        },
      ],
    );

    await expect(service.inspect(PDF_BUFFER, 'doc.pdf')).resolves.toEqual({
      clean: true,
      provider: 'clamav',
    });
  });

  it('provider slug sem adaptador carregado em produção -> bloqueia', async () => {
    const service = await buildService({
      NODE_ENV: 'production',
      ANTIVIRUS_PROVIDER: 'clamav',
    });

    await expect(service.inspect(PDF_BUFFER, 'doc.pdf')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
