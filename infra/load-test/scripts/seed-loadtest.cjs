const { randomBytes, createCipheriv, createHmac } = require('node:crypto');
const { Client } = require('/app/node_modules/pg');
const argon2 = require('/app/node_modules/argon2');
const { resolveSyntheticSeedProfile } = require('./seed-loadtest.config.cjs');

const MARKER = 'SGS_LOADTEST_SYNTHETIC';
const syntheticProfile = resolveSyntheticSeedProfile(process.env);
const CPF = String(process.env.LOADTEST_ADMIN_CPF || '').replace(/\D/g, '');
const PASSWORD = String(process.env.LOADTEST_ADMIN_PASSWORD || '');
const COMPANY_TWO_CPF = syntheticProfile.companyTwoCpf;
const COMPANY_TWO_PASSWORD = syntheticProfile.companyTwoPassword;
const COLLABORATOR_CPF = syntheticProfile.collaboratorCpf;
const COLLABORATOR_PASSWORD = syntheticProfile.collaboratorPassword;
const OPTIONAL_USERS = [
  {
    prefix: 'LOADTEST_TST_A',
    credentials: syntheticProfile.tstA,
    id: process.env.LOADTEST_TST_A_ID,
    companyId: process.env.LOADTEST_COMPANY_ID,
    siteId: process.env.LOADTEST_SITE_ID,
    profile: 'tst',
    name: `${MARKER} TST A`,
    function: 'Técnico de Segurança do Trabalho',
    email: 'loadtest.tst-a@invalid.test',
  },
  {
    prefix: 'LOADTEST_WORKER_A',
    credentials: syntheticProfile.workerA,
    id: process.env.LOADTEST_WORKER_A_ID,
    companyId: process.env.LOADTEST_COMPANY_ID,
    siteId: process.env.LOADTEST_SITE_ID,
    profile: 'worker',
    name: `${MARKER} Worker A`,
    function: 'Trabalhador operacional',
    email: 'loadtest.worker-a@invalid.test',
  },
  {
    prefix: 'LOADTEST_TST_B',
    credentials: syntheticProfile.tstB,
    id: process.env.LOADTEST_TST_B_ID,
    companyId:
      process.env.LOADTEST_COMPANY_TWO_ID ||
      '00000000-0000-4000-8000-000000000004',
    siteId:
      process.env.LOADTEST_SITE_TWO_ID ||
      '00000000-0000-4000-8000-000000000005',
    profile: 'tst',
    name: `${MARKER} TST B`,
    function: 'Técnico de Segurança do Trabalho',
    email: 'loadtest.tst-b@invalid.test',
  },
  {
    prefix: 'LOADTEST_WORKER_B',
    credentials: syntheticProfile.workerB,
    id: process.env.LOADTEST_WORKER_B_ID,
    companyId:
      process.env.LOADTEST_COMPANY_TWO_ID ||
      '00000000-0000-4000-8000-000000000004',
    siteId:
      process.env.LOADTEST_SITE_TWO_ID ||
      '00000000-0000-4000-8000-000000000005',
    profile: 'worker',
    name: `${MARKER} Worker B`,
    function: 'Trabalhador operacional',
    email: 'loadtest.worker-b@invalid.test',
  },
];

function fail(message) {
  throw new Error(`[loadtest-seed] ${message}`);
}

function keyFromHex(value, name) {
  if (!/^[a-f0-9]{64}$/i.test(value || '')) fail(`${name} must be 32 bytes as 64 hex chars`);
  return Buffer.from(value, 'hex');
}

function encrypt(value, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `enc:v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${data.toString('base64url')}`;
}

function assertConfig() {
  if (process.env.APP_ENV !== 'loadtest' || process.env.APP_LOADTEST_MARKER !== 'sgs-loadtest') {
    fail('load-test marker is missing');
  }
  if (process.env.DATABASE_NAME !== 'sgs_loadtest') fail('database name is not sgs_loadtest');
  if (
    CPF.length !== 11 ||
    !PASSWORD ||
    COMPANY_TWO_CPF.length !== 11 ||
    !COMPANY_TWO_PASSWORD ||
    COLLABORATOR_CPF.length !== 11 ||
    !COLLABORATOR_PASSWORD
  ) fail('synthetic user credentials are missing');
  if (new Set([CPF, COMPANY_TWO_CPF, COLLABORATOR_CPF]).size !== 3) {
    fail('synthetic user CPFs must be unique');
  }
  const ids = [
    process.env.LOADTEST_COMPANY_ID,
    process.env.LOADTEST_SITE_ID,
    process.env.LOADTEST_USER_ID,
    process.env.LOADTEST_COMPANY_TWO_ID,
    process.env.LOADTEST_SITE_TWO_ID,
    process.env.LOADTEST_SITE_OUT_OF_SCOPE_ID,
    process.env.LOADTEST_COMPANY_TWO_ADMIN_ID,
    process.env.LOADTEST_COLLABORATOR_ID,
    ...OPTIONAL_USERS.filter((user) => user.credentials).map((user) => user.id),
  ];
  if (
    ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '')) ||
    new Set(ids).size !== ids.length
  ) fail('synthetic company, site and user IDs must be valid and unique UUIDs');
  const cpfs = [
    CPF,
    COMPANY_TWO_CPF,
    COLLABORATOR_CPF,
    ...OPTIONAL_USERS.filter((user) => user.credentials).map(
      (user) => user.credentials.cpf,
    ),
  ];
  if (new Set(cpfs).size !== cpfs.length) fail('synthetic user CPFs must be unique');
  if (!/^[a-f0-9]{64}$/i.test(process.env.FIELD_ENCRYPTION_KEY || '')) fail('field encryption key is missing');
  if (!/^[a-f0-9]{64}$/i.test(process.env.FIELD_ENCRYPTION_HASH_KEY || '')) fail('field encryption hash key is missing');
}

async function main() {
  assertConfig();
  const client = new Client({ connectionString: process.env.DATABASE_MIGRATION_URL });
  const fieldKey = keyFromHex(process.env.FIELD_ENCRYPTION_KEY, 'FIELD_ENCRYPTION_KEY');
  const hashKey = process.env.FIELD_ENCRYPTION_HASH_KEY;
  const companyId = process.env.LOADTEST_COMPANY_ID;
  const siteId = process.env.LOADTEST_SITE_ID;
  const userId = process.env.LOADTEST_USER_ID;
  const companyTwoId = process.env.LOADTEST_COMPANY_TWO_ID;
  const siteTwoId = process.env.LOADTEST_SITE_TWO_ID;
  const siteOutOfScopeId = process.env.LOADTEST_SITE_OUT_OF_SCOPE_ID;
  const companyTwoAdminId = process.env.LOADTEST_COMPANY_TWO_ADMIN_ID;
  const collaboratorId = process.env.LOADTEST_COLLABORATOR_ID;
  const profiles = {
    admin: 'Administrador da Empresa',
    collaborator: 'Operador / Colaborador',
    tst: 'Técnico de Segurança do Trabalho (TST)',
    worker: 'Trabalhador',
  };
  const tstProfilePermissions = [
    'can_view_users',
    'can_manage_users',
    'can_view_sites',
    'can_manage_sites',
  ];

  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO profiles (nome, permissoes, status)
       VALUES ('Administrador da Empresa', '{}'::jsonb, true)
       ON CONFLICT DO NOTHING`,
    );
    await client.query(
      `INSERT INTO profiles (nome, permissoes, status)
       VALUES ('Operador / Colaborador', '[]'::jsonb, true)
       ON CONFLICT DO NOTHING`,
    );
    if (OPTIONAL_USERS.some((user) => user.credentials)) {
      await client.query(
        `INSERT INTO profiles (nome, permissoes, status)
         VALUES ($1, '[]'::jsonb, true), ($2, '[]'::jsonb, true)
         ON CONFLICT DO NOTHING`,
        [profiles.tst, profiles.worker],
      );
    }
    if (OPTIONAL_USERS.some((user) => user.credentials && user.profile === 'tst')) {
      await client.query(
        `UPDATE profiles AS profile
         SET permissoes = (
           SELECT COALESCE(
             jsonb_agg(to_jsonb(permission_name) ORDER BY permission_name),
             '[]'::jsonb
           )
           FROM (
             SELECT DISTINCT permission_name
             FROM jsonb_array_elements_text(
               (
                 CASE
                   WHEN jsonb_typeof(profile.permissoes) = 'array' THEN profile.permissoes
                   ELSE '[]'::jsonb
                 END
               ) || $2::jsonb
             ) AS merged(permission_name)
           ) permissions
         )
         WHERE profile.nome = $1`,
        [profiles.tst, JSON.stringify(tstProfilePermissions)],
      );
    }
    const profileRows = await client.query(
      `SELECT id, nome FROM profiles WHERE nome = ANY($1::varchar[])`,
      [[profiles.admin, profiles.collaborator, profiles.tst, profiles.worker]],
    );
    const profileIds = new Map(profileRows.rows.map((row) => [row.nome, row.id]));
    if (!profileIds.has(profiles.admin) || !profileIds.has(profiles.collaborator)) {
      fail('required synthetic profiles could not be created');
    }

    for (const [id, name, cnpj] of [
      [companyId, `${MARKER} Empresa A`, '99000000000100'],
      [companyTwoId, `${MARKER} Empresa B`, '99000000000200'],
    ]) {
      await client.query(
        `INSERT INTO companies (id, razao_social, cnpj, endereco, responsavel, status)
         VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT (id) DO UPDATE SET razao_social = EXCLUDED.razao_social, updated_at = NOW()`,
        [id, name, cnpj, 'Ambiente isolado', 'Seed sintético'],
      );
    }
    for (const [id, name, company] of [
      [siteId, `${MARKER} Site A`, companyId],
      [siteOutOfScopeId, `${MARKER} Site A Outside TST Scope`, companyId],
      [siteTwoId, `${MARKER} Site B`, companyTwoId],
    ]) {
      await client.query(
        `INSERT INTO sites (id, nome, local, company_id, status)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (id) DO UPDATE SET company_id = EXCLUDED.company_id, updated_at = NOW()`,
        [id, name, 'GitHub Actions descartável', company],
      );
    }

    const users = [
      {
        id: userId,
        cpf: CPF,
        password: PASSWORD,
        email: 'loadtest.admin@invalid.test',
        name: `${MARKER} Admin A`,
        function: 'Administrador de teste',
        companyId,
        siteId,
        profileId: profileIds.get(profiles.admin),
      },
      {
        id: companyTwoAdminId,
        cpf: COMPANY_TWO_CPF,
        password: COMPANY_TWO_PASSWORD,
        email: 'loadtest.admin-b@invalid.test',
        name: `${MARKER} Admin B`,
        function: 'Administrador de teste',
        companyId: companyTwoId,
        siteId: siteTwoId,
        profileId: profileIds.get(profiles.admin),
      },
      {
        id: collaboratorId,
        cpf: COLLABORATOR_CPF,
        password: COLLABORATOR_PASSWORD,
        email: 'loadtest.collaborator@invalid.test',
        name: `${MARKER} Collaborator A`,
        function: 'Colaborador de teste',
        companyId,
        siteId,
        profileId: profileIds.get(profiles.collaborator),
      },
    ];

    for (const user of OPTIONAL_USERS) {
      if (!user.credentials) continue;
      if (!user.id) {
        fail(
          `${user.prefix}_ID is required when optional credentials are provided`,
        );
      }
      users.push({
        id: user.id,
        cpf: user.credentials.cpf,
        password: user.credentials.password,
        email: user.email,
        name: user.name,
        function: user.function,
        companyId: user.companyId,
        siteId: user.siteId,
        profileId: profileIds.get(profiles[user.profile]),
      });
    }

    for (const user of users) {
      const passwordHash = await argon2.hash(user.password, {
        type: argon2.argon2id,
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1,
      });
      const cpfHash = createHmac('sha256', hashKey).update(user.cpf).digest('hex');
      const cpfCiphertext = encrypt(user.cpf, fieldKey);
      await client.query(
        `INSERT INTO users
         (id, nome, cpf, cpf_hash, cpf_ciphertext, email, funcao, password, status,
          company_id, site_id, profile_id, module_access_keys, identity_type, access_status,
          ai_processing_consent, must_change_password)
         VALUES ($1, $2, NULL, $3, $4, $5, $6, $7, true, $8, $9, $10, '[]'::jsonb,
                 'system_user', 'credentialed', false, false)
         ON CONFLICT (id) DO UPDATE SET
           cpf = NULL, cpf_hash = EXCLUDED.cpf_hash, cpf_ciphertext = EXCLUDED.cpf_ciphertext,
           password = EXCLUDED.password, company_id = EXCLUDED.company_id,
           site_id = EXCLUDED.site_id, profile_id = EXCLUDED.profile_id,
           status = true, access_status = 'credentialed', deleted_at = NULL, updated_at = NOW()`,
        [
          user.id,
          user.name,
          cpfHash,
          cpfCiphertext,
          user.email,
          user.function,
          passwordHash,
          user.companyId,
          user.siteId,
          user.profileId,
        ],
      );
    }
    await client.query('COMMIT');
    console.log('[loadtest-seed] OK: two synthetic tenants and role-separated users ready; credentials were not printed');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
