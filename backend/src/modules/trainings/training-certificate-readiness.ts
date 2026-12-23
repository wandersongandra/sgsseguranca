import type { TrainingInstructor } from './entities/training.entity';

export const TRAINING_CERTIFICATE_TITLE = 'CERTIFICADO DE TREINAMENTO';
export const TRAINING_RECEIPT_TITLE = 'COMPROVANTE DE TREINAMENTO';
export const INTERNAL_RECEIPT_NOTICE =
  'Comprovante interno. Não substitui o certificado da NR-1 (1.7.1.1).';

export interface TrainingCertificateReadiness {
  eligibleForCertificate: boolean;
  missingFields: string[];
  documentTitle:
    typeof TRAINING_CERTIFICATE_TITLE | typeof TRAINING_RECEIPT_TITLE;
  notice: string | null;
}

export interface TrainingCertificateReadinessInput {
  user_id?: string | null;
  user?: { nome?: string | null } | null;
  conteudo_programatico?: string | null;
  carga_horaria?: number | null;
  data_conclusao?: Date | string | null;
  local_realizacao?: string | null;
  instrutores?: TrainingInstructor[] | null;
  responsavel_tecnico_id?: string | null;
}

type SignerReference = string | { user_id?: string | null };

function hasNonEmptyText(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasValidDate(value: Date | string | null | undefined): boolean {
  if (!value) {
    return false;
  }
  const parsed = value instanceof Date ? value : new Date(value);
  return !Number.isNaN(parsed.getTime());
}

function hasValidInstructors(
  instructors: TrainingInstructor[] | null | undefined,
): boolean {
  if (!Array.isArray(instructors) || instructors.length === 0) {
    return false;
  }
  return instructors.every(
    (instructor) =>
      hasNonEmptyText(instructor?.nome) &&
      hasNonEmptyText(instructor?.qualificacao),
  );
}

function collectSignerIds(signatures: Iterable<SignerReference>): Set<string> {
  const ids = new Set<string>();
  for (const item of signatures) {
    const id = typeof item === 'string' ? item : item?.user_id;
    if (typeof id === 'string' && id.trim().length > 0) {
      ids.add(id);
    }
  }
  return ids;
}

/**
 * Avalia os requisitos da NR-1 (item 1.7.1.1) para emissão de Certificado de
 * Treinamento. Única fonte de verdade usada pela tela e pela geração do PDF.
 */
export function evaluateTrainingCertificateReadiness(
  training: TrainingCertificateReadinessInput,
  signatures: Iterable<SignerReference>,
): TrainingCertificateReadiness {
  const signerIds = collectSignerIds(signatures);
  const missingFields: string[] = [];

  if (!hasNonEmptyText(training.user?.nome)) {
    missingFields.push('Nome do trabalhador');
  }
  if (!training.user_id || !signerIds.has(training.user_id)) {
    missingFields.push('Assinatura do trabalhador');
  }
  if (!hasNonEmptyText(training.conteudo_programatico)) {
    missingFields.push('Conteúdo programático');
  }
  if (
    typeof training.carga_horaria !== 'number' ||
    !Number.isFinite(training.carga_horaria) ||
    training.carga_horaria <= 0
  ) {
    missingFields.push('Carga horária');
  }
  if (!hasValidDate(training.data_conclusao)) {
    missingFields.push('Data de conclusão');
  }
  if (!hasNonEmptyText(training.local_realizacao)) {
    missingFields.push('Local de realização');
  }
  if (!hasValidInstructors(training.instrutores)) {
    missingFields.push('Nome e qualificação dos instrutores');
  }
  if (
    !training.responsavel_tecnico_id ||
    !signerIds.has(training.responsavel_tecnico_id)
  ) {
    missingFields.push('Assinatura do responsável técnico');
  }

  const eligibleForCertificate = missingFields.length === 0;
  return {
    eligibleForCertificate,
    missingFields,
    documentTitle: eligibleForCertificate
      ? TRAINING_CERTIFICATE_TITLE
      : TRAINING_RECEIPT_TITLE,
    notice: eligibleForCertificate ? null : INTERNAL_RECEIPT_NOTICE,
  };
}
