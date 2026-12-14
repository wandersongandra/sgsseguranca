import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import { Client } from 'pg';
import { createPrimaryManifestStore } from './manifest-storage';

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error('synthetic_configuration_missing');
  return value;
}

function assertLocalEndpoint(value: string): void {
  const endpoint = new URL(value);
  if (
    process.env.NODE_ENV !== 'test' ||
    !['localhost', '127.0.0.1', '::1'].includes(
      endpoint.hostname.replace(/^\[|\]$/g, ''),
    )
  ) {
    throw new Error('synthetic_endpoint_required');
  }
}

async function seed(): Promise<void> {
  const endpoint = process.env.AWS_ENDPOINT || process.env.AWS_S3_ENDPOINT;
  if (!endpoint) throw new Error('synthetic_endpoint_required');
  assertLocalEndpoint(endpoint);

  const connectionString = requiredEnv('DATABASE_MIGRATION_URL');
  const databaseUrl = new URL(connectionString);
  if (!['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname.replace(/^\[|\]$/g, ''))) {
    throw new Error('synthetic_database_required');
  }

  const companyId = randomUUID();
  const entityId = randomUUID();
  const objectKey = `documents/${companyId}/dr-ci-probe/${entityId}.txt`;
  const body = Buffer.from('SGS synthetic disaster-recovery storage probe\n', 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');
  const store = createPrimaryManifestStore();
  const client = new Client({ connectionString, ssl: false });

  try {
    await store.ensureBucket();
    await store.put(objectKey, body, 'text/plain');
    await client.connect();
    const identity = await client.query<{ rolsuper: boolean }>(`
      SELECT r.rolsuper
        FROM pg_catalog.pg_roles r
       WHERE r.rolname = current_user
    `);
    if (identity.rows[0]?.rolsuper !== true) {
      throw new Error('synthetic_seed_role_invalid');
    }

    await client.query(
      `INSERT INTO companies (id, razao_social, cnpj, endereco, responsavel)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        companyId,
        'Synthetic DR CI Company',
        companyId.replace(/\D/g, '').padEnd(14, '0').slice(0, 14),
        'Synthetic test record',
        'CI fixture',
      ],
    );
    await client.query(
      `INSERT INTO document_registry (
         company_id, module, document_type, entity_id, title,
         iso_year, iso_week, file_key, original_name, mime_type, file_hash
       ) VALUES ($1, 'ci', 'dr-probe', $2, 'Synthetic DR probe',
         EXTRACT(ISOYEAR FROM now())::int, EXTRACT(WEEK FROM now())::int,
         $3, 'synthetic-dr-probe.txt', 'text/plain', $4)`,
      [companyId, entityId, objectKey, sha256],
    );
    if (process.env.GITHUB_OUTPUT) {
      await fs.appendFile(
        process.env.GITHUB_OUTPUT,
        `company_id=${companyId}\n`,
        'utf8',
      );
    }
  } finally {
    await client.end().catch(() => undefined);
    store.destroy();
  }
}

if (require.main === module) {
  seed().catch(() => {
    console.error('Synthetic DR storage fixture failed.');
    process.exit(1);
  });
}
