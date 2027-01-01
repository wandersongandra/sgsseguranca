/**
 * Um formulário válido de cada módulo. As referências a pessoas, obra,
 * catálogos e documentos vêm de `records`, para o teste trocar uma delas.
 */
import {
  PT_CHECKLIST_CATALOG,
  PT_CHECKLIST_FIELDS,
  type PtChecklistFieldName,
} from '../../src/modules/pts/pt-checklist-rules';
import {
  dateIn,
  type FlowActor,
  isoIn,
  SIGNATURE_DATA_URL,
  today,
} from './flow-kit';

export type Body = Record<string, unknown>;
/** Ids dos registros, pelo tipo: `site`, `worker`, `apr`... */
export type Records = Record<string, string>;

let sequence = 0;
export const nextSequence = () => (sequence += 1);
const unique = (prefix: string) =>
  `${prefix}-REF-${String(nextSequence()).padStart(4, '0')}`;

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

export const documentForms: Record<string, (records: Records) => Body> = {
  '/aprs': (r) => ({
    numero: unique('APR'),
    titulo: 'APR com referências',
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
    titulo: 'PT com referências',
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
  '/rdos': (r) => ({
    data: dateIn(-nextSequence()),
    site_id: r.site,
    responsavel_id: r.technician,
  }),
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
};

/** Nome do registro de cada formulário, na ordem em que um depende do outro. */
export const recordOf: Record<string, string> = {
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

const create = async (actor: FlowActor, path: string, body: Body) =>
  (
    await actor.post<{ id: string }>(path, {
      expect: 201,
      kind: 'setup',
      body,
    })
  ).body.id;

/** Cria os catálogos da empresa, que não pertencem a uma obra. */
export async function createCatalogs(
  actor: FlowActor,
  records: Records,
): Promise<void> {
  records.risk = await create(actor, '/risks', {
    nome: unique('Risco'),
    categoria: 'Acidente',
    medidas_controle: 'Controle sintético',
  });
  records.epi = await create(actor, '/epis', {
    nome: unique('EPI'),
    ca: '99812',
  });
  records.tool = await create(actor, '/tools', { nome: unique('Ferramenta') });
  records.machine = await create(actor, '/machines', {
    nome: unique('Máquina'),
  });
  records.activity = await create(actor, '/activities', {
    nome: unique('Atividade'),
  });
}

/** Cria um documento de cada módulo com a obra e as pessoas de `records`. */
export async function createDocuments(
  actor: FlowActor,
  records: Records,
): Promise<void> {
  for (const [path, name] of Object.entries(recordOf)) {
    records[name] = await create(actor, path, documentForms[path](records));
  }
}
