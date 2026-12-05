import { trainingsService } from '@/services/trainingsService';
import { fetchGovernedPdfBlob } from './fetchGovernedPdfBlob';
import {
  fetchTrainingPdf,
  requireTrainingPdfAccess,
  resolveTrainingPdfAccess,
  TrainingPdfUnavailableError,
} from './trainingGovernedPdfAccess';

jest.mock('@/services/trainingsService', () => ({
  trainingsService: {
    getPdfAccess: jest.fn(),
    attachPdf: jest.fn(),
  },
}));

jest.mock('./fetchGovernedPdfBlob', () => ({
  fetchGovernedPdfBlob: jest.fn(),
}));

const access = {
  entityId: 'training-1',
  hasFinalPdf: true,
  availability: 'ready' as const,
  message: '',
  degraded: false,
  fileKey: 'training/official.pdf',
  folderPath: 'training',
  originalName: 'official.pdf',
  fileHash: 'hash',
  documentCode: 'TRN-1',
  url: 'https://storage.example.invalid/signed',
};

describe('trainingGovernedPdfAccess', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('permite somente o PDF final armazenado com acesso íntegro', () => {
    expect(resolveTrainingPdfAccess('training-1', access)).toEqual({
      available: true,
      url: access.url,
      filename: 'official.pdf',
      storedDocument: { documentId: 'training-1', documentType: 'TRAINING' },
    });
  });

  it('falha fechado quando o PDF final foi registrado sem URL assinada', () => {
    const result = resolveTrainingPdfAccess('training-1', {
      ...access,
      availability: 'registered_without_signed_url',
      url: null,
      message: 'PDF final indisponível.',
    });

    expect(result).toEqual({
      available: false,
      message: 'PDF final indisponível.',
    });
  });

  it('falha fechado quando a URL existe sem uma chave de artefato registrada', () => {
    const result = resolveTrainingPdfAccess('training-1', {
      ...access,
      fileKey: null,
    });

    expect(result.available).toBe(false);
  });

  it('não trata documento não emitido como rascunho nem permite emissão implícita', async () => {
    (trainingsService.getPdfAccess as jest.Mock).mockResolvedValue({
      ...access,
      hasFinalPdf: false,
      availability: 'not_emitted',
      fileKey: null,
      url: null,
      message: 'PDF ainda não emitido.',
    });

    await expect(requireTrainingPdfAccess('training-1')).rejects.toThrow(
      new TrainingPdfUnavailableError('PDF ainda não emitido.'),
    );
    expect(fetchGovernedPdfBlob).not.toHaveBeenCalled();
    expect(trainingsService.attachPdf).not.toHaveBeenCalled();
  });

  it('não consome URL quando a resposta marca o acesso como degradado ou inconsistente', async () => {
    (trainingsService.getPdfAccess as jest.Mock).mockResolvedValue({
      ...access,
      degraded: true,
    });

    await expect(fetchTrainingPdf('training-1')).rejects.toThrow(
      TrainingPdfUnavailableError,
    );
    expect(fetchGovernedPdfBlob).not.toHaveBeenCalled();
    expect(trainingsService.attachPdf).not.toHaveBeenCalled();
  });

  it('baixa o artefato oficial pelo cliente autenticado', async () => {
    const blob = new Blob(['stored pdf'], { type: 'application/pdf' });
    (trainingsService.getPdfAccess as jest.Mock).mockResolvedValue(access);
    (fetchGovernedPdfBlob as jest.Mock).mockResolvedValue({
      blob,
      filename: 'stored-from-response.pdf',
    });

    await expect(fetchTrainingPdf('training-1')).resolves.toMatchObject({
      blob,
      filename: 'stored-from-response.pdf',
      storedDocument: { documentId: 'training-1', documentType: 'TRAINING' },
    });
    expect(fetchGovernedPdfBlob).toHaveBeenCalledWith(access.url);
    expect(trainingsService.attachPdf).not.toHaveBeenCalled();
  });
});
