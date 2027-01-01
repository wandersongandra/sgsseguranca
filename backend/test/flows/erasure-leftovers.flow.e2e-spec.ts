import { Client } from 'pg';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { UsersService } from '../../src/modules/users/users.service';
import {
  createCatalogs,
  createDocuments,
  type Records,
} from './document-forms';
import { describeFlows, syntheticCpf, useFlowKit } from './flow-kit';

const NAME = 'Marcadora Única da Silva';
const EMAIL = 'marcadora.unica@e2e.test';
const CPF = syntheticCpf(70_270_001);

/**
 * A norma manda guardar quem participou de cada documento. O nome fica só aqui,
 * preso ao documento, e a limpeza diária o apaga no fim do prazo dele.
 */
const KEPT_BY_LAW = ['document_retained_names.nome'];

/**
 * Depois do apagamento, o teste procura o nome, o e-mail e o CPF da pessoa em
 * todas as colunas de todas as tabelas. Uma tabela nova entra na busca sozinha.
 */
describeFlows('Fluxos — o que sobra de uma pessoa depois do apagamento', () => {
  const kit = useFlowKit('apagamento');
  let personId: string;

  const privileged = async <T>(run: (client: Client) => Promise<T>) => {
    const client = new Client({
      connectionString: process.env.DATABASE_MIGRATION_URL,
    });
    await client.connect();
    try {
      return await run(client);
    } finally {
      await client.end();
    }
  };

  const columnsWithThePerson = () =>
    privileged(async (client) => {
      const tables = await client.query<{ name: string }>(`
        SELECT c.relname AS name FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND NOT c.relispartition`);
      const found: string[] = [];
      for (const { name } of tables.rows) {
        const columns = await client.query<{ key: string }>(
          `SELECT DISTINCT field.key
           FROM "${name}" t, LATERAL jsonb_each_text(to_jsonb(t)) field
           WHERE field.value ILIKE ANY ($1)`,
          [[`%${NAME}%`, `%${EMAIL}%`, `%${CPF}%`]],
        );
        found.push(...columns.rows.map(({ key }) => `${name}.${key}`));
      }
      return found.sort();
    });

  const accountRows = () =>
    privileged(async (client) => {
      const counts = await client.query<{ name: string; total: number }>(
        `SELECT 'push' AS name, count(*)::int AS total
           FROM push_subscriptions WHERE "userId" = $1
         UNION ALL SELECT 'avisos', count(*)::int
           FROM notifications WHERE "userId" = $1
         UNION ALL SELECT 'mfa', count(*)::int
           FROM user_mfa_credentials WHERE user_id = $1
         UNION ALL SELECT 'códigos do mfa', count(*)::int
           FROM user_mfa_recovery_codes WHERE user_id = $1`,
        [personId],
      );
      return Object.fromEntries(
        counts.rows.map(({ name, total }) => [name, total]),
      );
    });

  it('a pessoa usa o sistema e aparece em documentos de todos os módulos', async () => {
    const { admin } = kit.actors;
    const { companyId, siteId } = kit.tenant();
    const created = await admin.post<{ id: string }>('/users', {
      expect: 201,
      kind: 'setup',
      body: {
        nome: NAME,
        cpf: CPF,
        email: EMAIL,
        password: 'Fluxo#Sintetico2026',
        profile_id: kit.user(Role.TST).profileId,
        site_id: siteId,
        site_ids: [siteId],
      },
    });
    personId = created.body.id;
    await privileged(async (client) => {
      await client.query(
        `INSERT INTO push_subscriptions ("userId", "tenantId", endpoint, keys)
         VALUES ($1, $2, 'https://push.example.invalid/titular', '{}')`,
        [personId, companyId],
      );
      await client.query(
        `INSERT INTO notifications ("userId", company_id, type, title, message)
         VALUES ($1, $2, 'info', 'Aviso', $3)`,
        [personId, companyId, `Aviso para ${NAME}`],
      );
      const credential = await client.query<{ id: string }>(
        `INSERT INTO user_mfa_credentials
           (user_id, company_id, type, secret_ciphertext, secret_iv,
            secret_tag, label, is_enabled)
         VALUES ($1, $2, 'totp', 'x', 'x', 'x', $3, true) RETURNING id`,
        [personId, companyId, EMAIL],
      );
      await client.query(
        `INSERT INTO user_mfa_recovery_codes
           (credential_id, user_id, company_id, code_hash)
         VALUES ($1, $2, $3, 'x')`,
        [credential.rows[0].id, personId, companyId],
      );
    });

    const records: Records = {
      site: siteId,
      technician: personId,
      worker: kit.user(Role.TRABALHADOR).id,
    };
    await createCatalogs(admin, records);
    await createDocuments(admin, records);
    await admin.patch(`/pts/${records.pt}`, {
      expect: 200,
      body: { descricao: 'Descrição editada' },
    });
    await admin.patch(`/corrective-actions/${records.action}`, {
      expect: 200,
      body: { responsible_name: NAME },
    });

    expect(await columnsWithThePerson()).toEqual([
      'corrective_actions.responsible_name',
      'notifications.message',
      'user_mfa_credentials.label',
      'users.email',
      'users.nome',
    ]);
  });

  it('o apagamento não deixa nome, e-mail, CPF nem acesso para trás', async () => {
    await kit.runInTenant(
      kit.tenant().companyId,
      () => kit.getService(UsersService).gdprErasure(personId),
      kit.user(Role.ADMIN_EMPRESA).id,
      { siteScope: 'all' },
    );

    expect(await columnsWithThePerson()).toEqual(KEPT_BY_LAW);
    expect(await accountRows()).toEqual({
      push: 0,
      avisos: 0,
      mfa: 0,
      'códigos do mfa': 0,
    });
  });
});
