import type { PtPdfAccessResponse } from '@/services/ptsService';

export type ReadyPtPdfAccess = PtPdfAccessResponse & {
  hasFinalPdf: true;
  availability: 'ready';
  fileKey: string;
  url: string;
};

export type PtPdfActionResolution =
  | { mode: 'stored'; access: ReadyPtPdfAccess }
  | { mode: 'draft' }
  | { mode: 'unavailable'; message: string };

export function isReadyPtPdfAccess(
  access: PtPdfAccessResponse,
): access is ReadyPtPdfAccess {
  return Boolean(
    access.hasFinalPdf &&
      access.availability === 'ready' &&
      access.fileKey &&
      access.url,
  );
}

export function resolvePtPdfActionAccess(
  status: string,
  entityFileKey: string | null | undefined,
  access: PtPdfAccessResponse,
): PtPdfActionResolution {
  if (isReadyPtPdfAccess(access)) {
    return { mode: 'stored', access };
  }

  if (
    status === 'Pendente' &&
    !entityFileKey &&
    !access.hasFinalPdf &&
    access.availability === 'not_emitted' &&
    !access.fileKey &&
    !access.url
  ) {
    return { mode: 'draft' };
  }

  return {
    mode: 'unavailable',
    message:
      access.message ||
      (access.hasFinalPdf || entityFileKey || access.fileKey || access.url
        ? 'O PDF final da PT está registrado, mas não pôde ser recuperado.'
        : 'A pré-visualização só está disponível para PTs pendentes sem PDF final.'),
  };
}

export function canIssueInitialPtFinalPdf(
  status: string,
  entityFileKey: string | null | undefined,
  access: PtPdfAccessResponse,
): boolean {
  return (
    status === 'Aprovada' &&
    !entityFileKey &&
    !access.hasFinalPdf &&
    access.availability === 'not_emitted' &&
    !access.fileKey &&
    !access.url
  );
}

export function hasStoredPtFinalPdf(access: PtPdfAccessResponse): boolean {
  return (
    access.hasFinalPdf &&
    access.availability !== 'not_emitted' &&
    Boolean(access.fileKey)
  );
}
