import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { CleanupTask } from '../../src/modules/tasks/cleanup.task';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { PrivilegedDbService } from '../../src/shared/database/privileged-db.service';
import {
  createCatalogs,
  createDocuments,
  documentForms,
  type Body,
  type Records,
} from './document-forms';
import { describeFlows, useFlowKit } from './flow-kit';

const TABLES: Record<string, string> = {
  '/aprs': 'aprs',
  '/pts': 'pts',
  '/dds': 'dds',
  '/trainings': 'trainings',
  '/dids': 'dids',
  '/arrs': 'arrs',
  '/rdos': 'rdos',
  '/cats': 'cats',
  '/checklists': 'checklists',
  '/nonconformities': 'nonconformities',
  '/audits': 'audits',
  '/corrective-actions': 'corrective_actions',
  '/medical-exams': 'medical_exams',
  '/service-orders': 'service_orders',
  '/expenses/reports': 'expense_reports',
  '/epi-assignments': 'epi_assignments',
};

const KEPT = 'idempotency_durable_records';

type Conflict = {
  error: { code: string; message: string; details?: { resourceId?: string } };
};

/**
 * A resposta se perde e a pessoa salva de novo, ou a fila do aparelho repete o
 * envio: o mesmo pedido, com a mesma chave, grava um registro só.
 */
describeFlows('Fluxos — pedido repetido', () => {
  const kit = useFlowKit('pedido-repetido');
  const records: Records = {};
  let owner: Client;

  const send = (path: string, key: string, body: Body, status = [201, 409]) =>
    kit.actors.admin.post<Body & { id: string } & Conflict>(path, {
      expect: status,
      kind: 'setup',
      headers: { 'X-Idempotency-Key': key },
      body,
    });

  const countOf = async (table: string) => {
    const { rows } = await owner.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM ${table}`,
    );
    return rows[0].total;
  };

  beforeAll(async () => {
    owner = new Client({
      connectionString: process.env.DATABASE_MIGRATION_URL,
    });
    await owner.connect();
  });

  afterAll(() => owner.end());

  it('prepara os registros de que os documentos dependem', async () => {
    Object.assign(records, {
      site: kit.tenant().siteId,
      technician: kit.user(Role.TST).id,
      worker: kit.user(Role.TRABALHADOR).id,
    });
    await createCatalogs(kit.actors.admin, records);
    await createDocuments(kit.actors.admin, records);
  });

  it.each(Object.entries(TABLES))(
    '%s: repetir em seguida ou ao mesmo tempo grava um registro só',
    async (path, table) => {
      await kit.resetSecurityCounters();
      const before = await countOf(table);

      const [key, body] = [randomUUID(), documentForms[path](records)];
      const first = await send(path, key, body, [201]);
      const again = await send(path, key, body, [201]);
      expect(again.headers['x-idempotent-replayed']).toBe('true');
      expect(again.body).toEqual(first.body);

      const [sharedKey, shared] = [randomUUID(), documentForms[path](records)];
      const atOnce = await Promise.all(
        [1, 2, 3, 4].map(() => send(path, sharedKey, shared)),
      );
      const refused = atOnce.filter(({ status }) => status === 409);
      expect(refused.map(({ body: { error } }) => error.code)).toEqual(
        refused.map(() => 'IDEMPOTENCY_IN_PROGRESS'),
      );
      await send(path, sharedKey, shared, [201]);

      expect(await countOf(table)).toBe(before + 2);
    },
  );

  it('outro conteúdo com a mesma chave não cria nem apaga: aponta o que existe', async () => {
    const key = randomUUID();
    const body = documentForms['/pts'](records);
    const { body: pt } = await send('/pts', key, body, [201]);

    const answer = await send(
      '/pts',
      key,
      { ...body, titulo: 'Outro conteúdo' },
      [409],
    );

    expect(answer.body.error).toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
      details: { resourceId: pt.id },
    });
  });

  it('corrigir o que foi recusado usa a mesma chave', async () => {
    const key = randomUUID();
    const body = documentForms['/pts'](records);

    await send('/pts', key, { ...body, titulo: 42 }, [400]);
    await send('/pts', key, body, [201]);
  });

  it.each(['/aprs', '/pts', '/checklists'])(
    '%s: a edição atrasada não apaga a de outra pessoa',
    async (path) => {
      const { body: created } = await send(
        path,
        randomUUID(),
        documentForms[path](records),
        [201],
      );
      const url = `${path}/${created.id}`;
      const { body: current } = await kit.actors.admin.get<{
        updated_at: string;
      }>(url, { expect: 200 });
      const seen = (secondsBefore: number) =>
        new Date(
          Date.parse(current.updated_at) - secondsBefore * 1000,
        ).toISOString();
      const edit = (guard: string) => ({
        titulo: `Edição de quem viu ${guard}`,
        _conflict_guard_updated_at: guard,
      });

      const late = await kit.actors.admin.patch<Conflict>(url, {
        expect: 409,
        body: edit(seen(60)),
      });
      expect(late.body.error.code).toBe('VERSION_CONFLICT');
      await kit.actors.admin.patch(url, { expect: 200, body: edit(seen(0)) });
    },
  );

  it('o que fica guardado está cifrado, e a limpeza diária apaga só o que venceu', async () => {
    const marker = `Marcador ${randomUUID()}`;
    const body = { ...documentForms['/pts'](records), titulo: marker };
    await send('/pts', randomUUID(), body, [201]);

    const { rows } = await owner.query<{ kept: string }>(
      `SELECT response_body::text AS kept FROM ${KEPT} ORDER BY created_at DESC LIMIT 1`,
    );
    expect(rows[0].kept).toContain('enc:v1:');
    expect(rows[0].kept).not.toContain(marker);

    const total = await countOf(KEPT);
    await owner.query(
      `UPDATE ${KEPT} SET expires_at = now() - interval '1 minute'
        WHERE id IN (SELECT id FROM ${KEPT} LIMIT 3)`,
    );
    const { API_CRONS_DISABLED } = process.env;
    process.env.API_CRONS_DISABLED = 'false';
    const unused = null as never;
    await new CleanupTask(
      unused,
      unused,
      unused,
      unused,
      kit.testApp.app.get(PrivilegedDbService),
    ).cleanupExpiredIdempotency();
    process.env.API_CRONS_DISABLED = API_CRONS_DISABLED;

    expect(await countOf(KEPT)).toBe(total - 3);
  });
});
