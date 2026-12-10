'use strict';

const { createHash } = require('node:crypto');
const { ListObjectsV2Command, S3Client } = require('@aws-sdk/client-s3');

async function summarizeObjects() {
  const endpoint = new URL(process.env.AWS_ENDPOINT || '');
  const bucket = process.env.AWS_BUCKET_NAME || process.env.AWS_S3_BUCKET;
  if (
    endpoint.protocol !== 'http:' ||
    endpoint.hostname !== 's3mock-loadtest' ||
    endpoint.port !== '9090' ||
    !bucket ||
    !process.env.AWS_ACCESS_KEY_ID ||
    !process.env.AWS_SECRET_ACCESS_KEY
  ) {
    throw new Error('Disposable S3Mock configuration is unavailable.');
  }

  const client = new S3Client({
    endpoint: endpoint.origin,
    forcePathStyle: true,
    region: process.env.AWS_REGION || 'us-east-1',
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
  });

  let continuationToken;
  let objectCount = 0;
  let totalBytes = 0;
  const manifest = [];
  try {
    do {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          ContinuationToken: continuationToken,
        }),
      );
      for (const object of page.Contents ?? []) {
        const size = Number(object.Size ?? 0);
        objectCount += 1;
        totalBytes += size;
        manifest.push([object.Key ?? '', size, object.ETag ?? ''].join('\t'));
      }
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (continuationToken);
  } finally {
    client.destroy();
  }

  manifest.sort();
  return {
    objectCount,
    totalBytes,
    manifestSha256: createHash('sha256').update(manifest.join('\n')).digest('hex'),
  };
}

if (require.main === module) {
  summarizeObjects()
    .then((summary) => process.stdout.write(JSON.stringify(summary) + '\n'))
    .catch(() => {
      process.stderr.write('Disposable S3Mock object summary unavailable.\n');
      process.exitCode = 1;
    });
}

module.exports = { summarizeObjects };
