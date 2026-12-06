import { act, renderHook, waitFor } from '@testing-library/react';
import type { Checklist, ChecklistPdfAccess } from '@/services/checklistsService';
import { checklistsService } from '@/services/checklistsService';
import { signaturesService } from '@/services/signaturesService';
import { fetchGovernedPdfBlob } from '@/lib/pdf/fetchGovernedPdfBlob';
import * as checklistGenerator from '@/lib/pdf/checklistGenerator';
import { base64ToPdfBlob } from '@/lib/pdf/pdfFile';
import { openPdfForPrint, openUrlInNewTab } from '@/lib/print-utils';
import { useChecklists } from './useChecklists';

jest.mock('@/services/checklistsService', () => ({
  checklistsService: {
    findPaginated: jest.fn(),
    getPdfAccess: jest.fn(),
  },
}));

jest.mock('@/services/signaturesService', () => ({
  signaturesService: { findByChecklist: jest.fn() },
}));

jest.mock('@/services/aiService', () => ({ aiService: {} }));
jest.mock('@/lib/error-handler', () => ({ handleApiError: jest.fn() }));
jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    info: jest.fn(),
    success: jest.fn(),
    warning: jest.fn(),
  },
}));
jest.mock('@/lib/print-utils', () => ({
  openPdfForPrint: jest.fn(),
  openUrlInNewTab: jest.fn(),
}));
jest.mock('@/lib/pdf/fetchGovernedPdfBlob', () => ({
  fetchGovernedPdfBlob: jest.fn(),
}));
jest.mock('@/lib/pdf/pdfFile', () => ({ base64ToPdfBlob: jest.fn() }));
jest.mock('@/lib/pdf/checklistGenerator', () => ({
  generateChecklistPdf: jest.fn(),
}));

const checklist = {
  id: 'checklist-synthetic',
  titulo: 'Checklist sintético',
  data: '2026-12-04',
  status: 'Pendente',
  company_id: 'company-synthetic',
  site_id: 'site-synthetic',
  inspetor_id: 'inspector-synthetic',
  itens: [],
  created_at: '2026-12-04T00:00:00.000Z',
  updated_at: '2026-12-04T00:00:00.000Z',
} satisfies Checklist;

const createAccess = (
  overrides: Partial<ChecklistPdfAccess>,
): ChecklistPdfAccess => ({
    entityId: checklist.id,
    hasFinalPdf: false,
    availability: 'not_emitted',
    fileKey: null,
    folderPath: null,
    originalName: null,
    url: null,
    message: null,
    ...overrides,
  });

const createObjectUrlDescriptor = Object.getOwnPropertyDescriptor(
  URL,
  'createObjectURL',
);
const revokeObjectUrlDescriptor = Object.getOwnPropertyDescriptor(
  URL,
  'revokeObjectURL',
);

async function runAction(
  action: 'download' | 'print',
  access: ChecklistPdfAccess,
) {
  jest.mocked(checklistsService.getPdfAccess).mockResolvedValue(access);
  const { result } = renderHook(() => useChecklists());
  await waitFor(() =>
    expect(checklistsService.findPaginated).toHaveBeenCalled(),
  );

  jest.useFakeTimers();
  try {
    await act(async () => {
      if (action === 'print') {
        await result.current.handlePrint(checklist);
      } else {
        await result.current.handleDownloadPdf(checklist);
      }
    });
  } finally {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  }
}

describe('useChecklists governed PDF consumption', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: jest.fn(() => 'blob:synthetic-pdf'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: jest.fn(),
    });
    jest.mocked(checklistsService.findPaginated).mockResolvedValue({
      data: [],
      total: 0,
      page: 1,
      lastPage: 1,
    });
    jest.mocked(signaturesService.findByChecklist).mockResolvedValue([]);
    jest.mocked(fetchGovernedPdfBlob).mockResolvedValue({
      blob: new Blob(['stored-pdf']),
      filename: 'stored.pdf',
    });
    jest.mocked(base64ToPdfBlob).mockReturnValue(new Blob(['draft-pdf']));
    jest.mocked(checklistGenerator.generateChecklistPdf).mockResolvedValue({
      base64: 'synthetic-base64',
      filename: 'draft.pdf',
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    if (createObjectUrlDescriptor) {
      Object.defineProperty(URL, 'createObjectURL', createObjectUrlDescriptor);
    } else {
      Reflect.deleteProperty(URL, 'createObjectURL');
    }
    if (revokeObjectUrlDescriptor) {
      Object.defineProperty(URL, 'revokeObjectURL', revokeObjectUrlDescriptor);
    } else {
      Reflect.deleteProperty(URL, 'revokeObjectURL');
    }
  });

  it.each(['download', 'print'] as const)(
    'fails closed for a final document without signed access during %s',
    async (action) => {
      await runAction(
        action,
        createAccess({
          hasFinalPdf: true,
          availability: 'registered_without_signed_url',
          message: 'PDF final indisponível',
        }),
      );

      expect(fetchGovernedPdfBlob).not.toHaveBeenCalled();
      expect(checklistGenerator.generateChecklistPdf).not.toHaveBeenCalled();
      expect(openUrlInNewTab).not.toHaveBeenCalled();
      expect(openPdfForPrint).not.toHaveBeenCalled();
    },
  );

  it.each(['download', 'print'] as const)(
    'uses the stored artifact for a final document during %s',
    async (action) => {
      await runAction(
        action,
        createAccess({
          hasFinalPdf: true,
          availability: 'ready',
          url: '/storage/download/synthetic-token',
        }),
      );

      expect(fetchGovernedPdfBlob).toHaveBeenCalledWith(
        '/storage/download/synthetic-token',
      );
      expect(checklistGenerator.generateChecklistPdf).not.toHaveBeenCalled();
      if (action === 'print') {
        expect(openPdfForPrint).toHaveBeenCalledWith(
          'blob:synthetic-pdf',
          expect.any(Function),
        );
      } else {
        expect(openUrlInNewTab).toHaveBeenCalledWith('blob:synthetic-pdf');
      }
    },
  );

  it.each(['download', 'print'] as const)(
    'generates only a watermarked draft preview during %s',
    async (action) => {
      await runAction(action, createAccess({ hasFinalPdf: false }));

      expect(checklistGenerator.generateChecklistPdf).toHaveBeenCalledWith(
        checklist,
        [],
        expect.objectContaining({ draftWatermark: true }),
      );
      expect(fetchGovernedPdfBlob).not.toHaveBeenCalled();
      if (action === 'print') {
        expect(openPdfForPrint).toHaveBeenCalledWith(
          'blob:synthetic-pdf',
          expect.any(Function),
        );
      } else {
        expect(openUrlInNewTab).toHaveBeenCalledWith('blob:synthetic-pdf');
      }
    },
  );
});
