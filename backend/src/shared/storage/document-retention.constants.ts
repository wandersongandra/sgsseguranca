// Prazos em dias, com 365 por ano. `addRetentionPeriod` conta os anos cheios
// pelo calendário.
//
// - APR, ARR e PT: a análise de risco e a permissão de trabalho em altura ficam
//   arquivadas por 5 anos, no mínimo (NR-35, 35.3.1 "j").
// - EPI: a ficha comprova a troca de EPI declarada no PPP, que a empresa guarda
//   por 20 anos (IN INSS 128/2022, art. 284, § 9º).
// - Treinamento: a NR-1 (1.7.3) manda arquivar o certificado sem fixar prazo;
//   segue o da ficha de EPI.
// - Exame médico (NR-7): 20 anos após o desligamento; Anexo V amplia para
//   30 anos em radiação ionizante e 40 anos em substâncias cancerígenas.
// - DDS e DID: nenhuma NR fixa prazo.
export const DEFAULT_RETENTION_DAYS = {
  apr: 1825, // 5 anos
  dds: 730, // 2 anos
  did: 730, // 2 anos
  arr: 1825, // 5 anos
  pt: 1825, // 5 anos
  epi: 7300, // 20 anos
  training: 7300, // 20 anos
  medical_exam: 7300, // 20 anos
  medical_exam_radiation: 10950, // 30 anos
  medical_exam_carcinogen: 14600, // 40 anos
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
    case 'epi':
      return DEFAULT_RETENTION_DAYS.epi;
    case 'training':
      return DEFAULT_RETENTION_DAYS.training;
    case 'medical_exam':
      return DEFAULT_RETENTION_DAYS.medical_exam;
    case 'medical_exam_radiation':
      return DEFAULT_RETENTION_DAYS.medical_exam_radiation;
    case 'medical_exam_carcinogen':
      return DEFAULT_RETENTION_DAYS.medical_exam_carcinogen;
    default:
      return DEFAULT_RETENTION_DAYS.fallback;
  }
}

/**
 * Soma o prazo de guarda à data do documento. Ano cheio conta pelo calendário:
 * em dias corridos, os anos bissextos fariam o prazo vencer antes da hora.
 */
export function addRetentionPeriod(
  documentDate: Date,
  retentionDays: number,
): Date {
  const expiresAt = new Date(documentDate);
  if (retentionDays % 365 === 0) {
    expiresAt.setFullYear(expiresAt.getFullYear() + retentionDays / 365);
  } else {
    expiresAt.setDate(expiresAt.getDate() + retentionDays);
  }
  return expiresAt;
}
