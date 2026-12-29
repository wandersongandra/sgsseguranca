import { z } from 'zod';
import {
  PT_CHECKLIST_CATALOG,
  classifyPtChecklistItem,
  findPtQuestionDefinition,
  isPtQuestionRequired,
  normalizePtAnswerText,
  type PtChecklistFieldName,
  type PtChecklistItemLike,
} from '@/lib/pt-checklist-rules';

export function formatLocalDateTimeInput(date: Date): string {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

// =================================================================
// TIPOS E INTERFACES
// =================================================================

type HeightChecklistAnswer = 'Sim' | 'Não' | 'Não aplicável';
type GeneralRecommendationAnswer = 'Ciente' | 'Não';
type RapidRiskChecklistAnswer = 'Sim' | 'Não' | 'Não aplicável';

interface ChecklistQuestion {
  id: string;
  pergunta: string;
  allowNA?: boolean;
  optional?: boolean;
}

interface ConfinedSpaceChecklistQuestion extends ChecklistQuestion {
  section: string;
}

interface ExcavationChecklistQuestion extends ChecklistQuestion {
  section: string;
}

interface RapidRiskChecklistQuestion {
  id: string;
  pergunta: string;
  secao: 'basica' | 'adicional';
  allowNA?: boolean;
}

// =================================================================
// DADOS DAS PERGUNTAS DOS CHECKLISTS (SINCRONIZADO COM O SERVIDOR)
// =================================================================

export const alturaQuestions: ChecklistQuestion[] =
  PT_CHECKLIST_CATALOG.trabalho_altura_checklist.map((q) => ({
    id: q.id,
    pergunta: q.pergunta,
    ...(q.allowNA ? { allowNA: true } : {}),
    ...(q.optional ? { optional: true } : {}),
  }));

export const eletricoQuestions: ChecklistQuestion[] =
  PT_CHECKLIST_CATALOG.trabalho_eletrico_checklist.map((q) => ({
    id: q.id,
    pergunta: q.pergunta,
    ...(q.allowNA ? { allowNA: true } : {}),
    ...(q.optional ? { optional: true } : {}),
  }));

export const quenteQuestions: ChecklistQuestion[] =
  PT_CHECKLIST_CATALOG.trabalho_quente_checklist.map((q) => ({
    id: q.id,
    pergunta: q.pergunta,
    ...(q.allowNA ? { allowNA: true } : {}),
    ...(q.optional ? { optional: true } : {}),
  }));

export const confinadoQuestions: ConfinedSpaceChecklistQuestion[] =
  PT_CHECKLIST_CATALOG.trabalho_espaco_confinado_checklist.map((q) => ({
    id: q.id,
    section: q.section || '',
    pergunta: q.pergunta,
    ...(q.allowNA ? { allowNA: true } : {}),
    ...(q.optional ? { optional: true } : {}),
  }));

export const escavacaoQuestions: ExcavationChecklistQuestion[] =
  PT_CHECKLIST_CATALOG.trabalho_escavacao_checklist.map((q) => ({
    id: q.id,
    section: q.section || '',
    pergunta: q.pergunta,
    ...(q.allowNA ? { allowNA: true } : {}),
    ...(q.optional ? { optional: true } : {}),
  }));

export const recomendacoesQuestions: ChecklistQuestion[] =
  PT_CHECKLIST_CATALOG.recomendacoes_gerais_checklist.map((q) => ({
    id: q.id,
    pergunta: q.pergunta,
  }));

export const riscoRapidoQuestions: RapidRiskChecklistQuestion[] =
  PT_CHECKLIST_CATALOG.analise_risco_rapida_checklist.map((q) => ({
    id: q.id,
    secao: q.secao || 'basica',
    pergunta: q.pergunta,
    ...(q.allowNA ? { allowNA: true } : {}),
  }));

// =================================================================
// DADOS INICIAIS DOS CHECKLISTS
// =================================================================

export const initialChecklists = {
  analise_risco_rapida_checklist: riscoRapidoQuestions.map((item) => ({
    id: item.id,
    pergunta: item.pergunta,
    secao: item.secao,
    resposta: undefined as RapidRiskChecklistAnswer | undefined,
    justificativa: '',
  })),
  recomendacoes_gerais_checklist: recomendacoesQuestions.map((item) => ({
    id: item.id,
    pergunta: item.pergunta,
    resposta: undefined as GeneralRecommendationAnswer | undefined,
    justificativa: '',
  })),
  trabalho_altura_checklist: alturaQuestions.map((item) => ({
    id: item.id,
    pergunta: item.pergunta,
    resposta: undefined as HeightChecklistAnswer | undefined,
    justificativa: '',
    anexo_nome: '',
  })),
  trabalho_eletrico_checklist: eletricoQuestions.map((item) => ({
    id: item.id,
    pergunta: item.pergunta,
    resposta: undefined as HeightChecklistAnswer | undefined,
    justificativa: '',
    anexo_nome: '',
  })),
  trabalho_quente_checklist: quenteQuestions.map((item) => ({
    id: item.id,
    pergunta: item.pergunta,
    resposta: undefined as HeightChecklistAnswer | undefined,
    justificativa: '',
    anexo_nome: '',
  })),
  trabalho_espaco_confinado_checklist: confinadoQuestions.map((item) => ({
    id: item.id,
    pergunta: item.pergunta,
    section: item.section,
    resposta: undefined as HeightChecklistAnswer | undefined,
    justificativa: '',
    anexo_nome: '',
  })),
  trabalho_escavacao_checklist: escavacaoQuestions.map((item) => ({
    id: item.id,
    pergunta: item.pergunta,
    section: item.section,
    resposta: undefined as HeightChecklistAnswer | undefined,
    justificativa: '',
    anexo_nome: '',
  })),
};

// =================================================================
// SCHEMA DE VALIDAÇÃO (ZOD)
// =================================================================

const ptChecklistItemSchema = z.object({
  id: z.string().max(100),
  pergunta: z.string().max(2000),
  resposta: z.enum(['Sim', 'Não', 'Não aplicável']).optional(),
  justificativa: z.string().max(2000).optional(),
  anexo_nome: z.string().max(255).optional(),
  anexo_ref: z.string().max(10_000).optional(),
});

const ptChecklistItemWithSectionSchema = ptChecklistItemSchema.extend({
  section: z.string().max(100).optional(),
});

const ptRecommendationChecklistItemSchema = z.object({
  id: z.string().max(100),
  pergunta: z.string().max(2000),
  resposta: z.enum(['Ciente', 'Não']).optional(),
  justificativa: z.string().max(2000).optional(),
});

const ptRapidRiskChecklistItemSchema = z.object({
  id: z.string().max(100),
  pergunta: z.string().max(2000),
  secao: z.enum(['basica', 'adicional']),
  resposta: z.enum(['Sim', 'Não', 'Não aplicável']).optional(),
  justificativa: z.string().max(2000).optional(),
});

function isNotApplicableReasonMissing(
  item: PtChecklistItemLike,
  def: ReturnType<typeof findPtQuestionDefinition>,
  itemsById: Map<string, PtChecklistItemLike>,
): boolean {
  if (normalizePtAnswerText(item.resposta) !== 'nao aplicavel') return false;
  if (def?.kind === 'informative') return false;
  if (
    def?.dependsOn &&
    normalizePtAnswerText(itemsById.get(def.dependsOn.questionId)?.resposta) ===
      normalizePtAnswerText(def.dependsOn.notApplicableWhenAnswer)
  ) {
    return false;
  }
  return !item.justificativa?.trim();
}

function validateSpecialNaAnswer(
  field: PtChecklistFieldName,
  item: PtChecklistItemLike,
  index: number,
  def: ReturnType<typeof findPtQuestionDefinition>,
  itemsById: Map<string, PtChecklistItemLike>,
  ctx: z.RefinementCtx,
): boolean {
  if (normalizePtAnswerText(item.resposta) !== 'nao aplicavel') return false;

  if (field === 'analise_risco_rapida_checklist' && !def?.allowNA) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Este item não permite "Não aplicável".',
      path: [field, index, 'resposta'],
    });
    return true;
  }

  if (
    def?.dependsOn &&
    normalizePtAnswerText(itemsById.get(def.dependsOn.questionId)?.resposta) ===
      normalizePtAnswerText(def.dependsOn.requiredWhenAnswer)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Este item ${def.dependsOn.notApplicableBlockedReason}`,
      path: [field, index, 'resposta'],
    });
    return true;
  }

  return false;
}

function validateChecklistItemForForm(
  field: PtChecklistFieldName,
  item: PtChecklistItemLike,
  index: number,
  itemsById: Map<string, PtChecklistItemLike>,
  data: Record<string, unknown>,
  ctx: z.RefinementCtx,
): void {
  const def = findPtQuestionDefinition(field, item.id);
  const required = isPtQuestionRequired(field, def, itemsById);

  if (!item.resposta) {
    if (required) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Selecione uma resposta.',
        path: [field, index, 'resposta'],
      });
    }
    return;
  }

  if (validateSpecialNaAnswer(field, item, index, def, itemsById, ctx)) {
    return;
  }

  const evaluation = classifyPtChecklistItem(field, item, {
    pt: data,
    itemsById,
    allowUnknownAsControl: true,
  });

  if (
    normalizePtAnswerText(item.resposta) === 'sim' &&
    evaluation.requiresControlMeasure &&
    !item.justificativa?.trim()
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Informe ${evaluation.controlMeasureLabel || 'a medida de controle'} para esta resposta.`,
      path: [field, index, 'justificativa'],
    });
  }

  if (isNotApplicableReasonMissing(item, def, itemsById)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Informe o motivo para "Não aplicável".',
      path: [field, index, 'justificativa'],
    });
  }
}

function validateChecklistArrayForForm(
  field: PtChecklistFieldName,
  items: PtChecklistItemLike[],
  data: Record<string, unknown>,
  ctx: z.RefinementCtx,
): void {
  const itemsById = new Map<string, PtChecklistItemLike>();
  for (const item of items) {
    if (item.id) itemsById.set(item.id, item);
  }

  items.forEach((item, index) =>
    validateChecklistItemForForm(field, item, index, itemsById, data, ctx),
  );
}

function getTodaySaoPauloDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function validatePetFieldsForForm(
  data: {
    espaco_confinado: boolean;
    identificacao_espaco_confinado?: string;
    objetivo_entrada?: string;
    contato_emergencia?: string;
    plano_resgate?: string;
    executantes?: string[];
    supervisores_entrada?: string[];
    vigias?: string[];
    medicoes_atmosfericas?: Array<{
      tipo?: 'inicial' | 'durante';
      calibracao_valida_ate?: string | null;
      registrado_em?: string | null;
    }>;
  },
  ctx: z.RefinementCtx,
): void {
  if (!data.espaco_confinado) {
    return;
  }
  const requiredStrings: Array<[string | undefined, string, string]> = [
    [
      data.identificacao_espaco_confinado,
      'identificacao_espaco_confinado',
      'Informe a identificação do espaço confinado (NR-33).',
    ],
    [
      data.objetivo_entrada,
      'objetivo_entrada',
      'Informe o objetivo da entrada no espaço confinado (NR-33).',
    ],
    [
      data.contato_emergencia,
      'contato_emergencia',
      'Informe o contato de emergência (obrigatório para PET NR-33).',
    ],
    [
      data.plano_resgate,
      'plano_resgate',
      'Descreva o plano de resgate (obrigatório para PET NR-33).',
    ],
  ];
  for (const [value, path, message] of requiredStrings) {
    if (!value?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [path] });
    }
  }
  if (!data.supervisores_entrada?.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Selecione ao menos um supervisor de entrada para a PET (NR-33).',
      path: ['supervisores_entrada'],
    });
  }
  if (!data.vigias?.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Selecione ao menos um vigia para a PET (NR-33).',
      path: ['vigias'],
    });
  }
  const executanteSet = new Set(data.executantes ?? []);
  if ((data.vigias ?? []).some((id) => executanteSet.has(id))) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'Um vigia não pode atuar simultaneamente como executante autorizado na PET (NR-33).',
      path: ['vigias'],
    });
  }

  validateNewPetReadingsForForm(data.medicoes_atmosfericas ?? [], ctx);
}

function validateNewPetReadingsForForm(
  readings: Array<{
    tipo?: 'inicial' | 'durante';
    calibracao_valida_ate?: string | null;
    registrado_em?: string | null;
  }>,
  ctx: z.RefinementCtx,
): void {
  const todayKey = getTodaySaoPauloDateKey();
  readings.forEach((reading, index) => {
    if (reading.registrado_em) return;
    if (!reading.tipo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Selecione o tipo da medição',
        path: ['medicoes_atmosfericas', index, 'tipo'],
      });
    }
    const calib = reading.calibracao_valida_ate?.trim() || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(calib) || calib < todayKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Calibração vencida ou inválida',
        path: ['medicoes_atmosfericas', index, 'calibracao_valida_ate'],
      });
    }
  });
}

export const ptSchema = z
  .object({
    numero: z
      .string()
      .min(1, 'O número é obrigatório')
      .max(80, 'O número deve ter no máximo 80 caracteres'),
    titulo: z
      .string()
      .min(5, 'O título deve ter pelo menos 5 caracteres')
      .max(200, 'O título deve ter no máximo 200 caracteres'),
    descricao: z.string().max(5000, 'A descrição deve ter no máximo 5000 caracteres').optional(),
    data_hora_inicio: z.string(),
    data_hora_fim: z.string(),
    status: z.enum(['Pendente', 'Aprovada', 'Cancelada', 'Encerrada', 'Expirada']),
    company_id: z.string().min(1, 'Selecione uma empresa'),
    site_id: z.string().min(1, 'Selecione um site'),
    apr_id: z.string().optional(),
    responsavel_id: z.string().min(1, 'Selecione um responsável'),
    trabalho_altura: z.boolean(),
    espaco_confinado: z.boolean(),
    trabalho_quente: z.boolean(),
    eletricidade: z.boolean(),
    escavacao: z.boolean(),
    analise_risco_rapida_checklist: z.array(ptRapidRiskChecklistItemSchema),
    analise_risco_rapida_observacoes: z
      .string()
      .max(5000, 'As observações devem ter no máximo 5000 caracteres')
      .optional(),
    recomendacoes_gerais_checklist: z.array(ptRecommendationChecklistItemSchema),
    trabalho_altura_checklist: z.array(ptChecklistItemSchema),
    trabalho_eletrico_checklist: z.array(ptChecklistItemSchema),
    trabalho_quente_checklist: z.array(ptChecklistItemSchema),
    trabalho_espaco_confinado_checklist: z.array(ptChecklistItemWithSectionSchema),
    trabalho_escavacao_checklist: z.array(ptChecklistItemWithSectionSchema),
    executantes: z
      .array(z.string())
      .min(1, 'Selecione pelo menos um executante')
      .max(200, 'Máximo de 200 executantes'),
    supervisores_entrada: z.array(z.string()).max(50).optional(),
    vigias: z.array(z.string()).max(50).optional(),
    identificacao_espaco_confinado: z.string().max(500).optional(),
    objetivo_entrada: z.string().max(1000).optional(),
    auditado_por_id: z.string().optional(),
    data_auditoria: z.string().optional(),
    resultado_auditoria: z.string().max(200).optional(),
    notas_auditoria: z.string().max(2000).optional(),
    contato_emergencia: z.string().max(200).optional(),
    plano_resgate: z.string().max(2000).optional(),
    ponto_encontro: z.string().max(300).optional(),
    vigia_user_id: z.string().optional(),
    vigia_nome: z.string().max(200).optional(),
    epis_obrigatorios: z.array(z.string().min(1).max(120)).max(50).optional(),
    medicoes_atmosfericas: z
      .array(
        z.object({
          id: z.string(),
          tipo: z.enum(['inicial', 'durante']).optional(),
          hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida (HH:mm)'),
          oxigenio: z
            .number({ message: 'Informe o valor de O2' })
            .min(0, 'O2 mínimo 0%')
            .max(25, 'O2 máximo 25%'),
          inflamaveis_lel: z
            .number({ message: 'Informe o LEL' })
            .min(0, 'LEL mínimo 0%')
            .max(100, 'LEL máximo 100%'),
          co: z
            .number({ message: 'Informe o CO' })
            .min(0, 'CO mínimo 0 ppm')
            .max(1000, 'CO máximo 1000 ppm'),
          h2s: z
            .number({ message: 'Informe o H2S' })
            .min(0, 'H2S mínimo 0 ppm')
            .max(500, 'H2S máximo 500 ppm'),
          instrumento: z.string().min(1, 'Informe o instrumento').max(120),
          calibracao_valida_ate: z.string().optional().nullable(),
          medido_por_id: z.string().optional().nullable(),
          registrado_em: z.string().optional().nullable(),
          responsavel: z.string().max(200).optional(),
        }),
      )
      .max(50)
      .optional(),
  })
  .superRefine((data, ctx) => {
    validatePetFieldsForForm(data, ctx);

    validateChecklistArrayForForm(
      'analise_risco_rapida_checklist',
      data.analise_risco_rapida_checklist,
      data,
      ctx,
    );
    validateChecklistArrayForForm(
      'recomendacoes_gerais_checklist',
      data.recomendacoes_gerais_checklist,
      data,
      ctx,
    );

    if (data.trabalho_altura) {
      validateChecklistArrayForForm(
        'trabalho_altura_checklist',
        data.trabalho_altura_checklist,
        data,
        ctx,
      );
    }
    if (data.eletricidade) {
      validateChecklistArrayForForm(
        'trabalho_eletrico_checklist',
        data.trabalho_eletrico_checklist,
        data,
        ctx,
      );
    }
    if (data.trabalho_quente) {
      validateChecklistArrayForForm(
        'trabalho_quente_checklist',
        data.trabalho_quente_checklist,
        data,
        ctx,
      );
    }
    if (data.espaco_confinado) {
      validateChecklistArrayForForm(
        'trabalho_espaco_confinado_checklist',
        data.trabalho_espaco_confinado_checklist,
        data,
        ctx,
      );
    }
    if (data.escavacao) {
      validateChecklistArrayForForm(
        'trabalho_escavacao_checklist',
        data.trabalho_escavacao_checklist,
        data,
        ctx,
      );
    }
  });

export type PtFormData = z.infer<typeof ptSchema>;
