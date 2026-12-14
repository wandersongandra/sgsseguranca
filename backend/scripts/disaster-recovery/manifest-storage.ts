import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import { createWriteStream } from 'fs';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { resolveDrReplicaStorageConfig } from '../../src/shared/config/dr-replica-storage.config';

type ManifestStoreConfig = {
  bucket: string;
  endpoint?: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
};

const isAsyncIterable = (
  value: unknown,
): value is AsyncIterable<Buffer | Uint8Array | string> =>
  typeof value === 'object' &&
  value !== null &&
  Symbol.asyncIterator in value &&
  typeof value[Symbol.asyncIterator] === 'function';

function requiredValue(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing required setting: ${name}`);
  return value;
}

function validateEndpoint(
  endpoint: string | undefined,
  env: NodeJS.ProcessEnv,
): void {
  if (!endpoint) return;

  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error('Invalid S3 endpoint configuration.');
  }

  const isLocalEndpoint =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '::1';
  if (env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
    throw new Error('Production S3 endpoints must use HTTPS.');
  }
  if (
    parsed.protocol !== 'https:' &&
    !(isLocalEndpoint && env.NODE_ENV === 'test')
  ) {
    throw new Error('Non-TLS S3 endpoints are restricted to local test mode.');
  }
}

function primaryConfig(env: NodeJS.ProcessEnv): ManifestStoreConfig {
  const bucket = env.AWS_BUCKET_NAME?.trim() || env.AWS_S3_BUCKET?.trim() || '';
  const endpoint =
    env.AWS_ENDPOINT?.trim() || env.AWS_S3_ENDPOINT?.trim() || undefined;
  const config = {
    bucket: bucket || requiredValue(env, 'AWS_BUCKET_NAME'),
    endpoint,
    region:
      env.AWS_REGION?.trim() || env.AWS_DEFAULT_REGION?.trim() || 'us-east-1',
    accessKeyId: requiredValue(env, 'AWS_ACCESS_KEY_ID'),
    secretAccessKey: requiredValue(env, 'AWS_SECRET_ACCESS_KEY'),
    forcePathStyle:
      /^true$/i.test(env.S3_FORCE_PATH_STYLE || '') || Boolean(endpoint),
  };
  validateEndpoint(config.endpoint, env);
  return config;
}

function replicaConfig(env: NodeJS.ProcessEnv): ManifestStoreConfig {
  const replica = resolveDrReplicaStorageConfig((key) => env[key]);
  if (!replica.configured || !replica.bucketName) {
    throw new Error('Replica storage configuration is incomplete.');
  }
  validateEndpoint(replica.endpoint || undefined, env);
  return {
    bucket: replica.bucketName,
    endpoint: replica.endpoint || undefined,
    region: replica.region,
    accessKeyId: replica.accessKeyId,
    secretAccessKey: replica.secretAccessKey,
    forcePathStyle: replica.forcePathStyle,
  };
}

export class ManifestObjectStore {
  private readonly client: S3Client;

  constructor(
    private readonly config: ManifestStoreConfig,
    private readonly allowSyntheticBucketCreation = false,
  ) {
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      forcePathStyle: config.forcePathStyle,
      requestHandler: new NodeHttpHandler({
        connectionTimeout: 2_000,
        socketTimeout: 30_000,
      }),
      maxAttempts: 3,
    });
  }

  async ensureBucket(): Promise<void> {
    if (!this.allowSyntheticBucketCreation) return;
    const endpoint = this.config.endpoint;
    if (
      process.env.NODE_ENV !== 'test' ||
      !endpoint ||
      !['localhost', '127.0.0.1', '::1'].includes(new URL(endpoint).hostname)
    ) {
      throw new Error(
        'Automatic bucket creation is restricted to local tests.',
      );
    }

    try {
      await this.client.send(
        new HeadBucketCommand({ Bucket: this.config.bucket }),
      );
    } catch (error) {
      const candidate = error as {
        name?: string;
        $metadata?: { httpStatusCode?: number };
      };
      if (
        !['NotFound', 'NoSuchBucket'].includes(candidate.name || '') &&
        candidate.$metadata?.httpStatusCode !== 404
      ) {
        throw new Error('Unable to verify synthetic storage bucket.');
      }
      await this.client.send(
        new CreateBucketCommand({ Bucket: this.config.bucket }),
      );
    }
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async putFile(
    key: string,
    filePath: string,
    contentType: string,
  ): Promise<void> {
    const file = await fsPromises.stat(filePath);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: fs.createReadStream(filePath),
        ContentLength: file.size,
        ContentType: contentType,
      }),
    );
  }

  async get(key: string): Promise<Buffer> {
    const response = await this.client.send(
      new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
    );
    const body = response.Body;
    if (!body || !(body instanceof Readable || isAsyncIterable(body))) {
      throw new Error('Stored object body is unavailable.');
    }

    const chunks: Buffer[] = [];
    for await (const chunk of body as AsyncIterable<
      Buffer | Uint8Array | string
    >) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async getToFile(
    key: string,
    filePath: string,
  ): Promise<{ sha256: string; sizeBytes: number }> {
    const response = await this.client.send(
      new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
    );
    const body = response.Body;
    if (!body || !(body instanceof Readable || isAsyncIterable(body))) {
      throw new Error('Stored object body is unavailable.');
    }

    const hash = createHash('sha256');
    let sizeBytes = 0;
    const source = (async function* () {
      for await (const chunk of body as AsyncIterable<
        Buffer | Uint8Array | string
      >) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        hash.update(buffer);
        sizeBytes += buffer.byteLength;
        yield buffer;
      }
    })();
    try {
      await pipeline(
        Readable.from(source),
        createWriteStream(filePath, { flags: 'wx' }),
      );
    } catch (error) {
      await fsPromises.rm(filePath, { force: true });
      throw error;
    }
    return { sha256: hash.digest('hex'), sizeBytes };
  }

  destroy(): void {
    this.client.destroy();
  }
}

export function createPrimaryManifestStore(
  env: NodeJS.ProcessEnv = process.env,
): ManifestObjectStore {
  return new ManifestObjectStore(
    primaryConfig(env),
    /^true$/i.test(env.DR_TEST_AUTO_CREATE_BUCKETS || ''),
  );
}

export function validateManifestStorageConfiguration(
  env: NodeJS.ProcessEnv = process.env,
): void {
  primaryConfig(env);
  replicaConfig(env);
}

export function createReplicaManifestStore(
  env: NodeJS.ProcessEnv = process.env,
): ManifestObjectStore {
  return new ManifestObjectStore(
    replicaConfig(env),
    /^true$/i.test(env.DR_TEST_AUTO_CREATE_BUCKETS || ''),
  );
}
