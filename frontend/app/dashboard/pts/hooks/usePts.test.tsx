import { act, renderHook, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { openPdfForPrint, openUrlInNewTab } from '@/lib/print-utils';
import { fetchGovernedPdfBlob } from '@/lib/pdf/fetchGovernedPdfBlob';
import { usePts } from './usePts';

type TenantScope = { companyId: string; companyName: string } | null;
type SiteScope = { siteId: string; siteName: string; companyId: string } | null;

const tenantListeners = new Set<(tenant: TenantScope) => void>();
const siteListeners = new Set<(site: SiteScope) => void>();
let currentTenant: TenantScope = { companyId: 'company-a', companyName: 'Empresa A' };
let currentSite: SiteScope = { siteId: 'site-a', siteName: 'Obra A', companyId: 'company-a' };

jest.mock('@/lib/selectedTenantStore', () => ({
  selectedTenantStore: {
    get: () => currentTenant,
    subscribe: (listener: (tenant: TenantScope) => void) => {
      tenantListeners.add(listener);
      return () => tenantListeners.delete(listener);
    },
  },
}));

jest.mock('@/lib/siteStore', () => ({
  siteStore: {
    get: () => currentSite,
    subscribe: (listener: (site: SiteScope) => void) => {
      siteListeners.add(listener);
      return () => siteListeners.delete(listener);
    },
  },
}));

const mockFindPaginated = jest.fn();
const mockGetAnalyticsOverview = jest.fn();
const mockGetApprovalRules = jest.fn();
const mockReject = jest.fn();
const mockApprove = jest.fn();
const mockLogPreApprovalReview = jest.fn();
const mockFindOne = jest.fn();
const mockGetPdfAccess = jest.fn();
const mockGenerateFinalPdf = jest.fn();
const mockDownloadDraftPdf = jest.fn();
const mockFindByDocument = jest.fn();

jest.mock('@/services/ptsService', () => ({
  ptsService: {
    findPaginated: (...args: unknown[]) => mockFindPaginated(...args),
    getAnalyticsOverview: (...args: unknown[]) => mockGetAnalyticsOverview(...args),
    getApprovalRules: (...args: unknown[]) => mockGetApprovalRules(...args),
    findOne: (...args: unknown[]) => mockFindOne(...args),
    getPdfAccess: (...args: unknown[]) => mockGetPdfAccess(...args),
    generateFinalPdf: (...args: unknown[]) => mockGenerateFinalPdf(...args),
    downloadDraftPdf: (...args: unknown[]) => mockDownloadDraftPdf(...args),
    logPreApprovalReview: (...args: unknown[]) => mockLogPreApprovalReview(...args),
    approve: (...args: unknown[]) => mockApprove(...args),
    reject: (...args: unknown[]) => mockReject(...args),
  },
  getPtApprovalBlockedPayload: (error: unknown) =>
    (
      jest.requireActual('@/services/ptsService') as typeof import('@/services/ptsService')
    ).getPtApprovalBlockedPayload(error),
}));

jest.mock('@/services/aiService', () => ({
  aiService: { getInsights: jest.fn() },
}));

jest.mock('@/services/signaturesService', () => ({
  signaturesService: { findByDocument: (...args: unknown[]) => mockFindByDocument(...args) },
}));

jest.mock('@/services/usersService', () => ({
  usersService: { getWorkerTimelineById: jest.fn() },
}));

jest.mock('@/lib/featureFlags', () => ({
  isAiEnabled: jest.fn(() => false),
}));

jest.mock('@/lib/error-handler', () => ({
  handleApiError: jest.fn(),
}));

jest.mock('@/lib/print-utils', () => ({
  openPdfForPrint: jest.fn(),
  openUrlInNewTab: jest.fn(),
}));

jest.mock('@/lib/pdf/fetchGovernedPdfBlob', () => ({
  fetchGovernedPdfBlob: jest.fn(),
}));

jest.mock('@/lib/pdf/pdfFile', () => ({
  base64ToPdfBlob: jest.fn(() => new Blob(['synthetic pdf'], { type: 'application/pdf' })),
  blobToDataUrl: jest.fn(async () => 'data:application/pdf;base64,draft-base64-payload'),
}));

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    info: jest.fn(),
    success: jest.fn(),
    warning: jest.fn(),
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe('usePts mutation safety', () => {
  beforeEach(() => {
    tenantListeners.clear();
    siteListeners.clear();
    currentTenant = { companyId: 'company-a', companyName: 'Empresa A' };
    currentSite = { siteId: 'site-a', siteName: 'Obra A', companyId: 'company-a' };
    mockFindPaginated.mockReset();
    mockFindPaginated.mockResolvedValue({ data: [], total: 0, lastPage: 1 });
    mockGetAnalyticsOverview.mockReset();
    mockGetAnalyticsOverview.mockResolvedValue({
      totalPts: 0,
      aprovadas: 0,
      pendentes: 0,
      canceladas: 0,
      encerradas: 0,
      expiradas: 0,
    });
    mockGetApprovalRules.mockReset();
    mockGetApprovalRules.mockResolvedValue({
      blockCriticalRiskWithoutEvidence: true,
      blockWorkerWithoutValidMedicalExam: false,
      blockWorkerWithExpiredBlockingTraining: true,
      requireAtLeastOneExecutante: true,
    });
    mockReject.mockReset();
    mockApprove.mockReset();
    mockLogPreApprovalReview.mockReset();
    mockLogPreApprovalReview.mockResolvedValue({ logged: true });
    mockFindOne.mockReset();
    mockGetPdfAccess.mockReset();
    mockGenerateFinalPdf.mockReset();
    mockDownloadDraftPdf.mockReset();
    mockFindByDocument.mockReset();
    jest.mocked(fetchGovernedPdfBlob).mockReset();
    jest.mocked(openPdfForPrint).mockReset();
    jest.mocked(openUrlInNewTab).mockReset();
    jest.mocked(toast.error).mockReset();
    jest.mocked(toast.info).mockReset();
    jest.mocked(toast.warning).mockReset();
  });

  it('envia uma única reprovação quando o mesmo alvo é confirmado duas vezes', async () => {
    const pendingReject = deferred<unknown>();
    mockReject.mockReturnValue(pendingReject.promise);

    const { result } = renderHook(() => usePts());

    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

    act(() => {
      result.current.handleReject('pt-1');
    });
    await waitFor(() => expect(result.current.rejectTargetId).toBe('pt-1'));

    let firstAttempt!: Promise<void>;
    let secondAttempt!: Promise<void>;
    act(() => {
      firstAttempt = result.current.confirmReject('Motivo válido');
      secondAttempt = result.current.confirmReject('Motivo válido');
    });

    pendingReject.resolve({});
    await act(async () => {
      await Promise.all([firstAttempt, secondAttempt]);
    });

    expect(mockReject).toHaveBeenCalledTimes(1);
  });

  it('não permite que uma resposta de página antiga sobrescreva a página atual', async () => {
    const pageTwo = deferred<{ data: Array<{ id: string }>; total: number; lastPage: number }>();
    const pageThree = deferred<{ data: Array<{ id: string }>; total: number; lastPage: number }>();

    mockFindPaginated.mockImplementation(({ page }: { page: number }) => {
      if (page === 2) return pageTwo.promise;
      if (page === 3) return pageThree.promise;
      return Promise.resolve({ data: [], total: 0, lastPage: 3 });
    });

    const { result } = renderHook(() => usePts());

    await waitFor(() =>
      expect(mockFindPaginated).toHaveBeenCalledWith(expect.objectContaining({ page: 1 })),
    );

    act(() => result.current.setPage(2));
    await waitFor(() =>
      expect(mockFindPaginated).toHaveBeenCalledWith(expect.objectContaining({ page: 2 })),
    );

    act(() => result.current.setPage(3));
    await waitFor(() =>
      expect(mockFindPaginated).toHaveBeenCalledWith(expect.objectContaining({ page: 3 })),
    );

    await act(async () => {
      pageThree.resolve({ data: [{ id: 'pt-page-three' }], total: 1, lastPage: 3 });
      await pageThree.promise;
    });
    await waitFor(() =>
      expect(result.current.filteredPts.map((pt) => pt.id)).toEqual(['pt-page-three']),
    );

    await act(async () => {
      pageTwo.resolve({ data: [{ id: 'pt-page-two' }], total: 1, lastPage: 3 });
      await pageTwo.promise;
    });

    expect(result.current.filteredPts.map((pt) => pt.id)).toEqual(['pt-page-three']);
  });

  it('limpa dados em memória e recarrega a PT após troca de empresa', async () => {
    mockFindPaginated
      .mockResolvedValueOnce({
        data: [{ id: 'pt-company-a' }],
        total: 1,
        lastPage: 1,
      })
      .mockResolvedValueOnce({
        data: [{ id: 'pt-company-b' }],
        total: 1,
        lastPage: 1,
      });

    const { result } = renderHook(() => usePts());

    await waitFor(() =>
      expect(result.current.filteredPts.map((pt) => pt.id)).toEqual(['pt-company-a']),
    );

    act(() => {
      currentTenant = { companyId: 'company-b', companyName: 'Empresa B' };
      currentSite = { siteId: 'site-b', siteName: 'Obra B', companyId: 'company-b' };
      tenantListeners.forEach((listener) => listener(currentTenant));
      siteListeners.forEach((listener) => listener(currentSite));
    });

    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(result.current.filteredPts.map((pt) => pt.id)).toEqual(['pt-company-b']),
    );
  });

  it('revoga a URL temporária quando imprime uma prévia de rascunho do servidor', async () => {
    const pt = {
      id: 'pt-1',
      titulo: 'PT teste',
      numero: '1',
      status: 'Pendente',
      pdf_file_key: null,
    };
    const draftBlob = new Blob(['server draft pdf'], { type: 'application/pdf' });
    const createObjectURL = jest.fn(() => 'blob:pt-draft-server');
    const revokeObjectURL = jest.fn();

    mockFindOne.mockResolvedValue(pt);
    mockGetPdfAccess.mockResolvedValue({
      entityId: pt.id,
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: 'Pré-visualização de rascunho disponível.',
      fileKey: null,
      url: null,
    });
    mockDownloadDraftPdf.mockResolvedValue({ blob: draftBlob, filename: 'PT_1.pdf' });
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectURL,
    });

    const { result } = renderHook(() => usePts());
    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

    jest.useFakeTimers();
    try {
      await act(async () => {
        await result.current.handlePrint('pt-1');
      });

      expect(mockDownloadDraftPdf).toHaveBeenCalledWith('pt-1');
      expect(createObjectURL).toHaveBeenCalledWith(draftBlob);
      expect(revokeObjectURL).not.toHaveBeenCalled();

      act(() => jest.advanceTimersByTime(60_000));

      expect(revokeObjectURL).toHaveBeenCalledWith('blob:pt-draft-server');
    } finally {
      jest.useRealTimers();
    }
  });

  it('baixa e abre a prévia de rascunho do servidor ao baixar PT pendente sem PDF final', async () => {
    const pt = {
      id: 'pt-draft-dl',
      titulo: 'PT rascunho download',
      numero: '2',
      status: 'Pendente',
      pdf_file_key: null,
    };
    const draftBlob = new Blob(['server draft download'], { type: 'application/pdf' });
    const createObjectURL = jest.fn(() => 'blob:pt-draft-download');
    const revokeObjectURL = jest.fn();

    mockFindOne.mockResolvedValue(pt);
    mockGetPdfAccess.mockResolvedValue({
      entityId: pt.id,
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: 'Pré-visualização de rascunho disponível.',
      fileKey: null,
      url: null,
    });
    mockDownloadDraftPdf.mockResolvedValue({ blob: draftBlob, filename: 'PT_2.pdf' });
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectURL,
    });

    const { result } = renderHook(() => usePts());
    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

    jest.useFakeTimers();
    try {
      await act(async () => {
        await result.current.handleDownloadPdf('pt-draft-dl');
      });

      expect(mockDownloadDraftPdf).toHaveBeenCalledWith('pt-draft-dl');
      expect(openUrlInNewTab).toHaveBeenCalledWith('blob:pt-draft-download');
      expect(revokeObjectURL).not.toHaveBeenCalled();

      act(() => jest.advanceTimersByTime(60_000));
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:pt-draft-download');
    } finally {
      jest.useRealTimers();
    }
  });

  it.each(['download', 'print'] as const)(
    'falha fechado ao %s uma PT final sem URL assinada, sem reconstruir o documento',
    async (action) => {
      const pt = {
        id: 'pt-final-123',
        titulo: 'PT governada',
        numero: '123',
        status: 'Encerrada',
        pdf_file_key: 'companies/company-a/pts/pt-final-123/final.pdf',
      };

      mockFindOne.mockResolvedValue(pt);
      mockGetPdfAccess.mockResolvedValue({
        entityId: pt.id,
        hasFinalPdf: true,
        availability: 'registered_without_signed_url',
        message: 'Storage indisponível para emitir a URL segura.',
        url: null,
      });

      const { result } = renderHook(() => usePts());
      await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

      await act(async () => {
        if (action === 'download') {
          await result.current.handleDownloadPdf(pt.id);
        } else {
          await result.current.handlePrint(pt.id);
        }
      });

      expect(mockDownloadDraftPdf).not.toHaveBeenCalled();
      expect(openUrlInNewTab).not.toHaveBeenCalled();
      expect(openPdfForPrint).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('pt-final-123'));
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Storage indisponível'));
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('No canteiro, uma cópia gerada localmente não deve ser usada'),
      );
    },
  );

  it.each(['download', 'print'] as const)(
    'não gera PDF local ao %s uma PT encerrada sem PDF final registrado',
    async (action) => {
      const pt = {
        id: 'pt-final-sem-arquivo',
        titulo: 'PT encerrada sem arquivo',
        numero: '124',
        status: 'Encerrada',
        pdf_file_key: null,
      };

      mockFindOne.mockResolvedValue(pt);
      mockGetPdfAccess.mockResolvedValue({
        entityId: pt.id,
        hasFinalPdf: false,
        availability: 'not_emitted',
        message: 'A PT ainda não possui PDF final emitido.',
        url: null,
      });

      const { result } = renderHook(() => usePts());
      await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

      await act(async () => {
        if (action === 'download') {
          await result.current.handleDownloadPdf(pt.id);
        } else {
          await result.current.handlePrint(pt.id);
        }
      });

      expect(mockDownloadDraftPdf).not.toHaveBeenCalled();
      expect(openUrlInNewTab).not.toHaveBeenCalled();
      expect(openPdfForPrint).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('A PT ainda não possui PDF final emitido.'),
      );
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('pt-final-sem-arquivo'));
    },
  );

  it.each(['download', 'print'] as const)(
    'não gera prévia local ao %s quando o servidor informa artefato final indisponível',
    async (action) => {
      const pt = {
        id: 'pt-pendente-final-indisponivel',
        titulo: 'PT com acesso inconsistente',
        numero: '124-A',
        status: 'Pendente',
        pdf_file_key: null,
      };
      mockFindOne.mockResolvedValue(pt);
      mockGetPdfAccess.mockResolvedValue({
        entityId: pt.id,
        hasFinalPdf: true,
        availability: 'registered_without_signed_url',
        message: 'Artefato final sem URL temporária.',
        fileKey: 'companies/company-a/pts/pt-pendente-final-indisponivel/final.pdf',
        url: null,
      });

      const { result } = renderHook(() => usePts());
      await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

      await act(async () => {
        if (action === 'download') {
          await result.current.handleDownloadPdf(pt.id);
        } else {
          await result.current.handlePrint(pt.id);
        }
      });

      expect(mockDownloadDraftPdf).not.toHaveBeenCalled();
      expect(fetchGovernedPdfBlob).not.toHaveBeenCalled();
      expect(openUrlInNewTab).not.toHaveBeenCalled();
      expect(openPdfForPrint).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('Artefato final sem URL temporária.'),
      );
    },
  );

  it.each(['download', 'print'] as const)(
    'não reconstrói uma PT final se a consulta de acesso falhar durante %s',
    async (action) => {
      const pt = {
        id: 'pt-final-erro',
        titulo: 'PT final',
        numero: '126',
        status: 'Encerrada',
        pdf_file_key: 'companies/company-a/pts/pt-final-erro/final.pdf',
      };

      mockFindOne.mockResolvedValue(pt);
      mockGetPdfAccess.mockRejectedValue(new Error('Falha transitória do storage.'));

      const { result } = renderHook(() => usePts());
      await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

      await act(async () => {
        if (action === 'download') {
          await result.current.handleDownloadPdf(pt.id);
        } else {
          await result.current.handlePrint(pt.id);
        }
      });

      expect(mockDownloadDraftPdf).not.toHaveBeenCalled();
      expect(openUrlInNewTab).not.toHaveBeenCalled();
      expect(openPdfForPrint).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('pt-final-erro'));
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('Falha transitória na consulta'),
      );
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('Tente novamente mais tarde'),
      );
    },
  );

  it('mantém o envio de PT final ligado ao documento armazenado, sem reconstrução', async () => {
    const pt = {
      id: 'pt-final-email',
      titulo: 'PT final',
      numero: '127',
      status: 'Encerrada',
      pdf_file_key: 'companies/company-a/pts/pt-final-email/final.pdf',
    };

    mockFindOne.mockResolvedValue(pt);
    mockGetPdfAccess.mockResolvedValue({
      entityId: pt.id,
      hasFinalPdf: true,
      availability: 'registered_without_signed_url',
      message: 'Storage indisponível para emitir a URL segura.',
      fileKey: 'companies/company-a/pts/pt-final-email/final.pdf',
      url: null,
    });

    const { result } = renderHook(() => usePts());
    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

    await act(async () => result.current.handleSendEmail(pt.id));

    expect(mockDownloadDraftPdf).not.toHaveBeenCalled();
    expect(result.current.isMailModalOpen).toBe(true);
    expect(result.current.selectedDoc).toEqual(
      expect.objectContaining({
        storedDocument: {
          documentId: pt.id,
          documentType: 'PT',
        },
      }),
    );
  });

  it('usa a prévia em rascunho do servidor para enviar e-mail de PT pendente sem PDF final', async () => {
    const pt = {
      id: 'pt-draft-email',
      titulo: 'PT em rascunho',
      numero: '128',
      status: 'Pendente',
      pdf_file_key: null,
    };
    const draftBlob = new Blob(['server draft pdf'], { type: 'application/pdf' });
    mockFindOne.mockResolvedValue(pt);
    mockGetPdfAccess.mockResolvedValue({
      entityId: pt.id,
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: 'A PT ainda não possui PDF final emitido.',
      fileKey: null,
      url: null,
    });
    mockDownloadDraftPdf.mockResolvedValue({
      blob: draftBlob,
      filename: 'PT_128_10-07-2026.pdf',
    });

    const { result } = renderHook(() => usePts());
    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

    await act(async () => result.current.handleSendEmail(pt.id));

    expect(mockDownloadDraftPdf).toHaveBeenCalledWith(pt.id);
    expect(result.current.isMailModalOpen).toBe(true);
    expect(result.current.selectedDoc).toEqual({
      name: 'PT em rascunho',
      filename: 'PT_128_10-07-2026.pdf',
      base64: 'draft-base64-payload',
    });
  });

  it('bloqueia e-mail de PT encerrada sem PDF final registrado', async () => {
    const pt = {
      id: 'pt-closed-no-pdf-email',
      titulo: 'PT encerrada sem arquivo',
      numero: '128-B',
      status: 'Encerrada',
      pdf_file_key: null,
    };
    mockFindOne.mockResolvedValue(pt);
    mockGetPdfAccess.mockResolvedValue({
      entityId: pt.id,
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: 'A PT ainda não possui PDF final emitido.',
      fileKey: null,
      url: null,
    });

    const { result } = renderHook(() => usePts());
    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

    await act(async () => result.current.handleSendEmail(pt.id));

    expect(mockDownloadDraftPdf).not.toHaveBeenCalled();
    expect(result.current.isMailModalOpen).toBe(false);
    expect(result.current.selectedDoc).toBeNull();
    expect(toast.warning).toHaveBeenCalled();
  });

  it('só emite o PDF final no servidor após confirmar a primeira emissão', async () => {
    const pt = {
      id: 'pt-aprovada-emissao',
      titulo: 'PT aprovada',
      numero: '129',
      status: 'Aprovada',
      pdf_file_key: null,
    };
    mockFindOne.mockResolvedValue(pt);
    mockGetPdfAccess.mockResolvedValue({
      entityId: pt.id,
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: 'A PT ainda não possui PDF final emitido.',
      fileKey: null,
      url: null,
    });
    mockGenerateFinalPdf.mockResolvedValue({
      entityId: pt.id,
      hasFinalPdf: true,
      availability: 'ready',
      message: 'PDF final disponível.',
      fileKey: 'companies/company-a/pts/pt-aprovada-emissao/final.pdf',
      folderPath: 'companies/company-a/pts/pt-aprovada-emissao',
      originalName: 'PT_129.pdf',
      url: 'https://storage.sgs.invalid/final.pdf',
      generated: true,
    });

    const { result } = renderHook(() => usePts());
    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

    await act(async () => result.current.handleEmitGovernedPdf(pt.id));

    expect(mockGetPdfAccess).toHaveBeenCalledWith(pt.id);
    expect(mockGenerateFinalPdf).toHaveBeenCalledWith(pt.id);
  });

  it('não reemite PDF final quando o servidor já registra um artefato', async () => {
    const pt = {
      id: 'pt-final-nao-reemitir',
      titulo: 'PT já emitida',
      numero: '130',
      status: 'Aprovada',
      pdf_file_key: null,
    };
    mockFindOne.mockResolvedValue(pt);
    mockGetPdfAccess.mockResolvedValue({
      entityId: pt.id,
      hasFinalPdf: true,
      availability: 'ready',
      message: 'PDF final disponível.',
      fileKey: 'companies/company-a/pts/pt-final-nao-reemitir/final.pdf',
      url: 'https://storage.sgs.invalid/final.pdf?signature=synthetic',
    });

    const { result } = renderHook(() => usePts());
    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

    await act(async () => result.current.handleEmitGovernedPdf(pt.id));

    expect(mockGenerateFinalPdf).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('não existe PDF final registrado'),
    );
  });

  it.each(['download', 'print'] as const)(
    'consome o PDF final autenticado pelo blob no fluxo de %s',
    async (action) => {
      const signedUrl = 'https://storage.sgs.invalid/final.pdf?X-Amz-Signature=test';
      const createObjectURL = jest.fn(() => 'blob:pt-final-stored');
      const revokeObjectURL = jest.fn();
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: createObjectURL,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        value: revokeObjectURL,
      });
      const storedPdf = new Blob(['stored synthetic pdf'], { type: 'application/pdf' });
      const pt = {
        id: 'pt-final-125',
        titulo: 'PT governada',
        numero: '125',
        status: 'Encerrada',
        pdf_file_key: 'companies/company-a/pts/pt-final-125/final.pdf',
      };

      mockFindOne.mockResolvedValue(pt);
      mockGetPdfAccess.mockResolvedValue({
        entityId: pt.id,
        hasFinalPdf: true,
        availability: 'ready',
        message: 'PDF final disponível.',
        fileKey: 'companies/company-a/pts/pt-final-125/final.pdf',
        url: signedUrl,
      });
      jest.mocked(fetchGovernedPdfBlob).mockResolvedValue({
        blob: storedPdf,
        filename: 'PT_125.pdf',
      });

      const { result } = renderHook(() => usePts());
      await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

      jest.useFakeTimers();
      try {
        await act(async () => {
          if (action === 'download') {
            await result.current.handleDownloadPdf(pt.id);
          } else {
            await result.current.handlePrint(pt.id);
          }
        });

        if (action === 'download') {
          expect(openUrlInNewTab).toHaveBeenCalledWith('blob:pt-final-stored');
        } else {
          expect(openPdfForPrint).toHaveBeenCalledWith(
            'blob:pt-final-stored',
            expect.any(Function),
          );
        }
        expect(fetchGovernedPdfBlob).toHaveBeenCalledWith(signedUrl);
        expect(createObjectURL).toHaveBeenCalledWith(storedPdf);
        expect(mockDownloadDraftPdf).not.toHaveBeenCalled();
      } finally {
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    },
  );

  it('calcula prontidão de aprovação seguindo o conjunto unificado de regras de checklist', async () => {
    const { PT_CHECKLIST_CATALOG, PT_CHECKLIST_FIELDS } = await import('@/lib/pt-checklist-rules');
    const { usersService } = await import('@/services/usersService');
    (usersService.getWorkerTimelineById as jest.Mock).mockResolvedValue({
      status: { blocked: false, reasons: [] },
    });

    const checklists = Object.fromEntries(
      PT_CHECKLIST_FIELDS.map((field) => [
        field,
        PT_CHECKLIST_CATALOG[field].map((def) => ({
          id: def.id,
          pergunta: def.pergunta,
          ...(def.section ? { section: def.section } : {}),
          ...(def.secao ? { secao: def.secao } : {}),
          resposta:
            field === 'recomendacoes_gerais_checklist'
              ? 'Ciente'
              : def.kind === 'hazard' || def.requiresCategoryOnYes
                ? 'Não'
                : def.dependsOn
                  ? 'Não aplicável'
                  : 'Sim',
        })),
      ]),
    );
    // Sim em servico_quente_espaco_confinado sem espaco_confinado=true deve bloquear;
    // Não em item básico de análise rápida deve manter hasRapidRiskBlocker mesmo com observações.
    checklists.trabalho_quente_checklist = checklists.trabalho_quente_checklist!.map((item) =>
      item.id === 'servico_quente_espaco_confinado' ? { ...item, resposta: 'Sim' } : item,
    );
    checklists.analise_risco_rapida_checklist = checklists.analise_risco_rapida_checklist!.map(
      (item, index) => (index === 0 ? { ...item, resposta: 'Não' } : item),
    );

    mockFindOne.mockResolvedValue({
      id: 'pt-review-1',
      numero: 'PT-REV-1',
      titulo: 'Trabalho a quente',
      status: 'Pendente',
      company_id: 'company-a',
      site_id: 'site-a',
      responsavel_id: 'resp-1',
      executantes: [{ id: 'exec-1', nome: 'Executor 1' }],
      trabalho_altura: false,
      eletricidade: false,
      trabalho_quente: true,
      espaco_confinado: false,
      escavacao: false,
      analise_risco_rapida_observacoes: 'Texto que não deve desbloquear resposta Não',
      ...checklists,
    });
    mockFindByDocument.mockResolvedValue([{ user_id: 'exec-1' }]);

    const { result } = renderHook(() => usePts());
    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

    await act(async () => {
      await result.current.handlePrepareApproval('pt-review-1');
    });

    expect(mockLogPreApprovalReview).toHaveBeenCalledWith('pt-review-1', {
      stage: 'preview',
    });

    const review = result.current.approvalReviewById['pt-review-1'];
    expect(review).toBeDefined();
    expect(review?.readyForRelease).toBe(false);
    expect(review?.hasRapidRiskBlocker).toBe(true);
    expect(review?.adverseChecklistItems).toBe(2);
    expect(review?.blockers).toEqual(
      expect.arrayContaining([
        'Marque a categoria Espaço confinado: serviço a quente dentro de espaço confinado segue a NR-33.',
      ]),
    );
  });

  it('envia stage e checklist mínimos ao aprovar e popula approvalIssuesById a partir do erro AllExceptionsFilter', async () => {
    const { PT_CHECKLIST_CATALOG, PT_CHECKLIST_FIELDS } = await import('@/lib/pt-checklist-rules');
    const { usersService } = await import('@/services/usersService');
    (usersService.getWorkerTimelineById as jest.Mock).mockResolvedValue({
      status: { blocked: false, reasons: [] },
    });

    const checklists = Object.fromEntries(
      PT_CHECKLIST_FIELDS.map((field) => [
        field,
        PT_CHECKLIST_CATALOG[field].map((def) => ({
          id: def.id,
          pergunta: def.pergunta,
          ...(def.section ? { section: def.section } : {}),
          ...(def.secao ? { secao: def.secao } : {}),
          resposta:
            field === 'recomendacoes_gerais_checklist'
              ? 'Ciente'
              : def.kind === 'hazard' || def.requiresCategoryOnYes
                ? 'Não'
                : def.dependsOn
                  ? 'Não aplicável'
                  : 'Sim',
        })),
      ]),
    );

    mockFindOne.mockResolvedValue({
      id: 'pt-approve-blocked',
      numero: 'PT-APR-1',
      titulo: 'Trabalho a quente pronto na prévia',
      status: 'Pendente',
      company_id: 'company-a',
      site_id: 'site-a',
      responsavel_id: 'resp-1',
      executantes: [{ id: 'exec-1', nome: 'Executor 1' }],
      trabalho_altura: false,
      eletricidade: false,
      trabalho_quente: true,
      espaco_confinado: false,
      escavacao: false,
      ...checklists,
    });
    mockFindByDocument.mockResolvedValue([{ user_id: 'exec-1' }]);
    mockApprove.mockRejectedValueOnce({
      response: {
        status: 400,
        data: {
          message: 'A PT não pode ser aprovada. Corrija as pendências listadas.',
          error: {
            code: 'PT_APPROVAL_BLOCKED',
            details: {
              reasons: ['1 executante sem assinatura'],
            },
          },
        },
      },
    });

    const { result } = renderHook(() => usePts());
    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

    await act(async () => {
      await result.current.handlePrepareApproval('pt-approve-blocked');
    });

    expect(result.current.approvalReviewById['pt-approve-blocked']?.readyForRelease).toBe(true);
    mockLogPreApprovalReview.mockClear();

    act(() => {
      result.current.updateApprovalChecklist('pt-approve-blocked', 'reviewedReadiness', true);
      result.current.updateApprovalChecklist('pt-approve-blocked', 'reviewedWorkers', true);
      result.current.updateApprovalChecklist('pt-approve-blocked', 'confirmedRelease', true);
    });

    await act(async () => {
      await result.current.handleApprove('pt-approve-blocked');
    });

    expect(mockLogPreApprovalReview).toHaveBeenCalledWith('pt-approve-blocked', {
      stage: 'approval_requested',
      checklist: {
        reviewedReadiness: true,
        reviewedWorkers: true,
        confirmedRelease: true,
      },
    });
    expect(result.current.approvalIssuesById['pt-approve-blocked']).toEqual({
      code: 'PT_APPROVAL_BLOCKED',
      message: 'A PT não pode ser aprovada. Corrija as pendências listadas.',
      reasons: ['1 executante sem assinatura'],
    });
  });

  it('usa singular e plural corretos para assinaturas pendentes na prévia de aprovação', async () => {
    const { PT_CHECKLIST_CATALOG, PT_CHECKLIST_FIELDS } = await import('@/lib/pt-checklist-rules');
    const { usersService } = await import('@/services/usersService');
    (usersService.getWorkerTimelineById as jest.Mock).mockResolvedValue({
      status: { blocked: false, reasons: [] },
    });

    const checklists = Object.fromEntries(
      PT_CHECKLIST_FIELDS.map((field) => [
        field,
        PT_CHECKLIST_CATALOG[field].map((def) => ({
          id: def.id,
          pergunta: def.pergunta,
          ...(def.section ? { section: def.section } : {}),
          ...(def.secao ? { secao: def.secao } : {}),
          resposta:
            field === 'recomendacoes_gerais_checklist'
              ? 'Ciente'
              : def.kind === 'hazard' || def.requiresCategoryOnYes
                ? 'Não'
                : def.dependsOn
                  ? 'Não aplicável'
                  : 'Sim',
        })),
      ]),
    );

    mockFindByDocument.mockResolvedValue([]);
    mockFindOne.mockResolvedValueOnce({
      id: 'pt-sig-1',
      numero: 'PT-SIG-1',
      titulo: 'PT com 1 pendente',
      status: 'Pendente',
      company_id: 'company-a',
      site_id: 'site-a',
      responsavel_id: 'resp-1',
      executantes: [{ id: 'exec-1', nome: 'Executor 1' }],
      trabalho_altura: false,
      eletricidade: false,
      trabalho_quente: false,
      espaco_confinado: false,
      escavacao: false,
      ...checklists,
    });

    const { result } = renderHook(() => usePts());
    await waitFor(() => expect(mockFindPaginated).toHaveBeenCalled());

    await act(async () => {
      await result.current.handlePrepareApproval('pt-sig-1');
    });
    expect(result.current.approvalReviewById['pt-sig-1']?.blockers).toContain(
      '1 assinatura pendente.',
    );

    mockFindOne.mockResolvedValueOnce({
      id: 'pt-sig-2',
      numero: 'PT-SIG-2',
      titulo: 'PT com 2 pendentes',
      status: 'Pendente',
      company_id: 'company-a',
      site_id: 'site-a',
      responsavel_id: 'resp-1',
      executantes: [
        { id: 'exec-1', nome: 'Executor 1' },
        { id: 'exec-2', nome: 'Executor 2' },
      ],
      trabalho_altura: false,
      eletricidade: false,
      trabalho_quente: false,
      espaco_confinado: false,
      escavacao: false,
      ...checklists,
    });

    await act(async () => {
      await result.current.handlePrepareApproval('pt-sig-2');
    });
    expect(result.current.approvalReviewById['pt-sig-2']?.blockers).toContain(
      '2 assinaturas pendentes.',
    );
  });
});
