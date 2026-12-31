import { act, renderHook, waitFor } from '@testing-library/react';
import type { Did, DidPdfAccess } from '@/services/didsService';
import { useDids } from './useDids';

const mockFindPaginated = jest.fn();
const mockFindOne = jest.fn();
const mockGetPdfAccess = jest.fn();
const mockGenerateFinalPdf = jest.fn();
const mockDownloadDraftPdf = jest.fn();
const mockFetchGovernedPdfBlob = jest.fn();
const mockOpenPdfForPrint = jest.fn();
const mockOpenUrlInNewTab = jest.fn();
const mockToastError = jest.fn();
const mockToastWarning = jest.fn();

jest.mock('@/services/didsService', () => ({
  DID_ALLOWED_TRANSITIONS: {
    rascunho: ['alinhado'],
    alinhado: ['executado'],
    executado: ['arquivado'],
    arquivado: [],
  },
  DID_STATUS_LABEL: {
    rascunho: 'Rascunho',
    alinhado: 'Alinhado',
    executado: 'Executado',
    arquivado: 'Arquivado',
  },
  didsService: {
    findPaginated: (...args: unknown[]) => mockFindPaginated(...args),
    findOne: (...args: unknown[]) => mockFindOne(...args),
    getPdfAccess: (...args: unknown[]) => mockGetPdfAccess(...args),
    generateFinalPdf: (...args: unknown[]) => mockGenerateFinalPdf(...args),
    downloadDraftPdf: (...args: unknown[]) => mockDownloadDraftPdf(...args),
  },
}));

jest.mock('@/lib/pdf/fetchGovernedPdfBlob', () => ({
  fetchGovernedPdfBlob: (...args: unknown[]) =>
    mockFetchGovernedPdfBlob(...args),
}));

jest.mock('@/lib/print-utils', () => ({
  openPdfForPrint: (...args: unknown[]) => mockOpenPdfForPrint(...args),
  openUrlInNewTab: (...args: unknown[]) => mockOpenUrlInNewTab(...args),
}));

jest.mock('sonner', () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    warning: (...args: unknown[]) => mockToastWarning(...args),
    info: jest.fn(),
    success: jest.fn(),
  },
}));

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn() },
}));

const makeDid = (overrides: Partial<Did> = {}): Did => ({
  id: 'did-1',
  titulo: 'Diálogo de Início do Dia',
  descricao: null,
  data: '2026-12-04',
  turno: null,
  frente_trabalho: null,
  atividade_principal: 'Atividade sintética',
  atividades_planejadas: 'Execução de teste',
  riscos_operacionais: 'Nenhum dado real',
  controles_planejados: 'Controle sintético',
  epi_epc_aplicaveis: null,
  observacoes: null,
  company_id: 'company-test',
  site_id: 'site-test',
  responsavel_id: 'user-test',
  participants: [],
  pdf_file_key: null,
  pdf_folder_path: null,
  pdf_original_name: null,
  status: 'rascunho',
  created_at: '2026-12-04T12:00:00.000Z',
  updated_at: '2026-12-04T12:00:00.000Z',
  ...overrides,
});

const makeAccess = (overrides: Partial<DidPdfAccess> = {}): DidPdfAccess => ({
  didId: 'did-1',
  hasFinalPdf: false,
  availability: 'not_emitted',
  message: null,
  fileKey: null,
  folderPath: null,
  originalName: null,
  url: null,
  degraded: false,
  ...overrides,
});

describe('useDids governança do PDF', () => {
  let did: Did;

  beforeEach(() => {
    jest.clearAllMocks();
    did = makeDid();
    mockFindPaginated.mockResolvedValue({ data: [did], total: 1, lastPage: 1 });
    mockFindOne.mockResolvedValue(did);
    mockGetPdfAccess.mockResolvedValue(makeAccess());
    mockGenerateFinalPdf.mockResolvedValue({
      ...makeAccess({
        hasFinalPdf: true,
        availability: 'ready',
        fileKey: 'stored-key',
        url: '/storage/download/one-time-token',
      }),
      generated: true,
    });
    mockDownloadDraftPdf.mockResolvedValue(
      new Blob(['%PDF-draft'], { type: 'application/pdf' }),
    );
    mockFetchGovernedPdfBlob.mockResolvedValue({
      blob: new Blob(['stored-pdf'], { type: 'application/pdf' }),
      filename: 'DID-final.pdf',
    });
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: jest.fn(() => 'blob:did-pdf'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: jest.fn(),
    });
  });

  it('não regenera um PDF final quando o artefato governado está indisponível', async () => {
    did = makeDid({ status: 'executado', pdf_file_key: 'stored-key' });
    mockFindPaginated.mockResolvedValue({ data: [did], total: 1, lastPage: 1 });
    mockGetPdfAccess.mockResolvedValue(
      makeAccess({
        hasFinalPdf: true,
        availability: 'registered_without_signed_url',
        message: 'Artefato armazenado indisponível.',
        fileKey: 'stored-key',
        degraded: true,
      }),
    );

    const { result } = renderHook(() => useDids({ canManageDids: true }));
    await waitFor(() => expect(result.current.dids).toHaveLength(1));

    await act(async () => {
      await result.current.handleOpenGovernedPdf(did);
    });

    expect(mockGenerateFinalPdf).not.toHaveBeenCalled();
    expect(mockFetchGovernedPdfBlob).not.toHaveBeenCalled();
    expect(mockOpenUrlInNewTab).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalled();
  });

  it('abre o artefato final armazenado usando o cliente autenticado', async () => {
    did = makeDid({ status: 'executado', pdf_file_key: 'stored-key' });
    mockFindPaginated.mockResolvedValue({ data: [did], total: 1, lastPage: 1 });
    mockGetPdfAccess.mockResolvedValue(
      makeAccess({
        hasFinalPdf: true,
        availability: 'ready',
        fileKey: 'stored-key',
        url: '/storage/download/one-time-token',
      }),
    );

    const { result } = renderHook(() => useDids({ canManageDids: true }));
    await waitFor(() => expect(result.current.dids).toHaveLength(1));

    await act(async () => {
      await result.current.handleOpenGovernedPdf(did);
    });

    expect(mockFetchGovernedPdfBlob).toHaveBeenCalledWith(
      '/storage/download/one-time-token',
    );
    expect(mockOpenUrlInNewTab).toHaveBeenCalledWith('blob:did-pdf');
    expect(mockGenerateFinalPdf).not.toHaveBeenCalled();
  });

  it('não substitui um PDF final sem URL por uma prévia ao imprimir', async () => {
    did = makeDid({ status: 'executado', pdf_file_key: 'stored-key' });
    mockFindPaginated.mockResolvedValue({ data: [did], total: 1, lastPage: 1 });
    mockGetPdfAccess.mockResolvedValue(
      makeAccess({
        hasFinalPdf: true,
        availability: 'registered_without_signed_url',
        fileKey: 'stored-key',
        message: 'Artefato armazenado indisponível.',
      }),
    );

    const { result } = renderHook(() => useDids({ canManageDids: true }));
    await waitFor(() => expect(result.current.dids).toHaveLength(1));

    await act(async () => {
      await result.current.handlePrint(did);
    });

    expect(mockGenerateFinalPdf).not.toHaveBeenCalled();
    expect(mockFetchGovernedPdfBlob).not.toHaveBeenCalled();
    expect(mockOpenPdfForPrint).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalled();
  });

  it('usa o artefato final armazenado para impressão', async () => {
    did = makeDid({ status: 'executado', pdf_file_key: 'stored-key' });
    mockFindPaginated.mockResolvedValue({ data: [did], total: 1, lastPage: 1 });
    mockGetPdfAccess.mockResolvedValue(
      makeAccess({
        hasFinalPdf: true,
        availability: 'ready',
        fileKey: 'stored-key',
        url: '/storage/download/one-time-token',
      }),
    );

    const { result } = renderHook(() => useDids({ canManageDids: true }));
    await waitFor(() => expect(result.current.dids).toHaveLength(1));

    await act(async () => {
      await result.current.handlePrint(did);
    });

    expect(mockFetchGovernedPdfBlob).toHaveBeenCalledWith(
      '/storage/download/one-time-token',
    );
    expect(mockOpenPdfForPrint).toHaveBeenCalledWith(
      'blob:did-pdf',
      expect.any(Function),
    );
    expect(mockGenerateFinalPdf).not.toHaveBeenCalled();
  });

  it('baixa prévia com marca d’água no servidor para um DID ainda em rascunho', async () => {
    const { result } = renderHook(() => useDids({ canManageDids: true }));
    await waitFor(() => expect(result.current.dids).toHaveLength(1));

    await act(async () => {
      await result.current.handlePrint(did);
    });

    expect(mockDownloadDraftPdf).toHaveBeenCalledWith('did-1');
    expect(mockGenerateFinalPdf).not.toHaveBeenCalled();
    expect(mockOpenPdfForPrint).toHaveBeenCalledWith(
      'blob:did-pdf',
      expect.any(Function),
    );
  });

  it('emite PDF final no servidor ao abrir DID alinhado sem PDF emitido', async () => {
    did = makeDid({ status: 'alinhado', pdf_file_key: null });
    mockFindPaginated.mockResolvedValue({ data: [did], total: 1, lastPage: 1 });
    mockGetPdfAccess.mockResolvedValue(makeAccess());

    const { result } = renderHook(() => useDids({ canManageDids: true }));
    await waitFor(() => expect(result.current.dids).toHaveLength(1));

    await act(async () => {
      await result.current.handleOpenGovernedPdf(did);
    });

    expect(mockGenerateFinalPdf).toHaveBeenCalledWith('did-1');
    expect(mockFetchGovernedPdfBlob).toHaveBeenCalledWith(
      '/storage/download/one-time-token',
    );
  });

  it('não emite PDF novo para permitir o envio por e-mail', async () => {
    const { result } = renderHook(() => useDids({ canManageDids: true }));
    await waitFor(() => expect(result.current.dids).toHaveLength(1));

    await act(async () => {
      await result.current.handleEmail(did);
    });

    expect(mockGenerateFinalPdf).not.toHaveBeenCalled();
    expect(result.current.isMailModalOpen).toBe(false);
    expect(mockToastWarning).toHaveBeenCalled();
  });

  it('prepara e-mail com referência ao artefato final armazenado', async () => {
    did = makeDid({ status: 'executado', pdf_file_key: 'stored-key' });
    mockFindPaginated.mockResolvedValue({ data: [did], total: 1, lastPage: 1 });
    mockGetPdfAccess.mockResolvedValue(
      makeAccess({
        hasFinalPdf: true,
        availability: 'registered_without_signed_url',
        fileKey: 'stored-key',
        originalName: 'DID-final.pdf',
        degraded: true,
      }),
    );

    const { result } = renderHook(() => useDids({ canManageDids: true }));
    await waitFor(() => expect(result.current.dids).toHaveLength(1));

    await act(async () => {
      await result.current.handleEmail(did);
    });

    expect(result.current.isMailModalOpen).toBe(true);
    expect(result.current.selectedDoc).toMatchObject({
      filename: 'DID-final.pdf',
      storedDocument: { documentId: 'did-1', documentType: 'DID' },
    });
    expect(mockGenerateFinalPdf).not.toHaveBeenCalled();
  });
});
