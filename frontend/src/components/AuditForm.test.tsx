import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { AuditForm } from './AuditForm';

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    refresh: jest.fn(),
    back: jest.fn(),
  }),
}));

jest.mock('next/image', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => (
    <span role="img" aria-label={String(props.alt || '')} />
  ),
}));

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  },
}));

jest.mock('@/components/layout', () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

jest.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: { children?: ReactNode; [key: string]: unknown }) => (
    <button {...props}>{children}</button>
  ),
}));

jest.mock('@/lib/selectedTenantStore', () => ({
  selectedTenantStore: {
    get: () => ({ companyId: 'company-1', companyName: 'Empresa Teste' }),
    subscribe: () => () => {},
  },
}));

jest.mock('@/lib/sessionStore', () => ({
  sessionStore: {
    get: () => ({
      userId: 'user-1',
      companyId: 'company-1',
      profile: { nome: 'Administrador Geral' },
    }),
  },
}));

const findAuditOneMock = jest.fn();
const findAllSitesMock = jest.fn();
const findAllUsersMock = jest.fn();

jest.mock('@/services/auditsService', () => ({
  auditsService: {
    findOne: (...args: unknown[]) => findAuditOneMock(...args),
    create: jest.fn(),
    update: jest.fn(),
    attachFile: jest.fn(),
  },
}));

jest.mock('@/services/sitesService', () => ({
  sitesService: {
    findAll: (...args: unknown[]) => findAllSitesMock(...args),
  },
}));

jest.mock('@/services/usersService', () => ({
  usersService: {
    findAll: (...args: unknown[]) => findAllUsersMock(...args),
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

function makeAuditPayload(siteId: string, siteNome: string) {
  return {
    id: 'audit-1',
    titulo: 'Auditoria Teste',
    data_auditoria: '2026-06-10',
    tipo_auditoria: 'Interna',
    company_id: 'company-1',
    site_id: siteId,
    site: { id: siteId, nome: siteNome, company_id: 'company-1' },
    auditor_id: 'user-1',
    checklist_respostas: [],
    resultados_conformidades: [],
    resultados_nao_conformidades: [],
    resultados_observacoes: [],
    resultados_oportunidades: [],
    avaliacao_riscos: [],
    plano_acao: [],
  };
}

describe('AuditForm — obra removida e carregamento tardio', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    findAllUsersMock.mockResolvedValue([
      { id: 'user-1', nome: 'Auditor 1', company_id: 'company-1' },
    ]);
  });

  it('mostra a obra salva quando as opções carregam depois da auditoria', async () => {
    const sitesDeferred = deferred<
      Array<{ id: string; nome: string; company_id: string }>
    >();

    findAuditOneMock.mockResolvedValue(
      makeAuditPayload('site-2', 'Obra Carregada Depois'),
    );
    findAllSitesMock.mockImplementation(() => sitesDeferred.promise);

    render(<AuditForm id="audit-1" />);

    const siteSelect = (await screen.findByLabelText(
      'Unidade ou site da auditoria',
    )) as HTMLSelectElement;

    await act(async () => {
      sitesDeferred.resolve([
        { id: 'site-1', nome: 'Obra Um', company_id: 'company-1' },
        { id: 'site-2', nome: 'Obra Carregada Depois', company_id: 'company-1' },
      ]);
      await sitesDeferred.promise;
    });

    await waitFor(() => {
      expect(siteSelect.value).toBe('site-2');
    });
  });

  it('exibe "(removido)" para a obra removida selecionada e a oculta após desselecionar', async () => {
    findAuditOneMock.mockResolvedValue(
      makeAuditPayload('site-removed', 'Unidade Fechada'),
    );
    findAllSitesMock.mockResolvedValue([
      { id: 'site-1', nome: 'Unidade Ativa', company_id: 'company-1' },
    ]);

    render(<AuditForm id="audit-1" />);

    const siteSelect = (await screen.findByLabelText(
      'Unidade ou site da auditoria',
    )) as HTMLSelectElement;

    await waitFor(() => {
      expect(siteSelect.value).toBe('site-removed');
      expect(
        screen.getByRole('option', { name: 'Unidade Fechada (removido)' }),
      ).toBeInTheDocument();
    });

    fireEvent.change(siteSelect, { target: { value: 'site-1' } });

    await waitFor(() => {
      expect(siteSelect.value).toBe('site-1');
      expect(
        screen.queryByRole('option', { name: 'Unidade Fechada (removido)' }),
      ).not.toBeInTheDocument();
    });
  });
});
