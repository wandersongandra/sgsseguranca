import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Report, ReportPdfAccess } from '@/services/reportsService';

const mockResolveCompanyLogoDataUrl = jest.fn<Promise<string | null>, []>();
const mockGenerateMonthlyReportPdf = jest.fn();
const mockOpenPdfForPrint = jest.fn();

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    hasPermission: () => true,
    user: {
      id: 'user-synthetic-1',
      company_id: 'company-synthetic-1',
      company: {
        id: 'company-synthetic-1',
        razao_social: 'Empresa Sintética LTDA',
      },
    },
  }),
}));

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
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
    return (props: Record<string, unknown>) =>
      React.createElement('div', {
        'data-testid': 'send-mail-modal',
        'data-is-open': String(Boolean(props.isOpen)),
        'data-stored-document-id':
          (props.storedDocument as { documentId?: string } | undefined)?.documentId ?? '',
        'data-stored-document-type':
          (props.storedDocument as { documentType?: string } | undefined)?.documentType ?? '',
        'data-base64': String(props.base64 ?? ''),
      });
  },
}));

jest.mock('@/services/reportsService', () => ({
  reportsService: {
    findPaginated: jest.fn(),
    getQueueStats: jest.fn(),
    getJobs: jest.fn(),
    getPdfAccess: jest.fn(),
    generate: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('@/services/mailLogsService', () => ({
  mailLogsService: {
    list: jest.fn(),
    exportCsv: jest.fn(),
  },
}));

jest.mock('@/lib/selectedTenantStore', () => ({
  selectedTenantStore: {
    get: jest.fn(() => null),
  },
}));

jest.mock('@/lib/print-utils', () => ({
  openPdfForPrint: (...args: unknown[]) => mockOpenPdfForPrint(...args),
}));

jest.mock('@/lib/pdf/pdfFile', () => ({
  base64ToPdfBlob: jest.fn(
    () => new Blob(['synthetic-pdf'], { type: 'application/pdf' }),
  ),
}));

jest.mock('@/lib/pdf/companyLogo', () => ({
  resolveCompanyLogoDataUrl: () => mockResolveCompanyLogoDataUrl(),
}));

jest.mock('@/lib/pdf/monthlyReportGenerator', () => ({
  generateMonthlyReportPdf: (...args: unknown[]) =>
    mockGenerateMonthlyReportPdf(...args),
}));

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    info: jest.fn(),
    success: jest.fn(),
    warning: jest.fn(),
  },
}));

import ReportsPage from './page';
import { reportsService } from '@/services/reportsService';
import { mailLogsService } from '@/services/mailLogsService';
import { toast } from 'sonner';

const mockReportsService = reportsService as jest.Mocked<typeof reportsService>;
const mockMailLogsService = mailLogsService as jest.Mocked<typeof mailLogsService>;
const mockToast = toast as unknown as Record<string, jest.Mock>;

const REPORT_ID = 'report-synthetic-001';
const OFFICIAL_PDF_URL = 'https://storage.invalid/synthetic/relatorio-mensal.pdf';
const SYNTHETIC_LOGO = 'data:image/png;base64,SYNTHETIC_LOGO_DATA';
const NOT_EMITTED_MESSAGE =
  'O relatório mensal ainda não possui PDF final emitido. Gere o documento oficial para habilitar envio governado.';
const DEGRADED_MESSAGE =
  'O PDF final governado está temporariamente indisponível no armazenamento.';

const baseReport: Report = {
  id: REPORT_ID,
  titulo: 'Relatório Mensal 03/2026',
  mes: 3,
  ano: 2026,
  estatisticas: {
    aprs_count: 5,
    pts_count: 3,
    dds_count: 7,
    checklists_count: 9,
    trainings_count: 4,
    epis_expired_count: 0,
  },
  analise_gandra: 'Análise sintética do período.',
  created_at: '2026-03-31T12:00:00.000Z',
};

function makePdfAccess(overrides: Partial<ReportPdfAccess> = {}): ReportPdfAccess {
  return {
    entityId: REPORT_ID,
    hasFinalPdf: true,
    availability: 'ready',
    message: 'PDF final governado disponível para acesso.',
    degraded: false,
    fileKey: 'synthetic/reports/relatorio-mensal.pdf',
    folderPath: 'synthetic/reports',
    originalName: 'relatorio-mensal-oficial.pdf',
    fileHash: 'abc123',
    documentCode: 'RPT-2026-03-0001',
    url: OFFICIAL_PDF_URL,
    ...overrides,
  };
}

async function renderReportsPage() {
  mockReportsService.findPaginated.mockResolvedValue({
    data: [baseReport],
    total: 1,
    page: 1,
    lastPage: 1,
  });
  mockReportsService.getQueueStats.mockResolvedValue({
    active: 0,
    waiting: 0,
    completed: 1,
    failed: 0,
    delayed: 0,
    total: 1,
  });
  mockReportsService.getJobs.mockResolvedValue({ items: [] });
  mockMailLogsService.list.mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    pageSize: 8,
  });

  render(<ReportsPage />);
  await screen.findByText(baseReport.titulo);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockResolveCompanyLogoDataUrl.mockResolvedValue(SYNTHETIC_LOGO);
  mockGenerateMonthlyReportPdf.mockReturnValue({
    filename: 'Relatorio_SGS_Gestao_Seguranca_Trabalho_3_2026.pdf',
    base64: 'U1lOVEhFVElDX1BERg==',
  });
});

afterEach(cleanup);

describe('ReportsPage — cópia local de relatório mensal, logo e envio por e-mail', () => {
  it('download sem PDF oficial carrega a logo antes do gerador e gera cópia local marcada como rascunho', async () => {
    const callOrder: string[] = [];
    mockResolveCompanyLogoDataUrl.mockImplementation(async () => {
      callOrder.push('resolveCompanyLogoDataUrl');
      return SYNTHETIC_LOGO;
    });
    mockGenerateMonthlyReportPdf.mockImplementation(() => {
      callOrder.push('generateMonthlyReportPdf');
      return {
        filename: 'Relatorio_SGS_Gestao_Seguranca_Trabalho_3_2026.pdf',
        base64: 'U1lOVEhFVElDX1BERg==',
      };
    });
    mockReportsService.getPdfAccess.mockResolvedValue(
      makePdfAccess({
        hasFinalPdf: false,
        availability: 'not_emitted',
        url: null,
        fileKey: null,
        originalName: null,
        message: NOT_EMITTED_MESSAGE,
      }),
    );

    const anchorClickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    try {
      await renderReportsPage();
      fireEvent.click(screen.getByRole('button', { name: 'Baixar relatório' }));

      await waitFor(() =>
        expect(mockGenerateMonthlyReportPdf).toHaveBeenCalledTimes(1),
      );

      expect(callOrder).toEqual([
        'resolveCompanyLogoDataUrl',
        'generateMonthlyReportPdf',
      ]);
      expect(mockGenerateMonthlyReportPdf).toHaveBeenCalledWith(
        expect.objectContaining({
          id: REPORT_ID,
          companyName: 'Empresa Sintética LTDA',
          companyLogoUrl: SYNTHETIC_LOGO,
        }),
        {
          save: false,
          output: 'base64',
          draftWatermark: true,
        },
      );
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(mockToast.warning).toHaveBeenCalledWith(NOT_EMITTED_MESSAGE);
    } finally {
      anchorClickSpy.mockRestore();
    }
  });

  it('impressão sem PDF oficial carrega a logo antes do gerador e imprime cópia local marcada como rascunho', async () => {
    const callOrder: string[] = [];
    mockResolveCompanyLogoDataUrl.mockImplementation(async () => {
      callOrder.push('resolveCompanyLogoDataUrl');
      return SYNTHETIC_LOGO;
    });
    mockGenerateMonthlyReportPdf.mockImplementation(() => {
      callOrder.push('generateMonthlyReportPdf');
      return {
        filename: 'Relatorio_SGS_Gestao_Seguranca_Trabalho_3_2026.pdf',
        base64: 'U1lOVEhFVElDX1BERg==',
      };
    });
    mockReportsService.getPdfAccess.mockResolvedValue(
      makePdfAccess({
        hasFinalPdf: false,
        availability: 'not_emitted',
        url: null,
        fileKey: null,
        originalName: null,
        message: NOT_EMITTED_MESSAGE,
      }),
    );

    await renderReportsPage();
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir relatório' }));

    await waitFor(() =>
      expect(mockOpenPdfForPrint).toHaveBeenCalledWith(
        'blob:jest-object-url',
        expect.any(Function),
      ),
    );

    expect(callOrder).toEqual([
      'resolveCompanyLogoDataUrl',
      'generateMonthlyReportPdf',
    ]);
    expect(mockGenerateMonthlyReportPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        id: REPORT_ID,
        companyLogoUrl: SYNTHETIC_LOGO,
      }),
      {
        save: false,
        output: 'base64',
        draftWatermark: true,
      },
    );
  });

  it('download e impressão com PDF oficial pronto usam o artefato oficial sem gerar cópia local', async () => {
    mockReportsService.getPdfAccess.mockResolvedValue(makePdfAccess());
    const anchorClickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    try {
      await renderReportsPage();

      fireEvent.click(screen.getByRole('button', { name: 'Baixar relatório' }));
      await waitFor(() => expect(mockToast.success).toHaveBeenCalled());

      fireEvent.click(screen.getByRole('button', { name: 'Imprimir relatório' }));
      await waitFor(() =>
        expect(mockOpenPdfForPrint).toHaveBeenCalledWith(
          OFFICIAL_PDF_URL,
          expect.any(Function),
        ),
      );

      expect(mockResolveCompanyLogoDataUrl).not.toHaveBeenCalled();
      expect(mockGenerateMonthlyReportPdf).not.toHaveBeenCalled();
    } finally {
      anchorClickSpy.mockRestore();
    }
  });

  it('e-mail envia apenas o PDF oficial quando disponível (storedDocument sem base64)', async () => {
    mockReportsService.getPdfAccess.mockResolvedValue(makePdfAccess());

    await renderReportsPage();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar relatório' }));

    const modal = await screen.findByTestId('send-mail-modal');
    expect(modal).toHaveAttribute('data-is-open', 'true');
    expect(modal).toHaveAttribute('data-stored-document-id', REPORT_ID);
    expect(modal).toHaveAttribute('data-stored-document-type', 'REPORT');
    expect(modal).toHaveAttribute('data-base64', '');
    expect(mockGenerateMonthlyReportPdf).not.toHaveBeenCalled();
    expect(mockResolveCompanyLogoDataUrl).not.toHaveBeenCalled();
  });

  it('e-mail bloqueia envio e mostra a mensagem de acesso quando não há PDF oficial emitido', async () => {
    mockReportsService.getPdfAccess.mockResolvedValue(
      makePdfAccess({
        hasFinalPdf: false,
        availability: 'not_emitted',
        degraded: false,
        url: null,
        fileKey: null,
        originalName: null,
        message: NOT_EMITTED_MESSAGE,
      }),
    );

    await renderReportsPage();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar relatório' }));

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(NOT_EMITTED_MESSAGE),
    );
    expect(screen.queryByTestId('send-mail-modal')).not.toBeInTheDocument();
    expect(mockGenerateMonthlyReportPdf).not.toHaveBeenCalled();
    expect(mockResolveCompanyLogoDataUrl).not.toHaveBeenCalled();
  });

  it('e-mail bloqueia envio e mostra a mensagem de acesso quando o PDF oficial está degradado/indisponível', async () => {
    mockReportsService.getPdfAccess.mockResolvedValue(
      makePdfAccess({
        hasFinalPdf: true,
        availability: 'registered_without_signed_url',
        degraded: true,
        url: null,
        message: DEGRADED_MESSAGE,
      }),
    );

    await renderReportsPage();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar relatório' }));

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(DEGRADED_MESSAGE),
    );
    expect(screen.queryByTestId('send-mail-modal')).not.toBeInTheDocument();
    expect(mockGenerateMonthlyReportPdf).not.toHaveBeenCalled();
    expect(mockResolveCompanyLogoDataUrl).not.toHaveBeenCalled();
  });
});
