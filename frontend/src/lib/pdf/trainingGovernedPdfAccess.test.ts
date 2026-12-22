import { signaturesService } from '@/services/signaturesService';
import { trainingsService, type Training } from '@/services/trainingsService';
import { fetchGovernedPdfBlob } from './fetchGovernedPdfBlob';
import { generateTrainingPdf } from './trainingGenerator';
import {
  canIssueTrainingFinalPdf,
  fetchTrainingPdf,
  issueTrainingFinalPdf,
  requireTrainingPdfAccess,
  resolveTrainingPdfAccess,
  TrainingPdfUnavailableError,
} from './trainingGovernedPdfAccess';

jest.mock('@/services/trainingsService', () => ({
  trainingsService: {
    getPdfAccess: jest.fn(),
    findOne: jest.fn(),
    attachPdf: jest.fn(),
  },
}));

jest.mock('@/services/signaturesService', () => ({
  signaturesService: { findByTraining: jest.fn() },
}));

jest.mock('./trainingGenerator', () => ({
  generateTrainingPdf: jest.fn(),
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

const notEmitted = {
  ...access,
  hasFinalPdf: false,
  availability: 'not_emitted' as const,
  fileKey: null,
  url: null,
  message: 'PDF ainda não emitido.',
};

describe('issueTrainingFinalPdf', () => {
  const training = { id: 'training-1', nome: 'NR-35' } as Training;
  const fullTraining = { ...training, user: { nome: 'Ana Sintética' } };
  const signatures = [{ id: 'signature-1' }];
  const blob = new Blob(['stored pdf'], { type: 'application/pdf' });

  beforeEach(() => {
    jest.clearAllMocks();
    (trainingsService.findOne as jest.Mock).mockResolvedValue(fullTraining);
    (signaturesService.findByTraining as jest.Mock).mockResolvedValue(
      signatures,
    );
    (generateTrainingPdf as jest.Mock).mockResolvedValue({
      base64: btoa('%PDF-1.7'),
      filename: 'TREINAMENTO_nr-35.pdf',
    });
    (fetchGovernedPdfBlob as jest.Mock).mockResolvedValue({ blob });
  });

  it('emite, registra e devolve o arquivo guardado, não a cópia local', async () => {
    (trainingsService.getPdfAccess as jest.Mock)
      .mockResolvedValueOnce(notEmitted)
      .mockResolvedValueOnce(access);

    const issued = await issueTrainingFinalPdf(training);

    expect(generateTrainingPdf).toHaveBeenCalledWith(fullTraining, signatures, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    });
    const [trainingId, file] = (trainingsService.attachPdf as jest.Mock).mock
      .calls[0] as [string, File];
    expect(trainingId).toBe('training-1');
    expect(file.name).toBe('TREINAMENTO_nr-35.pdf');
    expect(file.type).toBe('application/pdf');
    expect(fetchGovernedPdfBlob).toHaveBeenCalledWith(access.url);
    expect(issued.blob).toBe(blob);
  });

  it('não emite de novo um comprovante já registrado', async () => {
    (trainingsService.getPdfAccess as jest.Mock).mockResolvedValue(access);

    await expect(issueTrainingFinalPdf(training)).rejects.toThrow(
      new TrainingPdfUnavailableError(
        'O PDF final deste treinamento já foi emitido.',
      ),
    );
    expect(generateTrainingPdf).not.toHaveBeenCalled();
    expect(trainingsService.attachPdf).not.toHaveBeenCalled();
  });

  it('não registra nada quando o PDF não pôde ser desenhado', async () => {
    (trainingsService.getPdfAccess as jest.Mock).mockResolvedValue(notEmitted);
    (generateTrainingPdf as jest.Mock).mockResolvedValue(undefined);

    await expect(issueTrainingFinalPdf(training)).rejects.toThrow(
      'Falha ao gerar o PDF final do treinamento.',
    );
    expect(trainingsService.attachPdf).not.toHaveBeenCalled();
  });

  it('só libera a emissão com a confirmação de que ainda não foi emitido', () => {
    expect(canIssueTrainingFinalPdf(notEmitted)).toBe(true);
    expect(canIssueTrainingFinalPdf(access)).toBe(false);
    expect(
      canIssueTrainingFinalPdf({
        ...access,
        availability: 'registered_without_signed_url',
        url: null,
      }),
    ).toBe(false);
    expect(
      canIssueTrainingFinalPdf({ ...notEmitted, fileKey: 'training/x.pdf' }),
    ).toBe(false);
  });
});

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
