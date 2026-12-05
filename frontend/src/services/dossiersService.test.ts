import api from '@/lib/api';
import { generateDossierPdf } from '@/lib/pdf/dossierGenerator';
import { base64ToPdfFile } from '@/lib/pdf/pdfFile';
import {
  dossiersService,
  type DossierPdfAccess,
  type EmployeeDossierContext,
  type SiteDossierContext,
} from './dossiersService';

jest.mock('@/lib/api', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
  },
}));

jest.mock('@/lib/security/safe-external-url', () => ({
  safeExternalArtifactUrl: jest.fn((url: string | null | undefined) => url || null),
}));

jest.mock('@/lib/pdf/dossierGenerator', () => ({
  generateDossierPdf: jest.fn(),
}));

jest.mock('@/lib/pdf/pdfFile', () => ({
  base64ToPdfFile: jest.fn((_base64: string, filename: string) =>
    new File(['synthetic pdf'], filename, { type: 'application/pdf' }),
  ),
}));

const mockApiGet = api.get as jest.Mock;
const mockApiPost = api.post as jest.Mock;
const mockGenerateDossierPdf = generateDossierPdf as jest.Mock;
const mockBase64ToPdfFile = base64ToPdfFile as jest.Mock;

function buildAccess(
  overrides: Partial<DossierPdfAccess> = {},
): DossierPdfAccess {
  return {
    dossierId: 'dossier-1',
    kind: 'employee',
    degraded: false,
    fileHash: null,
    documentCode: 'DOS-1',
    hasFinalPdf: false,
    availability: 'not_emitted',
    message: null,
    fileKey: null,
    folderPath: null,
    originalName: null,
    url: null,
    ...overrides,
  };
}

describe('dossiersService governed PDF behavior', () => {
  const storedPdfUrl = 'https://api.sgs.local/storage/download/signed-token';
  let openWindow: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    openWindow = jest.spyOn(window, 'open').mockReturnValue({} as WindowProxy);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('blocks an employee download when no final artifact exists', async () => {
    mockApiGet.mockResolvedValueOnce({ data: buildAccess() });

    await expect(dossiersService.downloadEmployeePdf('employee-1')).rejects.toThrow(
      'O PDF final do dossiê ainda não foi emitido.',
    );

    expect(mockApiGet).toHaveBeenCalledTimes(1);
    expect(mockGenerateDossierPdf).not.toHaveBeenCalled();
    expect(mockApiPost).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('blocks a site download when the artifact has no signed URL', async () => {
    mockApiGet.mockResolvedValueOnce({
      data: buildAccess({
        kind: 'site',
        hasFinalPdf: true,
        availability: 'registered_without_signed_url',
        fileKey: 'companies/company-1/dossiers/site-1/final.pdf',
        message: 'O artefato está registrado, mas indisponível.',
      }),
    });

    await expect(dossiersService.downloadSitePdf('site-1')).rejects.toThrow(
      'O artefato está registrado, mas indisponível.',
    );

    expect(mockApiGet).toHaveBeenCalledTimes(1);
    expect(mockGenerateDossierPdf).not.toHaveBeenCalled();
    expect(mockApiPost).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('opens the stored employee artifact without regenerating it', async () => {
    const access = buildAccess({
      hasFinalPdf: true,
      availability: 'ready',
      fileKey: 'companies/company-1/dossiers/employee-1/final.pdf',
      url: storedPdfUrl,
      originalName: 'DOS-1.pdf',
    });
    mockApiGet.mockResolvedValueOnce({ data: access });

    await expect(dossiersService.downloadEmployeePdf('employee-1')).resolves.toEqual(
      access,
    );

    expect(openWindow).toHaveBeenCalledWith(
      storedPdfUrl,
      '_blank',
      'noopener,noreferrer',
    );
    expect(mockGenerateDossierPdf).not.toHaveBeenCalled();
    expect(mockApiPost).not.toHaveBeenCalled();
  });

  it('opens the stored site artifact without regenerating it', async () => {
    const access = buildAccess({
      kind: 'site',
      hasFinalPdf: true,
      availability: 'ready',
      fileKey: 'companies/company-1/dossiers/site-1/final.pdf',
      url: storedPdfUrl,
    });
    mockApiGet.mockResolvedValueOnce({ data: access });

    await expect(dossiersService.downloadSitePdf('site-1')).resolves.toEqual(access);

    expect(openWindow).toHaveBeenCalledWith(
      storedPdfUrl,
      '_blank',
      'noopener,noreferrer',
    );
    expect(mockGenerateDossierPdf).not.toHaveBeenCalled();
    expect(mockApiPost).not.toHaveBeenCalled();
  });

  it('issues an employee final only after the server confirms no prior artifact', async () => {
    const context = {
      id: 'employee-1',
      kind: 'employee',
    } as unknown as EmployeeDossierContext;
    const finalAccess = buildAccess({
      hasFinalPdf: true,
      availability: 'ready',
      fileKey: 'companies/company-1/dossiers/employee-1/final.pdf',
      url: storedPdfUrl,
      originalName: 'DOS-EMP-1.pdf',
    });
    mockApiGet
      .mockResolvedValueOnce({ data: buildAccess() })
      .mockResolvedValueOnce({ data: context })
      .mockResolvedValueOnce({ data: finalAccess });
    mockGenerateDossierPdf.mockResolvedValueOnce({
      base64: 'c3ludGhldGlj',
      filename: 'DOS-EMP-1.pdf',
    });
    mockApiPost.mockResolvedValueOnce({ data: { success: true } });

    await expect(
      dossiersService.issueEmployeeFinalPdf('employee-1'),
    ).resolves.toEqual(finalAccess);

    expect(mockGenerateDossierPdf).toHaveBeenCalledWith(context, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    });
    expect(mockApiPost).toHaveBeenCalledWith(
      '/dossiers/employee/employee-1/pdf/file',
      expect.any(FormData),
      { headers: { 'Content-Type': 'multipart/form-data' } },
    );
    expect(openWindow).toHaveBeenCalledWith(
      storedPdfUrl,
      '_blank',
      'noopener,noreferrer',
    );
  });

  it('uses a separate explicit issuance action and reopens the registered site artifact', async () => {
    const context = { id: 'site-1', kind: 'site' } as unknown as SiteDossierContext;
    const finalAccess = buildAccess({
      kind: 'site',
      hasFinalPdf: true,
      availability: 'ready',
      fileKey: 'companies/company-1/dossiers/site-1/final.pdf',
      url: storedPdfUrl,
      originalName: 'DOS-SIT-1.pdf',
    });
    mockApiGet
      .mockResolvedValueOnce({ data: buildAccess({ kind: 'site' }) })
      .mockResolvedValueOnce({ data: context })
      .mockResolvedValueOnce({ data: finalAccess });
    mockGenerateDossierPdf.mockResolvedValueOnce({
      base64: 'c3ludGhldGlj',
      filename: 'DOS-SIT-1.pdf',
    });
    mockApiPost.mockResolvedValueOnce({ data: { success: true } });

    await expect(dossiersService.issueSiteFinalPdf('site-1')).resolves.toEqual(
      finalAccess,
    );

    expect(mockGenerateDossierPdf).toHaveBeenCalledWith(context, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    });
    expect(mockBase64ToPdfFile).toHaveBeenCalledWith(
      'c3ludGhldGlj',
      'DOS-SIT-1.pdf',
    );
    expect(mockApiPost).toHaveBeenCalledWith(
      '/dossiers/site/site-1/pdf/file',
      expect.any(FormData),
      { headers: { 'Content-Type': 'multipart/form-data' } },
    );
    expect(mockApiGet).toHaveBeenNthCalledWith(
      3,
      '/dossiers/site/site-1/pdf/access',
    );
    expect(openWindow).toHaveBeenCalledWith(
      storedPdfUrl,
      '_blank',
      'noopener,noreferrer',
    );
  });

  it('refuses issuance when the server reports an existing or unavailable final', async () => {
    mockApiGet.mockResolvedValueOnce({
      data: buildAccess({
        hasFinalPdf: true,
        availability: 'registered_without_signed_url',
        fileKey: 'companies/company-1/dossiers/employee-1/final.pdf',
      }),
    });

    await expect(
      dossiersService.issueEmployeeFinalPdf('employee-1'),
    ).rejects.toThrow('A emissão inicial exige um dossiê sem PDF final registrado.');

    expect(mockApiGet).toHaveBeenCalledTimes(1);
    expect(mockGenerateDossierPdf).not.toHaveBeenCalled();
    expect(mockApiPost).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('blocks initial issuance when a signed URL exists despite not_emitted metadata', async () => {
    mockApiGet.mockResolvedValueOnce({
      data: buildAccess({ url: storedPdfUrl }),
    });

    await expect(
      dossiersService.issueEmployeeFinalPdf('employee-1'),
    ).rejects.toThrow();

    expect(mockGenerateDossierPdf).not.toHaveBeenCalled();
    expect(mockApiPost).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });
});
