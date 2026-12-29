function normalizeLookupKey(value?: string | null): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const RESIDUAL_RISK_LABELS: Record<string, string> = {
  low: 'Baixo',
  baixo: 'Baixo',
  medium: 'Médio',
  medio: 'Médio',
  high: 'Alto',
  alto: 'Alto',
  critical: 'Crítico',
  critico: 'Crítico',
  aceitavel: 'Aceitável',
  atencao: 'Atenção',
  substancial: 'Substancial',
};

const APR_ACTIVITY_TYPE_LABELS: Record<string, string> = {
  trabalho_altura: 'Trabalho em Altura',
  eletrica: 'Serviços Elétricos',
  espaco_confinado: 'Espaço Confinado',
  icamento: 'Içamento de Cargas',
  manutencao_mecanica: 'Manutenção Mecânica',
  caldeiraria: 'Caldeiraria e Soldagem',
  mineracao: 'Mineração',
  outros: 'Outros / Atividade Genérica',
};

const CONTROL_HIERARCHY_LABELS: Record<string, string> = {
  eliminacao: 'Eliminação',
  substituicao: 'Substituição',
  epc: 'Controle de engenharia (EPC)',
  administrativo: 'Controle administrativo',
  epi: 'EPI',
  combinado: 'Combinado',
};

const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Administrador',
};

export function formatAprResidualRiskLabel(
  value?: string | number | null,
): string | null {
  if (value === undefined || value === null || value === '') return null;
  const raw = String(value).trim();
  if (!raw) return null;
  return RESIDUAL_RISK_LABELS[normalizeLookupKey(raw)] ?? raw;
}

export function formatAprActivityTypeLabel(
  value?: string | null,
): string | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;
  return APR_ACTIVITY_TYPE_LABELS[normalizeLookupKey(raw)] ?? raw;
}

export function formatAprControlHierarchyLabel(
  value?: string | null,
): string | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;
  return CONTROL_HIERARCHY_LABELS[normalizeLookupKey(raw)] ?? raw;
}

export function formatAprRoleLabel(value?: string | null): string {
  if (!value) return '-';
  const raw = value.trim();
  if (!raw) return '-';
  return ROLE_LABELS[normalizeLookupKey(raw)] ?? raw;
}
