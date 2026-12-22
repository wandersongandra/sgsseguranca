import { signaturesService } from '@/services/signaturesService';
import {
  trainingsService,
  type Training,
  type TrainingPdfAccess,
} from '@/services/trainingsService';
import { fetchGovernedPdfBlob } from './fetchGovernedPdfBlob';
import { base64ToPdfFile } from './pdfFile';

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

export function canIssueTrainingFinalPdf(access: TrainingPdfAccess): boolean {
  return (
    !access.hasFinalPdf &&
    !access.fileKey &&
    access.availability === 'not_emitted'
  );
}

/**
 * Emissão do comprovante oficial, sempre por ação explícita de quem gerencia
 * treinamentos. Baixar, imprimir e enviar por e-mail nunca emitem: eles só
 * abrem o arquivo guardado.
 */
export async function issueTrainingFinalPdf(training: Training) {
  const access = await trainingsService.getPdfAccess(training.id);
  if (!canIssueTrainingFinalPdf(access)) {
    throw new TrainingPdfUnavailableError(
      access.hasFinalPdf
        ? 'O PDF final deste treinamento já foi emitido.'
        : access.message ||
            'Não foi possível confirmar se o PDF final deste treinamento já foi emitido.',
    );
  }

  const [fullTraining, signatures, { generateTrainingPdf }] = await Promise.all(
    [
      trainingsService.findOne(training.id),
      signaturesService.findByTraining(training.id),
      import('./trainingGenerator'),
    ],
  );
  const pdf = await generateTrainingPdf(fullTraining, signatures, {
    save: false,
    output: 'base64',
    draftWatermark: false,
  });
  if (!pdf?.base64) {
    throw new Error('Falha ao gerar o PDF final do treinamento.');
  }

  await trainingsService.attachPdf(
    training.id,
    base64ToPdfFile(pdf.base64, pdf.filename),
  );

  return fetchTrainingPdf(training.id);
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
