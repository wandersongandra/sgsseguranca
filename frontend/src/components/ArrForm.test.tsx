import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ArrForm } from './ArrForm';

const pushMock = jest.fn();

jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: () => () => null,
}));

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
    replace: jest.fn(),
    refresh: jest.fn(),
    back: jest.fn(),
  }),
}));

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  },
}));

jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: () => true,
  }),
}));

jest.mock('@/hooks/useFormAutosave', () => ({
  useFormAutosave: () => ({
    clearDraft: jest.fn(),
    lastSavedAt: null,
  }),
}));

jest.mock('@/components/ui/button', () => ({
  Button: ({
    children,
    leftIcon,
    ...props
  }: {
    children?: ReactNode;
    leftIcon?: ReactNode;
    [key: string]: unknown;
  }) => (
    <button {...props}>
      {leftIcon}
      {children}
    </button>
  ),
}));

let currentTenant: { companyId: string; companyName: string } | null = {
  companyId: 'company-1',
  companyName: 'Empresa Teste',
};

jest.mock('@/lib/selectedTenantStore', () => ({
  selectedTenantStore: {
    get: () => currentTenant,
    set: jest.fn((next) => {
      currentTenant = next;
    }),
  },
}));

jest.mock('@/lib/sessionStore', () => ({
  sessionStore: {
    get: () => ({
      userId: 'user-1',
      companyId: 'company-1',
      isAdminGeral: true,
      profile: { nome: 'Administrador Geral' },
    }),
  },
}));

const findArrOneMock = jest.fn();
const findCompaniesPaginatedMock = jest.fn();
const findCompanyOneMock = jest.fn();
const findSitesPaginatedMock = jest.fn();
const findUsersPaginatedMock = jest.fn();

jest.mock('@/services/arrsService', () => ({
  arrsService: {
    findOne: (...args: unknown[]) => findArrOneMock(...args),
    update: jest.fn(),
    create: jest.fn(),
    getPdfAccess: jest.fn(),
    generateFinalPdf: jest.fn(),
    attachFile: jest.fn(),
  },
  ARR_STATUS_LABEL: {
    rascunho: 'Rascunho',
    analisada: 'Analisada',
    tratada: 'Tratada',
    arquivada: 'Arquivada',
  },
  ARR_RISK_LEVEL_LABEL: {
    baixo: 'Baixo',
    medio: 'Médio',
    alto: 'Alto',
    critico: 'Crítico',
  },
  ARR_PROBABILITY_LABEL: {
    baixa: 'Baixa',
    media: 'Média',
    alta: 'Alta',
  },
  ARR_SEVERITY_LABEL: {
    leve: 'Leve',
    moderada: 'Moderada',
    grave: 'Grave',
    critica: 'Crítica',
  },
}));

jest.mock('@/services/companiesService', () => ({
  companiesService: {
    findPaginated: (...args: unknown[]) => findCompaniesPaginatedMock(...args),
    findOne: (...args: unknown[]) => findCompanyOneMock(...args),
  },
}));

jest.mock('@/services/sitesService', () => ({
  sitesService: {
    findPaginated: (...args: unknown[]) => findSitesPaginatedMock(...args),
  },
}));

jest.mock('@/services/usersService', () => ({
  usersService: {
    findPaginated: (...args: unknown[]) => findUsersPaginatedMock(...args),
  },
}));

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeArrPayload(siteId: string, siteNome: string) {
  return {
    id: 'arr-1',
    titulo: 'ARR Teste',
    descricao: 'Descrição',
    data: '2026-06-10',
    turno: 'manha',
    frente_trabalho: 'Frente A',
    atividade_principal: 'Soldagem',
    condicao_observada: 'Piso irregular',
    risco_identificado: 'Tropeço',
    nivel_risco: 'medio',
    probabilidade: 'media',
    severidade: 'moderada',
    controles_imediatos: 'Sinalização',
    acao_recomendada: '',
    epi_epc_aplicaveis: '',
    observacoes: '',
    company_id: 'company-1',
    site_id: siteId,
    responsavel_id: 'user-1',
    participants: [{ id: 'user-1', nome: 'Responsável 1' }],
    status: 'rascunho',
    site: { id: siteId, nome: siteNome, company_id: 'company-1' },
  };
}

describe('ArrForm — obra removida e carregamento tardio', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    findCompaniesPaginatedMock.mockResolvedValue({
      data: [{ id: 'company-1', razao_social: 'Empresa Teste' }],
      lastPage: 1,
    });
    findCompanyOneMock.mockResolvedValue({
      id: 'company-1',
      razao_social: 'Empresa Teste',
    });
    findUsersPaginatedMock.mockResolvedValue({
      data: [{ id: 'user-1', nome: 'Responsável 1', company_id: 'company-1' }],
      lastPage: 1,
    });
  });

  it('exibe a obra armazenada quando as opções de sites carregam depois do documento', async () => {
    const sitesDeferred = deferred<{
      data: Array<{ id: string; nome: string; company_id: string }>;
      lastPage: number;
    }>();

    findArrOneMock.mockResolvedValue(makeArrPayload('site-2', 'Obra Tardia'));
    findSitesPaginatedMock.mockImplementation(() => sitesDeferred.promise);

    render(<ArrForm id="arr-1" />);

    const siteSelect = (await screen.findByLabelText(
      /Site \/ frente/i,
    )) as HTMLSelectElement;

    await act(async () => {
      sitesDeferred.resolve({
        data: [
          { id: 'site-1', nome: 'Obra Um', company_id: 'company-1' },
          { id: 'site-2', nome: 'Obra Tardia', company_id: 'company-1' },
        ],
        lastPage: 1,
      });
      await sitesDeferred.promise;
    });

    await waitFor(() => {
      expect(siteSelect.value).toBe('site-2');
    });
  });

  it('exibe "(removido)" para obra excluída e remove a opção após desselecionar', async () => {
    findArrOneMock.mockResolvedValue(
      makeArrPayload('site-removed', 'Obra Arquivada'),
    );
    findSitesPaginatedMock.mockResolvedValue({
      data: [{ id: 'site-1', nome: 'Obra Ativa', company_id: 'company-1' }],
      lastPage: 1,
    });

    render(<ArrForm id="arr-1" />);

    const siteSelect = (await screen.findByLabelText(
      /Site \/ frente/i,
    )) as HTMLSelectElement;

    await waitFor(() => {
      expect(siteSelect.value).toBe('site-removed');
      expect(
        screen.getByRole('option', { name: 'Obra Arquivada (removido)' }),
      ).toBeInTheDocument();
    });

    fireEvent.change(siteSelect, { target: { value: 'site-1' } });

    await waitFor(() => {
      expect(siteSelect.value).toBe('site-1');
      expect(
        screen.queryByRole('option', { name: 'Obra Arquivada (removido)' }),
      ).not.toBeInTheDocument();
    });
  });
});
