import api from '@/lib/api';
import { auditsService } from '@/services/auditsService';

jest.mock('@/lib/api', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
  },
}));

describe('auditsService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('busca o contrato explicito de disponibilidade do PDF final da auditoria', async () => {
    (api.get as jest.Mock).mockResolvedValue({
      data: {
        entityId: 'audit-1',
        hasFinalPdf: false,
        availability: 'not_emitted',
        message: 'PDF final ainda não emitido para esta auditoria.',
        fileKey: null,
        folderPath: null,
        originalName: null,
        url: null,
      },
    });

    await expect(auditsService.getPdfAccess('audit-1')).resolves.toEqual({
      entityId: 'audit-1',
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: 'PDF final ainda não emitido para esta auditoria.',
      fileKey: null,
      folderPath: null,
      originalName: null,
      url: null,
    });

    expect(api.get).toHaveBeenCalledWith('/audits/audit-1/pdf', {});
  });

  it('emite o PDF final da auditoria no servidor via POST /audits/:id/generate-final-pdf', async () => {
    const response = {
      entityId: 'audit-1',
      hasFinalPdf: true,
      availability: 'ready',
      message: null,
      fileKey: 'documents/company-1/audits/sites/site-1/audit-1/audit.pdf',
      folderPath: 'documents/company-1/audits/sites/site-1/audit-1',
      originalName: 'audit.pdf',
      url: 'https://signed.example/audit.pdf',
      generated: true,
    };
    (api.post as jest.Mock).mockResolvedValue({ data: response });

    await expect(
      auditsService.generateFinalPdf('audit-1', 'company-1'),
    ).resolves.toEqual(response);

    expect(api.post).toHaveBeenCalledWith(
      '/audits/audit-1/generate-final-pdf',
      undefined,
      { headers: { 'x-company-id': 'company-1' } },
    );
  });

  it('baixa a previa em rascunho da auditoria do servidor via GET /audits/:id/draft-pdf', async () => {
    const blob = new Blob(['%PDF-draft'], { type: 'application/pdf' });
    (api.get as jest.Mock).mockResolvedValue({ data: blob });

    await expect(
      auditsService.downloadDraftPdf('audit-1', 'company-1'),
    ).resolves.toBe(blob);

    expect(api.get).toHaveBeenCalledWith('/audits/audit-1/draft-pdf', {
      responseType: 'blob',
      headers: { 'x-company-id': 'company-1' },
    });
  });
});
