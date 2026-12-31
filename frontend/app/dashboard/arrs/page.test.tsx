import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { arrsService } from '@/services/arrsService';
import { fetchGovernedPdfBlob } from '@/lib/pdf/fetchGovernedPdfBlob';
import { openUrlInNewTab } from '@/lib/print-utils';
import ArrsPage from './page';

jest.mock('next/dynamic', () => () => () => null);
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: () => true,
  }),
}));

jest.mock('@/services/arrsService', () => ({
  arrsService: {
    findPaginated: jest.fn(),
    findOne: jest.fn(),
    getPdfAccess: jest.fn(),
    generateFinalPdf: jest.fn(),
    updateStatus: jest.fn(),
    delete: jest.fn(),
  },
  ARR_ALLOWED_TRANSITIONS: {
    rascunho: ['analisada'],
    analisada: ['tratada'],
    tratada: ['arquivada'],
    arquivada: [],
  },
  ARR_STATUS_LABEL: {
    rascunho: 'Rascunho',
    analisada: 'Analisada',
    tratada: 'Tratada',
    arquivada: 'Arquivada',
  },
  ARR_STATUS_COLORS: {
    rascunho: '',
    analisada: '',
    tratada: '',
    arquivada: '',
  },
  ARR_RISK_LEVEL_LABEL: {
    baixo: 'Baixo',
    medio: 'Médio',
    alto: 'Alto',
    critico: 'Crítico',
  },
  ARR_SEVERITY_LABEL: {
    leve: 'Leve',
    moderada: 'Moderada',
    grave: 'Grave',
    critica: 'Crítica',
  },
}));

jest.mock('@/lib/pdf/fetchGovernedPdfBlob', () => ({
  fetchGovernedPdfBlob: jest.fn(),
}));

jest.mock('@/lib/print-utils', () => ({
  openPdfForPrint: jest.fn(),
  openUrlInNewTab: jest.fn(),
}));

jest.mock('@/lib/pdf/arrGenerator', () => ({
  generateArrPdf: jest.fn(),
}));

jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  },
}));

const { generateArrPdf } = require('@/lib/pdf/arrGenerator');

describe('ArrsPage — emissão do PDF final no servidor', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    URL.createObjectURL = jest.fn(() => 'blob:arr-final');
    URL.revokeObjectURL = jest.fn();
    (arrsService.findPaginated as jest.Mock).mockResolvedValue({
      data: [
        {
          id: 'arr-1',
          titulo: 'ARR Montagem',
          data: '2026-08-16',
          turno: 'manha',
          status: 'tratada',
          nivel_risco: 'alto',
          severidade: 'grave',
          site: { nome: 'Obra Norte' },
          responsavel: { nome: 'Carlos SST' },
          participants: [{ id: 'p-1', nome: 'Ana' }],
          pdf_file_key: null,
        },
      ],
      total: 1,
      lastPage: 1,
    });
  });

  it('usa POST /arrs/:id/generate-final-pdf sem montar PDF final no navegador', async () => {
    (arrsService.getPdfAccess as jest.Mock).mockResolvedValueOnce({
      arrId: 'arr-1',
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: 'Não emitido',
      degraded: false,
      fileKey: null,
      folderPath: null,
      originalName: null,
      url: null,
    });
    (arrsService.generateFinalPdf as jest.Mock).mockResolvedValueOnce({
      arrId: 'arr-1',
      hasFinalPdf: true,
      availability: 'ready',
      message: 'PDF final emitido.',
      degraded: false,
      fileKey: 'companies/c1/arr/final.pdf',
      folderPath: 'companies/c1/arr',
      originalName: 'arr-final.pdf',
      url: 'https://storage.invalid/arr-final.pdf',
      generated: true,
    });
    (fetchGovernedPdfBlob as jest.Mock).mockResolvedValueOnce({
      blob: new Blob(['%PDF-1.4 arr'], { type: 'application/pdf' }),
    });

    render(<ArrsPage />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Emitir PDF final' }),
    );

    await waitFor(() => {
      expect(arrsService.generateFinalPdf).toHaveBeenCalledWith('arr-1');
    });
    expect(generateArrPdf).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(openUrlInNewTab).toHaveBeenCalledWith('blob:arr-final');
    });
  });
});
