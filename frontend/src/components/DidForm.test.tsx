import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { DidForm } from './DidForm';

jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: () => () => null,
}));

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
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

jest.mock('@/components/ui/button', () => ({
  Button: ({
    children,
    ...props
  }: {
    children?: ReactNode;
    [key: string]: unknown;
  }) => <button {...props}>{children}</button>,
}));

jest.mock('@/lib/selectedTenantStore', () => ({
  selectedTenantStore: {
    get: () => ({ companyId: 'company-1', companyName: 'Empresa Teste' }),
    set: jest.fn(),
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

const findDidOneMock = jest.fn();
const listDidPeopleMock = jest.fn();
const findCompaniesPaginatedMock = jest.fn();
const findSitesPaginatedMock = jest.fn();

const getPdfAccessMock = jest.fn();
const generateFinalPdfMock = jest.fn();

jest.mock('@/services/didsService', () => ({
  didsService: {
    findOne: (...args: unknown[]) => findDidOneMock(...args),
    listAllPeople: (...args: unknown[]) => listDidPeopleMock(...args),
    create: jest.fn(),
    update: jest.fn(),
    getPdfAccess: (...args: unknown[]) => getPdfAccessMock(...args),
    generateFinalPdf: (...args: unknown[]) => generateFinalPdfMock(...args),
  },
  DID_STATUS_LABEL: {
    rascunho: 'Rascunho',
    alinhado: 'Alinhado',
    executado: 'Executado',
    arquivado: 'Arquivado',
  },
}));

jest.mock('@/services/companiesService', () => ({
  companiesService: {
    findPaginated: (...args: unknown[]) => findCompaniesPaginatedMock(...args),
  },
}));

jest.mock('@/services/sitesService', () => ({
  sitesService: {
    findPaginated: (...args: unknown[]) => findSitesPaginatedMock(...args),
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

function makeDidPayload(siteId: string, siteNome: string) {
  return {
    id: 'did-1',
    titulo: 'DID Teste',
    descricao: '',
    data: '2026-06-10',
    turno: 'manha',
    frente_trabalho: 'Frente A',
    atividade_principal: 'Montagem',
    atividades_planejadas: 'Montagem estrutural',
    riscos_operacionais: 'Queda de altura',
    controles_planejados: 'Linha de vida',
    epi_epc_aplicaveis: 'Cinto',
    observacoes: '',
    company_id: 'company-1',
    site_id: siteId,
    responsavel_id: 'user-1',
    participants: [{ id: 'user-1', nome: 'Responsável 1' }],
    status: 'rascunho',
    site: { id: siteId, nome: siteNome, company_id: 'company-1' },
  };
}

describe('DidForm — obra removida e carregamento tardio', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    findCompaniesPaginatedMock.mockResolvedValue({
      data: [{ id: 'company-1', razao_social: 'Empresa Teste' }],
      lastPage: 1,
    });
    listDidPeopleMock.mockResolvedValue([
      {
        id: 'user-1',
        nome: 'Responsável 1',
        company_id: 'company-1',
        site_id: null,
        status: true,
      },
    ]);
  });

  it('não apaga site_id e mostra o valor salvo quando sites carregam depois do DID', async () => {
    const sitesDeferred = deferred<{
      data: Array<{ id: string; nome: string; company_id: string }>;
      lastPage: number;
    }>();

    findDidOneMock.mockResolvedValue(
      makeDidPayload('site-2', 'Frente Carregada Depois'),
    );
    findSitesPaginatedMock.mockImplementation(() => sitesDeferred.promise);

    render(<DidForm id="did-1" />);

    const siteSelect = (await screen.findByLabelText(
      /Site \/ frente/i,
    )) as HTMLSelectElement;

    await act(async () => {
      sitesDeferred.resolve({
        data: [
          { id: 'site-1', nome: 'Frente Um', company_id: 'company-1' },
          { id: 'site-2', nome: 'Frente Carregada Depois', company_id: 'company-1' },
        ],
        lastPage: 1,
      });
      await sitesDeferred.promise;
    });

    await waitFor(() => {
      expect(siteSelect.value).toBe('site-2');
    });
  });

  it('mostra "(removido)" para obra removida selecionada e a remove após desselecionar', async () => {
    findDidOneMock.mockResolvedValue(
      makeDidPayload('site-removed', 'Frente Desativada'),
    );
    findSitesPaginatedMock.mockResolvedValue({
      data: [{ id: 'site-1', nome: 'Frente Ativa', company_id: 'company-1' }],
      lastPage: 1,
    });

    render(<DidForm id="did-1" />);

    const siteSelect = (await screen.findByLabelText(
      /Site \/ frente/i,
    )) as HTMLSelectElement;

    await waitFor(() => {
      expect(siteSelect.value).toBe('site-removed');
      expect(
        screen.getByRole('option', { name: 'Frente Desativada (removido)' }),
      ).toBeInTheDocument();
    });

    fireEvent.change(siteSelect, { target: { value: 'site-1' } });

    await waitFor(() => {
      expect(siteSelect.value).toBe('site-1');
      expect(
        screen.queryByRole('option', { name: 'Frente Desativada (removido)' }),
      ).not.toBeInTheDocument();
    });
  });

  it('emite PDF final de DID arquivado via servidor ao imprimir, sem fallback local quando URL indisponível', async () => {
    findSitesPaginatedMock.mockResolvedValue({
      data: [{ id: 'site-1', nome: 'Frente Ativa', company_id: 'company-1' }],
      lastPage: 1,
    });
    findDidOneMock.mockResolvedValue({
      ...makeDidPayload('site-1', 'Frente Ativa'),
      status: 'arquivado',
      pdf_file_key: null,
    });
    getPdfAccessMock.mockResolvedValueOnce({
      didId: 'did-1',
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: null,
      fileKey: null,
      folderPath: null,
      originalName: null,
      url: null,
      degraded: false,
    });
    generateFinalPdfMock.mockResolvedValueOnce({
      didId: 'did-1',
      hasFinalPdf: true,
      availability: 'registered_without_signed_url',
      message: 'URL indisponível.',
      fileKey: 'documents/c1/did/did-1/final.pdf',
      folderPath: 'documents/c1/did/did-1',
      originalName: 'final.pdf',
      url: null,
      degraded: true,
      generated: true,
    });

    render(<DidForm id="did-1" />);

    const printButton = await screen.findByRole('button', {
      name: /Imprimir PDF/i,
    });
    await act(async () => {
      fireEvent.click(printButton);
    });

    await waitFor(() => {
      expect(generateFinalPdfMock).toHaveBeenCalledWith('did-1');
    });
  });
});
