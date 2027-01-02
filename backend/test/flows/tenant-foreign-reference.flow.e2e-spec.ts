import { Client } from 'pg';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import {
  type Body,
  createCatalogs,
  createDocuments,
  documentForms,
  nextSequence,
  type Records,
  recordOf,
} from './document-forms';
import {
  dateIn,
  describeFlows,
  type FlowActor,
  galleryPhotoFixture,
  PDF_MINIMAL,
  SIGNATURE_DATA_URL,
  syntheticCpf,
  useFlowKit,
} from './flow-kit';

type Attempt = {
  label: string;
  method: 'post' | 'patch' | 'put';
  path: (records: Records) => string;
  options: (records: Records) => {
    body?: Body;
    fields?: Record<string, string>;
    attach?: Array<{
      field: string;
      buffer: Buffer;
      filename: string;
      contentType: string;
    }>;
  };
};

const ANY_STATUS = [
  200, 201, 204, 400, 401, 403, 404, 409, 410, 422, 429, 500, 503,
];
/** O serviço troca este campo pela obra da origem ou de quem está logado. */
const REPLACED_BY_SERVICE = new Set(['POST /corrective-actions site_id']);
/** A edição pede o formulário inteiro ou não existe. */
const EDIT_NOT_TESTED = new Set([
  '/audits',
  '/corrective-actions',
  '/epi-assignments',
]);

/** Arquivos, assinaturas e mudanças de estado, todos válidos. */
function documentActions(): Attempt[] {
  const photo = [
    {
      field: 'file',
      buffer: galleryPhotoFixture(),
      filename: 'foto.png',
      contentType: 'image/png',
    },
  ];
  const pdf = [
    {
      field: 'file',
      buffer: PDF_MINIMAL,
      filename: 'documento.pdf',
      contentType: 'application/pdf',
    },
  ];
  const video = [
    {
      field: 'file',
      buffer: Buffer.concat([
        Buffer.from([0, 0, 0, 0x18]),
        Buffer.from('ftypmp42'),
        Buffer.from([0, 0, 0, 0]),
        Buffer.from('mp42isom'),
        Buffer.alloc(2048),
      ]),
      filename: 'video.mp4',
      contentType: 'video/mp4',
    },
  ];
  const signature = (userId: string) => ({
    user_id: userId,
    signature_data: SIGNATURE_DATA_URL,
    type: 'drawn',
  });
  const upload = (
    label: string,
    path: (r: Records) => string,
    attach: typeof photo,
    fields?: Record<string, string>,
  ): Attempt => ({
    label,
    method: 'post',
    path,
    options: () => ({ attach, ...(fields ? { fields } : {}) }),
  });
  return [
    upload(
      'evidência de risco da APR',
      (r) => `/aprs/${r.apr}/risk-items/${r.riskItem}/evidence`,
      photo,
    ),
    {
      label: 'PDF final da auditoria',
      method: 'post',
      path: (r) => `/audits/${r.audit}/generate-final-pdf`,
      options: () => ({}),
    },
    upload('anexo da CAT', (r) => `/cats/${r.cat}/file`, pdf, {
      category: 'abertura',
    }),
    upload('PDF da CAT', (r) => `/cats/${r.cat}/pdf/file`, pdf),
    upload(
      'foto do equipamento no checklist',
      (r) => `/checklists/${r.checklist}/equipment-photo`,
      photo,
    ),
    upload(
      'foto de item do checklist',
      (r) => `/checklists/${r.checklist}/items/0/photos`,
      photo,
    ),
    upload('vídeo do DDS', (r) => `/dds/${r.dds}/videos`, video),
    upload(
      'dossiê da pessoa',
      (r) => `/dossiers/employee/${r.worker}/pdf/file`,
      pdf,
    ),
    upload('dossiê da obra', (r) => `/dossiers/site/${r.site}/pdf/file`, pdf),
    upload(
      'comprovante de despesa',
      (r) => `/expenses/reports/${r.expense}/items`,
      pdf,
      {
        category: 'alimentacao',
        amount: '42.5',
        expense_date: dateIn(-2),
        description: 'Refeição em campo',
      },
    ),
    upload(
      'evidência da NC',
      (r) => `/nonconformities/${r.nonconformity}/attachments`,
      photo,
    ),
    upload(
      'anexo de item da PT',
      (r) =>
        `/pts/${r.pt}/checklists/trabalho_altura_checklist/items/0/attachment`,
      photo,
    ),
    upload('foto da PT', (r) => `/pts/${r.pt}/photos`, photo, {
      fase: 'antes',
    }),
    upload(
      'foto de atividade do RDO',
      (r) => `/rdos/${r.rdo}/activities/0/photos`,
      photo,
    ),
    upload('vídeo do RDO', (r) => `/rdos/${r.rdo}/videos`, video),
    upload(
      'certificado do treinamento',
      (r) => `/trainings/${r.training}/pdf/file`,
      pdf,
    ),
    {
      label: 'assinatura da PT',
      method: 'put',
      path: (r) => `/pts/${r.pt}/signatures`,
      options: (r) => ({ body: { signatures: [signature(r.worker)] } }),
    },
    {
      label: 'assinatura do DDS',
      method: 'put',
      path: (r) => `/dds/${r.dds}/signatures`,
      options: (r) => ({
        body: { participant_signatures: [signature(r.worker)] },
      }),
    },
    {
      label: 'assinatura do treinamento',
      method: 'put',
      path: (r) => `/trainings/${r.training}/signatures`,
      options: (r) => ({ body: { signatures: [signature(r.worker)] } }),
    },
    {
      label: 'assinatura da APR',
      method: 'post',
      path: () => '/signatures',
      options: (r) => ({
        body: {
          document_id: r.apr,
          document_type: 'APR',
          signature_data: SIGNATURE_DATA_URL,
          type: 'drawn',
        },
      }),
    },
    {
      label: 'leitura atmosférica da PT',
      method: 'post',
      path: (r) => `/pts/${r.pt}/atmospheric-readings`,
      options: () => ({
        body: {
          hora: '10:00',
          oxigenio: 20.9,
          inflamaveis_lel: 0,
          co: 0,
          h2s: 0,
          instrumento: 'Detector sintético',
        },
      }),
    },
    {
      label: 'encerramento da PT',
      method: 'post',
      path: (r) => `/pts/${r.pt}/finalize`,
      options: () => ({ body: { condicao_area: 'Limpa e liberada' } }),
    },
    {
      label: 'status da ARR',
      method: 'patch',
      path: (r) => `/arrs/${r.arr}/status`,
      options: () => ({ body: { status: 'analisada' } }),
    },
    {
      label: 'status do DID',
      method: 'patch',
      path: (r) => `/dids/${r.did}/status`,
      options: () => ({ body: { status: 'alinhado' } }),
    },
    {
      label: 'devolução de EPI',
      method: 'post',
      path: (r) => `/epi-assignments/${r.delivery}/return`,
      options: () => ({
        body: {
          motivo_devolucao: 'Troca por desgaste',
          assinatura_devolucao: {
            signature_data: SIGNATURE_DATA_URL,
            signature_type: 'drawn',
          },
        },
      }),
    },
  ];
}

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

const findRiskItem = (apr: string) =>
  privileged(async (client) => {
    const items = await client.query<{ id: string }>(
      'SELECT id FROM apr_risk_items WHERE apr_id = $1 LIMIT 1',
      [apr],
    );
    return items.rows[0].id;
  });

/**
 * Alguém manda formulários válidos em que só uma referência é de quem não lhe
 * pertence, e arquivos, assinaturas e mudanças válidos para documentos que não
 * são seus. Cada um vai também com os registros próprios, para a recusa só
 * poder vir daquela referência.
 */
describeFlows('Fluxos — referência cruzada entre empresas e obras', () => {
  const kit = useFlowKit('tenant-foreign-reference');
  const companyA: Records = {};
  const companyB: Records = {};
  const otherSite: Records = {};

  const fillCompany = async (
    actor: FlowActor,
    records: Records,
    key: 'tenantA' | 'tenantB',
  ) => {
    records.site = kit.tenant(key).siteId;
    records.technician = kit.user(Role.TST, key).id;
    records.worker = kit.user(Role.TRABALHADOR, key).id;
    await createCatalogs(actor, records);
    await createDocuments(actor, records);
    records.riskItem = await findRiskItem(records.apr);
    await kit.resetSecurityCounters();
  };

  /** A empresa A ganha uma segunda obra, com pessoas e documentos só dela. */
  const fillOtherSite = async () => {
    const { admin } = kit.actors;
    const create = async (path: string, body: Body) =>
      (
        await admin.post<{ id: string }>(path, {
          expect: 201,
          kind: 'setup',
          body,
        })
      ).body.id;
    const site = await create('/sites', {
      nome: 'Obra 2',
      endereco: 'Rua Sintética, 2',
    });
    const person = (role: Role) =>
      create('/users', {
        nome: 'Pessoa da Obra 2',
        cpf: syntheticCpf(30_270_000 + nextSequence()),
        identity_type: 'employee_signer',
        profile_id: kit.user(role).profileId,
        site_id: site,
        site_ids: [site],
      });
    Object.assign(otherSite, companyA, {
      site,
      technician: await person(Role.TST),
      worker: await person(Role.TRABALHADOR),
    });
    await createDocuments(admin, otherSite);
    otherSite.riskItem = await findRiskItem(otherSite.apr);
    await kit.resetSecurityCounters();
  };

  it('prepara os mesmos registros nas duas empresas e em outra obra da A', async () => {
    await fillCompany(kit.actors.admin, companyA, 'tenantA');
    await fillCompany(kit.actors.adminB, companyB, 'tenantB');
    await fillOtherSite();
  });

  describe.each([
    {
      who: 'administrador da empresa B contra a empresa A',
      actor: () => kit.actors.adminB,
      own: companyB,
      foreign: companyA,
      minimumAttempts: 90,
      withoutPermission: new Set<string>(),
    },
    {
      who: 'técnico da obra 1 contra a obra 2 da mesma empresa',
      actor: () => kit.actors.tst,
      own: companyA,
      foreign: otherSite,
      minimumAttempts: 60,
      withoutPermission: new Set([
        '/audits',
        'PDF final da auditoria',
        'dossiê da obra',
        'dossiê da pessoa',
      ]),
    },
  ])('$who', ({ actor, own, foreign, minimumAttempts, withoutPermission }) => {
    it('recusa cada formulário com uma referência alheia', async () => {
      const kindOf = new Map(
        Object.entries(own)
          .filter(([kind, id]) => foreign[kind] !== id)
          .map(([kind, id]) => [id, kind]),
      );
      const accepted: string[] = [];
      const brokenControls: string[] = [];
      let tested = 0;
      const attempt = async (
        method: 'post' | 'patch',
        path: string,
        body: Body,
      ) => {
        const { status } = await actor()[method](path, {
          expect: ANY_STATUS,
          kind: 'deny',
          body,
        });
        return status;
      };

      for (const [path, form] of Object.entries(documentForms)) {
        if (withoutPermission.has(path)) continue;
        await kit.resetSecurityCounters();
        const control = await attempt('post', path, form(own));
        if (control !== 201) brokenControls.push(`POST ${path}: ${control}`);

        for (const [field, value] of Object.entries(form(own))) {
          const mine: unknown = Array.isArray(value) ? value[0] : value;
          const kind = typeof mine === 'string' ? kindOf.get(mine) : undefined;
          if (!kind) continue;
          const forgedValues = Array.isArray(value)
            ? [[foreign[kind]], [mine, foreign[kind]]]
            : [foreign[kind]];
          for (const forged of forgedValues) {
            tested += 1;
            const status = await attempt('post', path, {
              ...form(own),
              [field]: forged,
            });
            const label = `POST ${path} ${field}`;
            if (status < 400 && !REPLACED_BY_SERVICE.has(label)) {
              accepted.push(label);
            }
          }
          if (EDIT_NOT_TESTED.has(path)) continue;
          const editPath = `${path}/${own[recordOf[path]]}`;
          tested += 1;
          if (
            (await attempt('patch', editPath, { [field]: forgedValues[0] })) <
            400
          ) {
            accepted.push(`PATCH ${path}/:id ${field}`);
          }
          const edit = await attempt('patch', editPath, { [field]: value });
          if (edit !== 200) {
            brokenControls.push(`PATCH ${path}/:id ${field}: ${edit}`);
          }
        }
      }

      expect(brokenControls).toEqual([]);
      expect(tested).toBeGreaterThanOrEqual(minimumAttempts);
      expect(accepted).toEqual([]);
    });

    it('recusa arquivos, assinaturas e mudanças em documentos alheios', async () => {
      const notRefused: string[] = [];
      for (const { label, method, path, options } of documentActions()) {
        if (withoutPermission.has(label)) continue;
        await kit.resetSecurityCounters();
        const send = (records: Records) =>
          actor()[method](path(records), {
            expect: ANY_STATUS,
            kind: 'deny',
            ...options(records),
          });
        const alien = await send(foreign);
        // O 404 mostra que o registro foi procurado só entre os de quem pede; o
        // mesmo pedido no registro próprio tem de passar desse ponto.
        const mine = await send(own);
        if (alien.status !== 404 || mine.status === 404) {
          notRefused.push(`${label}: ${alien.status} / próprio ${mine.status}`);
        }
      }
      expect(notRefused).toEqual([]);
    });
  });

  it('nenhuma linha da empresa B aponta para a empresa A', async () => {
    const companyAId = kit.tenant('tenantA').companyId;
    const companyBId = kit.tenant('tenantB').companyId;
    const idsOfA = [
      companyAId,
      ...Object.values(companyA),
      ...Object.values(otherSite),
    ].join('|');
    const idsOfB = Object.values(companyB).join('|');
    const crossed = await privileged(async (client) => {
      const tables = await client.query<{ name: string; tenant: boolean }>(`
        SELECT c.relname AS name, EXISTS (
                 SELECT 1 FROM pg_attribute a
                 WHERE a.attrelid = c.oid AND a.attname = 'company_id'
                   AND NOT a.attisdropped
               ) AS tenant
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND NOT c.relispartition`);
      const found: string[] = [];
      for (const { name, tenant } of tables.rows) {
        const owner = tenant
          ? `t.company_id = '${companyBId}'`
          : `t::text ~ '${idsOfB}'`;
        const rows = await client.query(
          `SELECT 1 FROM "${name}" t WHERE ${owner} AND t::text ~ '${idsOfA}'`,
        );
        if (rows.rowCount) found.push(`${name}: ${rows.rowCount}`);
      }
      return found;
    });
    expect(crossed).toEqual([]);
  });
});
