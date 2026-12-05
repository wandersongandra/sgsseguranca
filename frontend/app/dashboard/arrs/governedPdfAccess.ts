import type { GovernedPdfAccessResponse } from '@/lib/api/generated/governed-contracts.client';
import type { ArrStatus } from '@/services/arrsService';

type ArrPdfAccess = Pick<
  GovernedPdfAccessResponse,
  'hasFinalPdf' | 'availability' | 'url' | 'message'
>;

export type ArrPdfAccessResolution =
  | { kind: 'stored'; url: string }
  | { kind: 'unavailable'; message: string }
  | { kind: 'not_emitted' };

export function resolveArrPdfAccess(
  access: ArrPdfAccess,
  hasStoredFileKey: boolean,
  allowDraftPreview = false,
): ArrPdfAccessResolution {
  if (access.hasFinalPdf || hasStoredFileKey) {
    if (
      access.hasFinalPdf &&
      access.availability === 'ready' &&
      access.url
    ) {
      return { kind: 'stored', url: access.url };
    }

    return {
      kind: 'unavailable',
      message:
        access.message ||
        'O PDF final governado está indisponível; nenhuma cópia local foi gerada.',
    };
  }

  if (allowDraftPreview) {
    return { kind: 'not_emitted' };
  }

  return {
    kind: 'unavailable',
    message: 'Esta ARR finalizada não possui um PDF governado disponível.',
  };
}

export function canPreviewArrPdf(status: ArrStatus): boolean {
  return status === 'rascunho' || status === 'analisada';
}
