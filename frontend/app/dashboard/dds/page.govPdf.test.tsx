import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

jest.mock('@/services/ddsService', () => ({
  ddsService: {
    findPaginated: jest.fn(),
    listStoredFiles: jest.fn(),
    getObservabilityOverview: jest.fn(),
    getObservabilityAlertsPreview: jest.fn(),
    getPdfAccess: jest.fn(),
    findOne: jest.fn(),
    getValidationContext: jest.fn(),
    getApprovalFlow: jest.fn(),
    listSignatures: jest.fn(),
    listVideoAttachments: jest.fn(),
    generateFinalPdf: jest.fn(),
    downloadDraftPdf: jest.fn(),
  },
  DDS_STATUS_LABEL: {
    rascunho: 'Rascunho',
    publicado: 'Publicado',
    auditado: 'Auditado',
    arquivado: 'Arquivado',
  },
  DDS_STATUS_COLORS: {
    rascunho: '',
    publicado: '',
    auditado: '',
    arquivado: '',
  },
  DDS_ALLOWED_TRANSITIONS: {
    rascunho: ['publicado', 'arquivado'],
    publicado: ['arquivado'],
    auditado: ['arquivado'],
    arquivado: [],
  },
}));

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/dashboard/dds',
  useSearchParams: () => ({ get: () => null }),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: Record<string, unknown>) =>
    require('react').createElement('a', { href, ...props }, children),
}));

jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: () => {
    const React = require('react');
    return (props: Record<string, any>) =>
      React.createElement('div', {
        'data-testid': 'send-mail-modal',
        'data-is-open': String(Boolean(props.isOpen)),
        'data-stored-document-id': props.storedDocument?.documentId ?? '',
        'data-base64': props.base64 ?? '',
      });
  },
}));

jest.mock('@/hooks/useDebounce', () => ({
  useDebounce: (value: unknown) => value,
}));

jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));

jest.mock('@/hooks/useSingleFlightGuard', () => ({
  useSingleFlightGuard: () => ({ tryStart: () => true, finish: jest.fn() }),
}));

jest.mock('@/components/ui/responsive-data-list', () => ({
  ResponsiveDataList: ({
    items,
    getKey,
    mobile,
    empty,
  }: {
    items: unknown[];
    getKey: (item: unknown, index: number) => string;
    mobile: (item: unknown, index: number) => unknown;
    empty?: unknown;
  }) => {
    const React = require('react');
    return items.length
      ? React.createElement(
          'div',
          null,
          ...items.map((item, index) =>
            React.createElement(React.Fragment, { key: getKey(item, index) }, mobile(item, index)),
          ),
        )
      : (empty ?? null);
  },
}));

jest.mock('@/lib/print-utils', () => ({
  openPdfForPrint: jest.fn(),
  openUrlInNewTab: jest.fn(),
}));

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    info: jest.fn(),
    success: jest.fn(),
    warning: jest.fn(),
  },
}));

const DdsPage = require('./page').default;
const { ddsService } = require('@/services/ddsService');
const { openPdfForPrint, openUrlInNewTab } = require('@/lib/print-utils');
const { toast } = require('sonner');

type DdsServiceMock = {
  findPaginated: jest.Mock;
  listStoredFiles: jest.Mock;
  getObservabilityOverview: jest.Mock;
  getObservabilityAlertsPreview: jest.Mock;
  getPdfAccess: jest.Mock;
  findOne: jest.Mock;
  getValidationContext: jest.Mock;
  getApprovalFlow: jest.Mock;
  listSignatures: jest.Mock;
  listVideoAttachments: jest.Mock;
  generateFinalPdf: jest.Mock;
  downloadDraftPdf: jest.Mock;
};

const service = ddsService as unknown as DdsServiceMock;
const mockOpenPdfForPrint = openPdfForPrint as jest.Mock;
const mockOpenUrlInNewTab = openUrlInNewTab as jest.Mock;
const mockToast = toast as unknown as Record<string, jest.Mock>;

const DDS_ID = 'dds-synthetic-001';
const FINAL_PDF_URL = 'https://storage.invalid/synthetic/final.pdf';
const ACCESS_MESSAGE = 'PDF governado indisponível no fixture sintético.';

function makeDds(
  status: 'rascunho' | 'publicado' | 'auditado' | 'arquivado' = 'auditado',
  overrides: Record<string, unknown> = {},
) {
  return {
    id: DDS_ID,
    tema: 'DDS sintético de regressão',
    data: '2026-12-02',
    status,
    company_id: 'company-synthetic',
    site_id: 'site-synthetic',
    facilitador_id: 'user-synthetic',
    created_at: '2026-12-02T12:00:00.000Z',
    updated_at: '2026-12-02T12:00:00.000Z',
    ...overrides,
  };
}

function access(overrides: Record<string, unknown> = {}) {
  return {
    ddsId: DDS_ID,
    hasFinalPdf: true,
    availability: 'ready',
    message: 'PDF sintético disponível.',
    degraded: false,
    fileKey: 'synthetic/dds/final.pdf',
    folderPath: 'synthetic/dds',
    originalName: 'DDS-sintetico.pdf',
    url: FINAL_PDF_URL,
    ...overrides,
  };
}

function noAccess(overrides: Record<string, unknown> = {}) {
  return access({
    hasFinalPdf: false,
    availability: 'not_emitted',
    message: ACCESS_MESSAGE,
    degraded: false,
    fileKey: null,
    folderPath: null,
    originalName: null,
    url: null,
    ...overrides,
  });
}

let latestDds: ReturnType<typeof makeDds>;

async function renderDds(dds = makeDds(), storedFiles: unknown[] = []) {
  latestDds = dds;
  service.findPaginated.mockResolvedValue({ data: [dds], total: 1, lastPage: 1 });
  service.listStoredFiles.mockResolvedValue(storedFiles);
  service.getObservabilityOverview.mockResolvedValue(null);
  service.getObservabilityAlertsPreview.mockResolvedValue(null);
  service.getPdfAccess.mockResolvedValue(noAccess());
  service.findOne.mockImplementation(async () => latestDds);
  service.getValidationContext.mockResolvedValue({
    documentCode: 'DDS-SYNTHETIC-001',
    token: 'synthetic-validation-token',
  });
  service.getApprovalFlow.mockResolvedValue({ status: 'approved' });
  service.listSignatures.mockResolvedValue([]);
  service.listVideoAttachments.mockResolvedValue([]);
  service.generateFinalPdf.mockResolvedValue({
    ...access(),
    generated: true,
    message: 'PDF final do DDS emitido e registrado com sucesso.',
  });
  service.downloadDraftPdf.mockResolvedValue(
    new Blob(['%PDF-1.4 draft'], { type: 'application/pdf' }),
  );
  return render(<DdsPage />);
}

beforeEach(() => {
  jest.clearAllMocks();
  service.findPaginated.mockReset();
  service.listStoredFiles.mockReset();
  service.getObservabilityOverview.mockReset();
  service.getObservabilityAlertsPreview.mockReset();
  service.getPdfAccess.mockReset();
  service.findOne.mockReset();
  service.getValidationContext.mockReset();
  service.getApprovalFlow.mockReset();
  service.listSignatures.mockReset();
  service.listVideoAttachments.mockReset();
  service.generateFinalPdf.mockReset();
  service.downloadDraftPdf.mockReset();
  mockOpenPdfForPrint.mockReset();
  mockOpenUrlInNewTab.mockReset();
  Object.values(mockToast).forEach((mock) => mock.mockReset());
});

afterEach(cleanup);

describe('DDS-GOV-001–010 — PDF oficial e fallback local', () => {
  it('DDS-GOV-001 abre o artefato original e prepara e-mail com storedDocument', async () => {
    const dds = makeDds('auditado', { pdf_file_key: 'synthetic/dds/final.pdf' });
    await renderDds(dds);
    service.getPdfAccess.mockResolvedValue(access());

    fireEvent.click(await screen.findByRole('button', { name: 'Imprimir' }));
    await waitFor(() =>
      expect(mockOpenPdfForPrint).toHaveBeenCalledWith(FINAL_PDF_URL, expect.any(Function)),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    const modal = await screen.findByTestId('send-mail-modal');
    expect(modal).toHaveAttribute('data-is-open', 'true');
    expect(modal).toHaveAttribute('data-stored-document-id', DDS_ID);
    expect(modal).toHaveAttribute('data-base64', '');
    expect(service.downloadDraftPdf).not.toHaveBeenCalled();
  });

  it('DDS-GOV-002 não gera PDF local nem abre e-mail para documento final sem artefato', async () => {
    await renderDds(makeDds('publicado'));

    fireEvent.click(await screen.findByRole('button', { name: 'Imprimir' }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(2));

    expect(service.downloadDraftPdf).not.toHaveBeenCalled();
    expect(mockOpenPdfForPrint).not.toHaveBeenCalled();
    expect(screen.queryByTestId('send-mail-modal')).not.toBeInTheDocument();
  });

  it('DDS-GOV-003 falha fechado ao abrir quando o PDF existe sem URL assinada', async () => {
    const dds = makeDds('auditado', { pdf_file_key: 'synthetic/dds/final.pdf' });
    await renderDds(dds);
    service.getPdfAccess.mockResolvedValue(
      access({
        availability: 'registered_without_signed_url',
        message: ACCESS_MESSAGE,
        degraded: true,
        url: null,
      }),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Abrir PDF final' }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());

    expect(service.generateFinalPdf).not.toHaveBeenCalled();
    expect(mockOpenUrlInNewTab).not.toHaveBeenCalled();
  });

  it('DDS-GOV-004 não imprime cópia local quando o acesso governado está indisponível ou inconsistente', async () => {
    const dds = makeDds('auditado', { pdf_file_key: 'synthetic/dds/final.pdf' });
    await renderDds(dds);
    service.getPdfAccess.mockResolvedValue(
      access({
        hasFinalPdf: false,
        availability: 'ready',
        message: ACCESS_MESSAGE,
      }),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Imprimir' }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());

    expect(service.downloadDraftPdf).not.toHaveBeenCalled();
    expect(mockOpenPdfForPrint).not.toHaveBeenCalled();
  });

  it('DDS-GOV-005 não reconstrói download final e apresenta a mensagem de indisponibilidade', async () => {
    const storedFile = {
      ddsId: DDS_ID,
      tema: 'DDS sintético de regressão',
      data: '2026-12-02',
      companyId: 'company-synthetic',
      siteId: 'site-synthetic',
      siteName: 'Obra sintética',
      fileKey: 'synthetic/dds/final.pdf',
      folderPath: 'synthetic/dds',
      originalName: 'DDS-sintetico.pdf',
    };
    await renderDds(makeDds('auditado'), [storedFile]);
    service.getPdfAccess.mockResolvedValue(
      access({
        availability: 'registered_without_signed_url',
        message: ACCESS_MESSAGE,
        degraded: true,
        url: null,
      }),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Baixar' }));
    await waitFor(() => expect(mockToast.info).toHaveBeenCalledWith(ACCESS_MESSAGE));

    expect(mockOpenUrlInNewTab).not.toHaveBeenCalled();
    expect(service.generateFinalPdf).not.toHaveBeenCalled();
  });

  it('DDS-GOV-006 não abre o modal nem cria base64 quando o PDF final não pode ser acessado', async () => {
    const dds = makeDds('auditado', { pdf_file_key: 'synthetic/dds/final.pdf' });
    await renderDds(dds);
    service.getPdfAccess.mockResolvedValue(
      access({
        availability: 'registered_without_signed_url',
        message: ACCESS_MESSAGE,
        degraded: true,
        url: null,
      }),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(mockToast.warning).toHaveBeenCalledWith(ACCESS_MESSAGE));

    expect(screen.queryByTestId('send-mail-modal')).not.toBeInTheDocument();
    expect(service.downloadDraftPdf).not.toHaveBeenCalled();
  });

  it("DDS-GOV-007 usa a prévia de rascunho do servidor para DDS em rascunho", async () => {
    await renderDds(makeDds('rascunho'));

    fireEvent.click(await screen.findByRole('button', { name: 'Imprimir' }));
    await waitFor(() => expect(service.downloadDraftPdf).toHaveBeenCalledWith(DDS_ID));

    expect(mockOpenPdfForPrint).toHaveBeenCalledWith('blob:jest-object-url', expect.any(Function));
  });

  it('DDS-GOV-008 bloqueia fallback quando o status muda para auditado durante a resolução', async () => {
    await renderDds(makeDds('rascunho'));
    latestDds = makeDds('auditado');

    fireEvent.click(await screen.findByRole('button', { name: 'Imprimir' }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());

    expect(service.downloadDraftPdf).not.toHaveBeenCalled();
    expect(mockOpenPdfForPrint).not.toHaveBeenCalled();
  });

  it('DDS-GOV-009 emite o PDF final no servidor uma vez e abre a URL retornada', async () => {
    const dds = makeDds('auditado');
    await renderDds(dds);
    service.getPdfAccess.mockResolvedValueOnce(noAccess());

    fireEvent.click(await screen.findByRole('button', { name: 'Emitir PDF final' }));
    await waitFor(() => expect(mockOpenUrlInNewTab).toHaveBeenCalledWith(FINAL_PDF_URL));

    expect(service.generateFinalPdf).toHaveBeenCalledTimes(1);
    expect(service.generateFinalPdf).toHaveBeenCalledWith(DDS_ID);
  });

  it('DDS-GOV-010 não apresenta cópia local nem falso sucesso quando a geração no servidor falha', async () => {
    await renderDds(makeDds('auditado'));
    service.getPdfAccess.mockResolvedValue(noAccess());
    service.generateFinalPdf.mockRejectedValue(new Error('Falha sintética na geração'));

    fireEvent.click(await screen.findByRole('button', { name: 'Emitir PDF final' }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());

    expect(service.generateFinalPdf).toHaveBeenCalledTimes(1);
    expect(mockOpenUrlInNewTab).not.toHaveBeenCalled();
    expect(mockOpenPdfForPrint).not.toHaveBeenCalled();
    expect(screen.queryByTestId('send-mail-modal')).not.toBeInTheDocument();
  });
});
