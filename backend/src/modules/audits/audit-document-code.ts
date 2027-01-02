import { BadRequestException } from '@nestjs/common';
import {
  getDocumentIsoCalendar,
  postgresDateColumnToCivilDateString,
  type DocumentDateInput,
} from '../../shared/utils/document-calendar.util';
import type { Audit } from './entities/audit.entity';

/** Código da auditoria (`AUD-ANO-SEMANA-ID8`), igual no PDF e no registro. */
export function buildAuditDocumentCode(
  auditId: string,
  documentDate: DocumentDateInput,
): string {
  const calendar = getDocumentIsoCalendar(documentDate);
  if (!calendar) {
    throw new BadRequestException('Data documental inválida para auditoria.');
  }
  return `AUD-${calendar.isoYear}-${String(calendar.isoWeek).padStart(2, '0')}-${auditId.slice(0, 8).toUpperCase()}`;
}

export function resolveAuditDocumentDate(
  audit: Pick<Audit, 'data_auditoria' | 'created_at'>,
): DocumentDateInput {
  const civilDate = postgresDateColumnToCivilDateString(audit.data_auditoria);
  if (civilDate) return civilDate;

  const createdAt = new Date(audit.created_at);
  return Number.isNaN(createdAt.getTime()) ? new Date() : createdAt;
}
