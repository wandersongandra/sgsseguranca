export type PtFocusTarget =
  | 'basic-info'
  | 'risk-analysis'
  | 'checklists'
  | 'team';

export type PtBlockerFocusKey =
  | 'company'
  | 'site'
  | 'responsavel'
  | 'title'
  | 'risk_types'
  | 'rapid_risk'
  | 'unanswered_checklist'
  | 'adverse_checklist'
  | 'checklist_question'
  | 'executantes'
  | 'pending_signatures'
  | 'expired_training'
  | 'critical_risk_evidence'
  | 'nr33';

export const PT_BLOCKER_KEY_TO_FOCUS: Record<PtBlockerFocusKey, PtFocusTarget> = {
  company: 'basic-info',
  site: 'basic-info',
  responsavel: 'basic-info',
  title: 'basic-info',
  risk_types: 'risk-analysis',
  rapid_risk: 'risk-analysis',
  unanswered_checklist: 'checklists',
  adverse_checklist: 'checklists',
  checklist_question: 'checklists',
  executantes: 'team',
  pending_signatures: 'team',
  expired_training: 'team',
  critical_risk_evidence: 'risk-analysis',
  nr33: 'checklists',
};

const PT_FOCUS_TARGETS: readonly PtFocusTarget[] = [
  'basic-info',
  'risk-analysis',
  'checklists',
  'team',
];

export function isPtFocusTarget(value: string | null): value is PtFocusTarget {
  return value !== null && PT_FOCUS_TARGETS.includes(value as PtFocusTarget);
}

const TEAM_PATTERNS = [
  'executante',
  'assinatura',
  'aso',
  'treinamento',
  'trabalhador',
] as const;
const CHECKLIST_PATTERNS = [
  'checklist',
  'resposta',
  'ancoragem',
  'linha de vida',
  'nr-10',
  'nr-33',
  'espaco confinado',
  'escavacao',
  'trabalho em altura',
  'trabalho eletrico',
  'trabalho a quente',
  'recomendacoes gerais',
] as const;
const RISK_PATTERNS = [
  'risco',
  'evidencia',
  'controle',
  'acoes corretivas',
  'analise',
] as const;

export function inferPtFocusTarget(reasonOrKey: string): PtFocusTarget {
  const raw = String(reasonOrKey || '').trim();
  if (isPtFocusTarget(raw)) {
    return raw;
  }
  if (raw in PT_BLOCKER_KEY_TO_FOCUS) {
    return PT_BLOCKER_KEY_TO_FOCUS[raw as PtBlockerFocusKey];
  }

  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (
    ['empresa', 'obra', 'site', 'responsavel', 'titulo'].some((token) =>
      normalized.includes(token),
    )
  ) {
    return 'basic-info';
  }
  if (TEAM_PATTERNS.some((token) => normalized.includes(token))) {
    return 'team';
  }
  if (
    normalized.includes('analise de risco') ||
    normalized.includes('analise rapida')
  ) {
    return 'risk-analysis';
  }
  if (CHECKLIST_PATTERNS.some((token) => normalized.includes(token))) {
    return 'checklists';
  }
  if (RISK_PATTERNS.some((token) => normalized.includes(token))) {
    return 'risk-analysis';
  }

  return 'basic-info';
}

export function buildPtEditFocusHref(
  id: string,
  reasonOrKey: string,
  explicitTarget?: PtFocusTarget,
) {
  const focus = explicitTarget ?? inferPtFocusTarget(reasonOrKey);
  return `/dashboard/pts/edit/${id}?focus=${focus}`;
}

export function getPtFocusLabel(target: PtFocusTarget) {
  switch (target) {
    case 'basic-info':
      return 'Dados básicos da PT';
    case 'risk-analysis':
      return 'Análise de risco e controles';
    case 'checklists':
      return 'Checklists críticos';
    case 'team':
      return 'Equipe, assinaturas e liberação';
    default:
      return 'Seção da PT';
  }
}
