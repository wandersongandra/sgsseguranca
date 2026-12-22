// APR, ARR e PT: a análise de risco e a permissão de trabalho em altura ficam
// arquivadas por 5 anos, no mínimo (NR-35, 35.3.1 "j"). Nenhuma NR fixa prazo
// para DDS e DID.
export const DEFAULT_RETENTION_DAYS = {
  apr: 1825, // 5 anos
  dds: 730, // 2 anos
  did: 730, // 2 anos
  arr: 1825, // 5 anos
  pt: 1825, // 5 anos
  fallback: 1825, // padrão para módulos sem regra dedicada
} as const;

export type TenantRetentionPolicyColumn =
  'retention_days_apr' | 'retention_days_dds' | 'retention_days_pts';

export function resolveRetentionColumnForModule(
  moduleName: string,
): TenantRetentionPolicyColumn | null {
  switch (moduleName) {
    case 'apr':
      return 'retention_days_apr';
    case 'dds':
      return 'retention_days_dds';
    case 'pt':
      return 'retention_days_pts';
    default:
      return null;
  }
}

export function resolveDefaultRetentionDaysForModule(
  moduleName: string,
): number {
  switch (moduleName) {
    case 'apr':
      return DEFAULT_RETENTION_DAYS.apr;
    case 'dds':
      return DEFAULT_RETENTION_DAYS.dds;
    case 'did':
      return DEFAULT_RETENTION_DAYS.did;
    case 'arr':
      return DEFAULT_RETENTION_DAYS.arr;
    case 'pt':
      return DEFAULT_RETENTION_DAYS.pt;
    default:
      return DEFAULT_RETENTION_DAYS.fallback;
  }
}
