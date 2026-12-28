import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AprForm } from './AprForm';

jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: () => () => null,
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href }: { children?: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    refresh: jest.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  },
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      nome: 'Admin',
      company_id: 'company-1',
      profile: { nome: 'Administrador Geral' },
    },
    hasPermission: () => true,
  }),
}));

jest.mock('@/hooks/useApiStatus', () => ({
  useApiStatus: () => ({ isOffline: false }),
}));

jest.mock('@/lib/siteStore', () => ({
  siteStore: {
    get: () => null,
    subscribe: () => () => {},
  },
}));

jest.mock('@/lib/selectedTenantStore', () => ({
  selectedTenantStore: {
    get: () => ({ companyId: 'company-1', companyName: 'Empresa Teste' }),
    subscribe: () => () => {},
  },
}));

jest.mock('@/lib/offline-sync', () => ({
  getOfflineQueueSnapshot: jest.fn().mockResolvedValue([]),
  removeOfflineQueueItem: jest.fn().mockResolvedValue(undefined),
  retryOfflineQueueItem: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/lib/apr-import', () => ({
  applyAprImportPreview: jest.fn(),
}));

jest.mock('./AprCompliancePanel', () => ({
  AprCompliancePanel: () => null,
}));

jest.mock('./AprActionModal', () => ({
  AprActionModal: () => null,
}));

jest.mock('@/components/AuditSection', () => ({
  AuditSection: () => null,
}));

jest.mock('@/components/ui/confirm-modal', () => ({
  ConfirmModal: () => null,
}));

const findAprOneMock = jest.fn();
const findCompaniesAllMock = jest.fn();
const findCompaniesPaginatedMock = jest.fn();
const findCompanyOneMock = jest.fn();
const findSitesAllMock = jest.fn();
const findUsersAllMock = jest.fn();
const findActivitiesAllMock = jest.fn();
const findRisksAllMock = jest.fn();
const findEpisAllMock = jest.fn();
const findToolsAllMock = jest.fn();
const findMachinesAllMock = jest.fn();

jest.mock('@/services/aprsService', () => ({
  aprsService: {
    findOne: (...args: unknown[]) => findAprOneMock(...args),
    findPaginated: jest.fn().mockResolvedValue({ data: [], lastPage: 1 }),
    getLogs: jest.fn().mockResolvedValue([]),
    getVersionHistory: jest.fn().mockResolvedValue([]),
    listAprEvidences: jest.fn().mockResolvedValue([]),
    listActivityTemplates: jest.fn().mockResolvedValue([]),
    getPdfAccess: jest.fn().mockResolvedValue({ hasFinalPdf: false }),
  },
}));

jest.mock('@/services/signaturesService', () => ({
  signaturesService: {
    findByDocument: jest.fn().mockResolvedValue([]),
  },
}));

jest.mock('@/services/companiesService', () => ({
  companiesService: {
    findAll: (...args: unknown[]) => findCompaniesAllMock(...args),
    findPaginated: (...args: unknown[]) => findCompaniesPaginatedMock(...args),
    findOne: (...args: unknown[]) => findCompanyOneMock(...args),
  },
}));

jest.mock('@/services/sitesService', () => ({
  sitesService: {
    findAll: (...args: unknown[]) => findSitesAllMock(...args),
  },
}));

jest.mock('@/services/usersService', () => ({
  usersService: {
    findAll: (...args: unknown[]) => findUsersAllMock(...args),
  },
}));

jest.mock('@/services/activitiesService', () => ({
  activitiesService: {
    findAll: (...args: unknown[]) => findActivitiesAllMock(...args),
  },
}));

jest.mock('@/services/risksService', () => ({
  risksService: {
    findAll: (...args: unknown[]) => findRisksAllMock(...args),
  },
}));

jest.mock('@/services/episService', () => ({
  episService: {
    findAll: (...args: unknown[]) => findEpisAllMock(...args),
  },
}));

jest.mock('@/services/toolsService', () => ({
  toolsService: {
    findAll: (...args: unknown[]) => findToolsAllMock(...args),
  },
}));

jest.mock('@/services/machinesService', () => ({
  machinesService: {
    findAll: (...args: unknown[]) => findMachinesAllMock(...args),
  },
}));

jest.mock('@/services/aiService', () => ({
  aiService: {
    analyzeApr: jest.fn(),
  },
}));

describe('AprForm — itens removidos do catálogo', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    findCompaniesAllMock.mockResolvedValue([
      { id: 'company-1', razao_social: 'Empresa Teste' },
    ]);
    findCompaniesPaginatedMock.mockResolvedValue({
      data: [{ id: 'company-1', razao_social: 'Empresa Teste' }],
      lastPage: 1,
    });
    findCompanyOneMock.mockResolvedValue({
      id: 'company-1',
      razao_social: 'Empresa Teste',
    });
    findUsersAllMock.mockResolvedValue([
      { id: 'user-1', nome: 'Elaborador Teste', company_id: 'company-1' },
    ]);
    findSitesAllMock.mockResolvedValue([
      { id: 'site-1', nome: 'Obra Ativa APR', company_id: 'company-1' },
    ]);
    findActivitiesAllMock.mockResolvedValue([]);
    findRisksAllMock.mockResolvedValue([]);
    findEpisAllMock.mockResolvedValue([
      { id: 'epi-active', nome: 'Capacete Ativo', ca: '9999', company_id: 'company-1' },
    ]);
    findToolsAllMock.mockResolvedValue([]);
    findMachinesAllMock.mockResolvedValue([]);

    findAprOneMock.mockResolvedValue({
      id: 'apr-1',
      numero: 'APR-2026-001',
      titulo: 'APR Obra Arquivada',
      descricao: 'Escavação',
      data_inicio: '2026-06-01',
      data_fim: '2026-06-10',
      status: 'Pendente',
      is_modelo: false,
      company_id: 'company-1',
      site_id: 'site-removed',
      elaborador_id: 'user-1',
      site: {
        id: 'site-removed',
        nome: 'Obra Encerrada APR',
        company_id: 'company-1',
        deleted_at: '2026-01-01T00:00:00.000Z',
      },
      activities: [
        {
          id: 'act-removed',
          nome: 'Atividade Antiga',
          company_id: 'company-1',
          deleted_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      risks: [
        {
          id: 'risk-removed',
          nome: 'Risco Antigo',
          company_id: 'company-1',
          deleted_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      epis: [
        {
          id: 'epi-removed',
          nome: 'Luva Descontinuada',
          ca: '1234',
          company_id: 'company-1',
          deleted_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      tools: [],
      machines: [],
      participants: [{ id: 'user-1', nome: 'Elaborador Teste' }],
      risk_items: [],
      itens_risco: [],
      approval_steps: [],
    });
  });

  it('exibe "(removido)" para obra e EPI excluídos na APR e oculta a obra removida após desselecionar', async () => {
    render(<AprForm id="apr-1" />);

    const siteSelect = (await screen.findByLabelText(
      /Site\/Obra/i,
    )) as HTMLSelectElement;

    await waitFor(() => {
      expect(siteSelect.value).toBe('site-removed');
      expect(
        screen.getByRole('option', { name: 'Obra Encerrada APR (removido)' }),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Luva Descontinuada CA 1234 (removido)'),
      ).toBeInTheDocument();
    });

    fireEvent.change(siteSelect, { target: { value: 'site-1' } });

    await waitFor(() => {
      expect(siteSelect.value).toBe('site-1');
      expect(
        screen.queryByRole('option', { name: 'Obra Encerrada APR (removido)' }),
      ).not.toBeInTheDocument();
    });
  });
});
