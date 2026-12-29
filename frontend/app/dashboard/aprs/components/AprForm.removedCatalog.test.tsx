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

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const ACTIVE_SITE_ID = '33333333-3333-4333-8333-333333333333';
const REMOVED_SITE_ID = '44444444-4444-4444-8444-444444444444';
const ACTIVE_EPI_ID = '55555555-5555-4555-8555-555555555555';
const REMOVED_EPI_ID = '66666666-6666-4666-8666-666666666666';
const REMOVED_ACTIVITY_ID = '77777777-7777-4777-8777-777777777777';
const REMOVED_RISK_ID = '88888888-8888-4888-8888-888888888888';
const APR_ID = '99999999-9999-4999-8999-999999999999';

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: USER_ID,
      nome: 'Admin',
      company_id: COMPANY_ID,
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
    get: () => ({ companyId: COMPANY_ID, companyName: 'Empresa Teste' }),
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
      { id: COMPANY_ID, razao_social: 'Empresa Teste' },
    ]);
    findCompaniesPaginatedMock.mockResolvedValue({
      data: [{ id: COMPANY_ID, razao_social: 'Empresa Teste' }],
      lastPage: 1,
    });
    findCompanyOneMock.mockResolvedValue({
      id: COMPANY_ID,
      razao_social: 'Empresa Teste',
    });
    findUsersAllMock.mockResolvedValue([
      { id: USER_ID, nome: 'Elaborador Teste', company_id: COMPANY_ID },
    ]);
    findSitesAllMock.mockResolvedValue([
      { id: ACTIVE_SITE_ID, nome: 'Obra Ativa APR', company_id: COMPANY_ID },
    ]);
    findActivitiesAllMock.mockResolvedValue([]);
    findRisksAllMock.mockResolvedValue([]);
    findEpisAllMock.mockResolvedValue([
      { id: ACTIVE_EPI_ID, nome: 'Capacete Ativo', ca: '9999', company_id: COMPANY_ID },
    ]);
    findToolsAllMock.mockResolvedValue([]);
    findMachinesAllMock.mockResolvedValue([]);

    findAprOneMock.mockResolvedValue({
      id: APR_ID,
      numero: 'APR-2026-001',
      titulo: 'APR Obra Arquivada',
      descricao: 'Escavação',
      data_inicio: '2026-06-01',
      data_fim: '2026-06-10',
      status: 'Pendente',
      is_modelo: false,
      company_id: COMPANY_ID,
      site_id: REMOVED_SITE_ID,
      elaborador_id: USER_ID,
      site: {
        id: REMOVED_SITE_ID,
        nome: 'Obra Encerrada APR',
        company_id: COMPANY_ID,
        deleted_at: '2026-01-01T00:00:00.000Z',
      },
      activities: [
        {
          id: REMOVED_ACTIVITY_ID,
          nome: 'Atividade Antiga',
          company_id: COMPANY_ID,
          deleted_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      risks: [
        {
          id: REMOVED_RISK_ID,
          nome: 'Risco Antigo',
          company_id: COMPANY_ID,
          deleted_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      epis: [
        {
          id: REMOVED_EPI_ID,
          nome: 'Luva Descontinuada',
          ca: '1234',
          company_id: COMPANY_ID,
          deleted_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      tools: [],
      machines: [],
      participants: [{ id: USER_ID, nome: 'Elaborador Teste' }],
      risk_items: [],
      itens_risco: [],
      approval_steps: [],
    });
  });

  it('exibe "(removido)" para obra e EPI excluídos na APR e oculta a obra removida após desselecionar', async () => {
    render(<AprForm id={APR_ID} />);

    const siteSelect = (await screen.findByLabelText(
      /Site\/Obra/i,
    )) as HTMLSelectElement;

    await waitFor(() => {
      expect(siteSelect.value).toBe(REMOVED_SITE_ID);
      expect(
        screen.getByRole('option', { name: 'Obra Encerrada APR (removido)' }),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Luva Descontinuada CA 1234 (removido)'),
      ).toBeInTheDocument();
    });

    await screen.findByRole('option', { name: 'Obra Ativa APR' });
    fireEvent.change(siteSelect, { target: { value: ACTIVE_SITE_ID } });

    await waitFor(() => {
      expect(siteSelect.value).toBe(ACTIVE_SITE_ID);
      expect(
        screen.queryByRole('option', { name: 'Obra Encerrada APR (removido)' }),
      ).not.toBeInTheDocument();
    });
  });
});
