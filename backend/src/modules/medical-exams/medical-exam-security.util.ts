import { hashSensitiveValue } from '../../shared/security/field-encryption.util';

export function hashMedicalExamResult(
  companyId: string,
  result: string,
): string {
  return hashSensitiveValue(`medical-exam-result:${companyId}:${result}`);
}
