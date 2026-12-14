import {
  trainingsService,
  type TrainingPdfAccess,
} from '@/services/trainingsService';
import { fetchGovernedPdfBlob } from './fetchGovernedPdfBlob';

export type TrainingPdfResolution =
  | {
      available: true;
      url: string;
      filename: string;
      storedDocument: { documentId: string; documentType: 'TRAINING' };
    }
  | { available: false; message: string };

export class TrainingPdfUnavailableError extends Error {}

export function resolveTrainingPdfAccess(
  trainingId: string,
  access: TrainingPdfAccess,
): TrainingPdfResolution {
  if (
    access.hasFinalPdf &&
    access.availability === 'ready' &&
    !access.degraded &&
    access.fileKey &&
    access.url
  ) {
    return {
      available: true,
      url: access.url,
      filename: access.originalName || 'comprovante-treinamento.pdf',
      storedDocument: { documentId: trainingId, documentType: 'TRAINING' },
    };
  }

  return {
    available: false,
    message:
      access.message ||
      (access.hasFinalPdf
        ? 'O PDF final do treinamento está indisponível no armazenamento.'
        : 'O PDF oficial do treinamento ainda não foi emitido.'),
  };
}

export async function requireTrainingPdfAccess(trainingId: string) {
  const access = await trainingsService.getPdfAccess(trainingId);
  const resolution = resolveTrainingPdfAccess(trainingId, access);
  if (!resolution.available) {
    throw new TrainingPdfUnavailableError(resolution.message);
  }

  return { access, ...resolution };
}

export async function fetchTrainingPdf(trainingId: string) {
  const stored = await requireTrainingPdfAccess(trainingId);
  const pdf = await fetchGovernedPdfBlob(stored.url);

  return {
    ...stored,
    blob: pdf.blob,
    filename: pdf.filename || stored.filename,
  };
}
