import api from '@/lib/api';
import { checklistsService } from '@/services/checklistsService';

jest.mock('@/lib/api', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

describe('checklistsService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('busca acesso ao PDF salvo na rota oficial do checklist', async () => {
    (api.get as jest.Mock).mockResolvedValue({
      data: { url: 'https://example.com/checklist.pdf' },
    });

    await checklistsService.getPdfAccess('checklist-1');

    expect(api.get).toHaveBeenCalledWith('/checklists/checklist-1/pdf');
  });

  it('salva checklist preenchido a partir do modelo pela rota dedicada', async () => {
    (api.post as jest.Mock).mockResolvedValue({
      data: { id: 'checklist-1' },
    });

    await checklistsService.fillFromModel('model-1', {
      titulo: 'Checklist operacional',
      site_id: 'site-1',
    });

    expect(api.post).toHaveBeenCalledWith(
      '/checklists/fill-from-model/model-1',
      expect.objectContaining({
        titulo: 'Checklist operacional',
        site_id: 'site-1',
      }),
      expect.objectContaining({
        headers: { 'x-idempotency-key': expect.any(String) },
      }),
    );
  });

  it('sincroniza os modelos padrão pela rota dedicada', async () => {
    (api.post as jest.Mock).mockResolvedValue({
      data: { created: 1, skipped: 14, templates: [] },
    });

    await checklistsService.bootstrapPresetModels();

    expect(api.post).toHaveBeenCalledWith('/checklists/models/bootstrap');
  });

  it('emite o PDF final do checklist pela rota oficial do servidor', async () => {
    (api.post as jest.Mock).mockResolvedValue({
      data: {
        entityId: 'checklist-1',
        hasFinalPdf: true,
        availability: 'ready',
        generated: true,
      },
    });

    const result = await checklistsService.generateFinalPdf('checklist-1');

    expect(api.post).toHaveBeenCalledWith(
      '/checklists/checklist-1/generate-final-pdf',
    );
    expect(result.generated).toBe(true);
  });

  it('baixa a prévia de rascunho do checklist pelo servidor', async () => {
    const blob = new Blob(['%PDF-draft'], { type: 'application/pdf' });
    (api.get as jest.Mock).mockResolvedValue({
      data: blob,
      headers: {
        'content-disposition': 'inline; filename="CHECKLIST_RASCUNHO.pdf"',
      },
    });

    const result = await checklistsService.downloadDraftPdf('checklist-1');

    expect(api.get).toHaveBeenCalledWith('/checklists/checklist-1/draft-pdf', {
      responseType: 'blob',
    });
    expect(result.blob).toBe(blob);
    expect(result.filename).toBe('CHECKLIST_RASCUNHO.pdf');
  });
});
