import { Client } from 'pg';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import {
  PT_CHECKLIST_CATALOG,
  PT_CHECKLIST_FIELDS,
  type PtChecklistFieldName,
} from '../../src/modules/pts/pt-checklist-rules';
import {
  dateIn,
  describeFlows,
  type FlowActor,
  galleryPhotoFixture,
  isoIn,
  PDF_MINIMAL,
  SIGNATURE_DATA_URL,
  syntheticCpf,
  today,
  useFlowKit,
} from './flow-kit';

type Body = Record<string, unknown>;
type IdBody = { id: string };
/** The records one company owns, by kind. */
type Records = Record<string, string>;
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
/** The service replaces this field by the site of the source or the session. */
const REPLACED_BY_SERVICE = new Set(['POST /corrective-actions site_id']);

/**
 * Company B sends valid forms in which exactly one reference belongs to
 * company A, and valid files and signatures to the documents of company A.
 * Each form is also sent with company B's own records, so a refusal can only
 * come from that one reference. At the end, no row of company B may point to
 * company A.
 */
describeFlows('Fluxos — referência cruzada entre empresas', () => {
  const kit = useFlowKit('tenant-foreign-reference');
  const a: Records = {};
  const b: Records = {};
  let sequence = 0;

  const unique = (prefix: string) => {
    sequence += 1;
    return `${prefix}-REF-${String(sequence).padStart(4, '0')}`;
  };

  const riskItem = {
    atividade: 'Corte de chapa com esmerilhadeira',
    agente_ambiental: 'Ruído e partículas',
    condicao_perigosa: 'Disco sem proteção',
    fonte_circunstancia: 'Bancada de corte',
    lesao: 'Corte e lesão ocular',
    probabilidade: 2,
    severidade: 3,
    medidas_prevencao: 'Proteção do disco e óculos',
    responsavel: 'Técnico SST',
  };
  const ptChecklists = Object.fromEntries(
    PT_CHECKLIST_FIELDS.map((field: PtChecklistFieldName) => [
      field,
      PT_CHECKLIST_CATALOG[field].map((item) => ({
        id: item.id,
        pergunta: item.pergunta,
        ...(item.section ? { section: item.section } : {}),
        ...(item.secao ? { secao: item.secao } : {}),
        resposta:
          field === 'recomendacoes_gerais_checklist'
            ? 'Ciente'
            : item.kind === 'hazard' || item.requiresCategoryOnYes
              ? 'Não'
              : item.dependsOn
                ? 'Não aplicável'
                : 'Sim',
      })),
    ]),
  );

  const forms: Record<string, (records: Records) => Body> = {
    '/aprs': (r) => ({
      numero: unique('APR'),
      titulo: 'APR com referência cruzada',
      data_inicio: today(),
      data_fim: dateIn(2),
      site_id: r.site,
      elaborador_id: r.technician,
      activities: [r.activity],
      risks: [r.risk],
      epis: [r.epi],
      tools: [r.tool],
      machines: [r.machine],
      participants: [r.worker],
      auditado_por_id: r.technician,
      risk_items: [riskItem],
    }),
    '/pts': (r) => ({
      numero: unique('PT'),
      titulo: 'PT com referência cruzada',
      descricao: 'Manutenção em altura com dados sintéticos',
      data_hora_inicio: isoIn(0),
      data_hora_fim: isoIn(1),
      site_id: r.site,
      responsavel_id: r.technician,
      executantes: [r.worker],
      apr_id: r.apr,
      auditado_por_id: r.technician,
      trabalho_altura: true,
      probability: 2,
      severity: 2,
      exposure: 1,
      residual_risk: 'LOW',
      ...ptChecklists,
    }),
    '/dds': (r) => ({
      tema: unique('DDS'),
      conteudo: 'Ordem e limpeza da frente de trabalho',
      data: today(),
      site_id: r.site,
      facilitador_id: r.technician,
      participants: [r.worker],
    }),
    '/trainings': (r) => ({
      nome: unique('NR-35'),
      nr_codigo: 'NR-35',
      carga_horaria: 8,
      data_conclusao: dateIn(-10),
      data_vencimento: dateIn(300),
      user_id: r.worker,
      auditado_por_id: r.technician,
      responsavel_tecnico_id: r.technician,
    }),
    '/dids': (r) => ({
      titulo: unique('DID'),
      data: today(),
      atividade_principal: 'Montagem de estrutura metálica',
      atividades_planejadas: 'Içamento e fixação das vigas do mezanino',
      riscos_operacionais: 'Queda de material e trabalho em altura',
      controles_planejados: 'Isolamento da área e uso de cinto paraquedista',
      site_id: r.site,
      responsavel_id: r.technician,
      participants: [r.worker],
    }),
    '/arrs': (r) => ({
      titulo: unique('ARR'),
      data: today(),
      atividade_principal: 'Esmerilhamento de chapas',
      condicao_observada: 'Projeção de partículas na bancada',
      risco_identificado: 'Lesão ocular por partículas',
      nivel_risco: 'medio',
      probabilidade: 'media',
      severidade: 'moderada',
      controles_imediatos: 'Anteparo e óculos de proteção',
      site_id: r.site,
      responsavel_id: r.technician,
      participants: [r.worker],
    }),
    '/rdos': (r) => {
      sequence += 1;
      return {
        data: dateIn(-sequence),
        site_id: r.site,
        responsavel_id: r.technician,
      };
    },
    '/cats': (r) => ({
      data_ocorrencia: new Date().toISOString(),
      descricao: unique('CAT'),
      tipo: 'tipico',
      gravidade: 'leve',
      site_id: r.site,
      worker_id: r.worker,
    }),
    '/checklists': (r) => ({
      titulo: unique('Checklist'),
      data: today(),
      site_id: r.site,
      inspetor_id: r.technician,
      auditado_por_id: r.technician,
      is_modelo: false,
      itens: [
        {
          item: 'Guarda-corpo instalado em todos os níveis',
          tipo_resposta: 'sim_nao_na',
          obrigatorio: true,
          peso: 1,
          status: 'sim',
        },
      ],
    }),
    '/nonconformities': (r) => ({
      codigo_nc: unique('NC'),
      tipo: 'Operacional',
      data_identificacao: today(),
      local_setor_area: 'Linha de prensas',
      atividade_envolvida: 'Operação de prensa',
      responsavel_area: 'Supervisor de turno',
      auditor_responsavel: 'Técnico SST',
      descricao: 'Proteção móvel removida da prensa',
      evidencia_observada: 'Prensa operando sem enclausuramento',
      condicao_insegura: 'Zona de prensagem exposta',
      requisito_nr: 'NR-12',
      requisito_item: '12.38',
      risco_perigo: 'Esmagamento',
      risco_associado: 'Amputação',
      risco_nivel: 'Alto',
      status: 'ABERTA',
      site_id: r.site,
      checklist_id: r.checklist,
    }),
    '/audits': (r) => ({
      titulo: unique('Auditoria'),
      data_auditoria: today(),
      tipo_auditoria: 'Interna',
      site_id: r.site,
      auditor_id: r.technician,
      objetivo: 'Verificar proteções de máquinas',
    }),
    '/corrective-actions': (r) => ({
      title: unique('Ação'),
      description: 'Instalar placas fotoluminescentes',
      site_id: r.site,
      responsible_user_id: r.technician,
      due_date: dateIn(7),
      priority: 'high',
      source_type: 'nonconformity',
      source_id: r.nonconformity,
    }),
    '/medical-exams': (r) => ({
      tipo_exame: 'periodico',
      resultado: 'apto',
      data_realizacao: today(),
      data_vencimento: dateIn(365),
      user_id: r.worker,
      auditado_por_id: r.technician,
      medico_responsavel: 'Dra. Sintética',
      crm_medico: '000000-MG',
    }),
    '/service-orders': (r) => ({
      titulo: unique('OS'),
      descricao_atividades: 'Soldagem de suportes de tubulação',
      data_emissao: today(),
      site_id: r.site,
      responsavel_id: r.technician,
    }),
    '/expenses/reports': (r) => ({
      period_start: dateIn(-7),
      period_end: today(),
      site_id: r.site,
      responsible_id: r.technician,
    }),
    '/epi-assignments': (r) => ({
      epi_id: r.epi,
      user_id: r.worker,
      site_id: r.site,
      quantidade: 1,
      assinatura_entrega: {
        signature_data: SIGNATURE_DATA_URL,
        signature_type: 'drawn',
      },
    }),
    '/users': (r) => {
      sequence += 1;
      return {
        nome: 'Pessoa Sintética',
        cpf: syntheticCpf(20_270_000 + sequence),
        identity_type: 'employee_signer',
        profile_id: kit.user(Role.TRABALHADOR, 'tenantB').profileId,
        site_id: r.site,
        site_ids: [r.site],
      };
    },
  };
  /** The record of each form, used to edit it and to send files to it. */
  const recordOf: Record<string, string> = {
    '/aprs': 'apr',
    '/pts': 'pt',
    '/dds': 'dds',
    '/trainings': 'training',
    '/dids': 'did',
    '/arrs': 'arr',
    '/rdos': 'rdo',
    '/cats': 'cat',
    '/checklists': 'checklist',
    '/nonconformities': 'nonconformity',
    '/audits': 'audit',
    '/corrective-actions': 'action',
    '/medical-exams': 'exam',
    '/service-orders': 'order',
    '/expenses/reports': 'expense',
    '/epi-assignments': 'delivery',
  };
  /** Routes whose edit needs the whole form or does not exist. */
  const EDIT_NOT_TESTED = new Set(['/audits', '/epi-assignments', '/users']);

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

  const fillCompany = async (
    actor: FlowActor,
    records: Records,
    key: 'tenantA' | 'tenantB',
  ) => {
    const create = async (path: string, body: Body) =>
      (await actor.post<IdBody>(path, { expect: 201, kind: 'setup', body }))
        .body.id;
    records.site = kit.tenant(key).siteId;
    records.technician = kit.user(Role.TST, key).id;
    records.worker = kit.user(Role.TRABALHADOR, key).id;
    records.risk = await create('/risks', {
      nome: unique('Risco'),
      categoria: 'Acidente',
      medidas_controle: 'Controle sintético',
    });
    records.epi = await create('/epis', { nome: unique('EPI'), ca: '99812' });
    records.tool = await create('/tools', { nome: unique('Ferramenta') });
    records.machine = await create('/machines', { nome: unique('Máquina') });
    records.activity = await create('/activities', {
      nome: unique('Atividade'),
    });
    for (const [path, name] of Object.entries(recordOf)) {
      records[name] = await create(path, forms[path](records));
    }
    records.riskItem = await privileged(async (client) => {
      const items = await client.query<IdBody>(
        'SELECT id FROM apr_risk_items WHERE apr_id = $1 LIMIT 1',
        [records.apr],
      );
      return items.rows[0].id;
    });
    await kit.resetSecurityCounters();
  };

  it('prepara os mesmos registros nas duas empresas', async () => {
    await fillCompany(kit.actors.admin, a, 'tenantA');
    await fillCompany(kit.actors.adminB, b, 'tenantB');
  });

  it('recusa cada formulário que aponta para um registro da outra empresa', async () => {
    const kindOf = new Map(Object.entries(b).map(([kind, id]) => [id, kind]));
    const accepted: string[] = [];
    const brokenControls: string[] = [];
    let tested = 0;
    const attempt = async (
      method: 'post' | 'patch',
      path: string,
      body: Body,
    ) => {
      const { status } = await kit.actors.adminB[method](path, {
        expect: ANY_STATUS,
        kind: 'deny',
        body,
      });
      return status;
    };

    for (const [path, form] of Object.entries(forms)) {
      await kit.resetSecurityCounters();
      const control = await attempt('post', path, form(b));
      if (control !== 201) brokenControls.push(`POST ${path}: ${control}`);

      for (const [field, value] of Object.entries(form(b))) {
        const own: unknown = Array.isArray(value) ? value[0] : value;
        const kind = typeof own === 'string' ? kindOf.get(own) : undefined;
        if (!kind) continue;
        const foreign = a[kind];
        const values = Array.isArray(value)
          ? [[foreign], [own, foreign]]
          : [foreign];
        for (const forged of values) {
          tested += 1;
          const status = await attempt('post', path, {
            ...form(b),
            [field]: forged,
          });
          const label = `POST ${path} ${field}`;
          if (status < 400 && !REPLACED_BY_SERVICE.has(label)) {
            accepted.push(label);
          }
        }
        if (EDIT_NOT_TESTED.has(path) || path === '/corrective-actions') {
          continue;
        }
        const editPath = `${path}/${b[recordOf[path]]}`;
        tested += 1;
        if ((await attempt('patch', editPath, { [field]: values[0] })) < 400) {
          accepted.push(`PATCH ${path}/:id ${field}`);
        }
        const edit = await attempt('patch', editPath, { [field]: value });
        if (edit !== 200) {
          brokenControls.push(`PATCH ${path}/:id ${field}: ${edit}`);
        }
      }
    }

    expect(brokenControls).toEqual([]);
    expect(tested).toBeGreaterThanOrEqual(90);
    expect(accepted).toEqual([]);
  });

  it('recusa arquivos, assinaturas e mudanças nos documentos da outra empresa', async () => {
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
    const attempts: Attempt[] = [
      upload(
        'evidência de risco da APR',
        (r) => `/aprs/${r.apr}/risk-items/${r.riskItem}/evidence`,
        photo,
      ),
      upload('arquivo da auditoria', (r) => `/audits/${r.audit}/file`, pdf),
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

    const notRefused: string[] = [];
    for (const { label, method, path, options } of attempts) {
      await kit.resetSecurityCounters();
      const send = (records: Records) =>
        kit.actors.adminB[method](path(records), {
          expect: ANY_STATUS,
          kind: 'deny',
          ...options(records),
        });
      const foreign = await send(a);
      // A 404 proves the record was looked up in company B only; the same
      // request on B's own record must get past that point.
      const own = await send(b);
      if (foreign.status !== 404 || own.status === 404) {
        notRefused.push(`${label}: ${foreign.status} / própria ${own.status}`);
      }
    }
    expect(notRefused).toEqual([]);
  });

  it('nenhuma linha da empresa B aponta para a empresa A', async () => {
    const companyA = kit.tenant('tenantA').companyId;
    const companyB = kit.tenant('tenantB').companyId;
    const idsOfA = [companyA, ...Object.values(a)].join('|');
    const idsOfB = Object.values(b).join('|');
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
          ? `t.company_id = '${companyB}'`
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
