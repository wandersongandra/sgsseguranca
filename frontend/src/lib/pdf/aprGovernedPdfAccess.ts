import type { AprPdfAccessResponse } from '@/services/aprsService';

export type AprPdfAccessResolution =
  | { kind: 'stored'; url: string }
  | { kind: 'unavailable'; message: string }
  | { kind: 'not_emitted' };

function unavailable(message: string | null | undefined): AprPdfAccessResolution {
  return {
    kind: 'unavailable',
    message:
      message ||
      'O PDF final governado da APR está indisponível; nenhuma cópia local será usada.',
  };
}

export function resolveAprPdfAccess(
  access: AprPdfAccessResponse,
  entityHasFinalPdf: boolean,
): AprPdfAccessResolution {
  if (entityHasFinalPdf || access.hasFinalPdf) {
    if (
      access.hasFinalPdf &&
      access.availability === 'ready' &&
      access.fileKey &&
      access.url
    ) {
      return { kind: 'stored', url: access.url };
    }

    return unavailable(access.message);
  }

  if (
    access.availability === 'not_emitted' &&
    !access.fileKey &&
    !access.url
  ) {
    return { kind: 'not_emitted' };
  }

  return unavailable(access.message);
}

export function canIssueAprFinalPdf(
  access: AprPdfAccessResponse,
  entityHasFinalPdf: boolean,
  status: string,
): boolean {
  return (
    status === 'Aprovada' &&
    !entityHasFinalPdf &&
    !access.hasFinalPdf &&
    access.availability === 'not_emitted' &&
    !access.fileKey &&
    !access.url
  );
}
