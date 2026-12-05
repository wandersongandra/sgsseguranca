import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { selectedTenantStore } from '@/lib/selectedTenantStore';
import { siteStore } from '@/lib/siteStore';
import DashboardLayout from './layout';

const mockHeaderMounted = jest.fn();
const mockHeaderUnmounted = jest.fn();
let mockAuthUser: { id: string } | null = { id: 'u' };

jest.mock('next/dynamic', () => ({
  __esModule: true,
  // Só o seletor de empresa interessa; os demais carregamentos tardios somem.
  default: (loader: () => Promise<unknown>) => {
    if (!String(loader).includes('CompanySelectorModal')) return () => null;
    return function SelectorStub(props: {
      onSelect: (company: { id: string; razao_social: string }, changed: boolean) => void;
      currentCompanyId?: string;
    }) {
      return (
        <>
          {['a', 'b'].map((id) => (
            <button
              key={id}
              onClick={() =>
                props.onSelect({ id, razao_social: `Empresa ${id}` }, id !== props.currentCompanyId)
              }
            >
              escolher {id}
            </button>
          ))}
        </>
      );
    };
  },
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
  usePathname: () => '/dashboard',
}));
jest.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => ({
    user: mockAuthUser,
    loading: false,
    isAdminGeral: true,
    hasPermission: () => true,
    logout: jest.fn(),
  }),
}));
jest.mock('@/components/Sidebar', () => ({ Sidebar: () => null }));
jest.mock('@/components/Header', () => {
  const react = jest.requireActual('react') as typeof import('react');
  return {
    Header: () => {
      react.useEffect(() => {
        mockHeaderMounted();
        return () => mockHeaderUnmounted();
      }, []);
      return null;
    },
  };
});
jest.mock('@/components/ApiStatusBanner', () => ({ ApiStatusBanner: () => null }));
jest.mock('@/components/OfflineCapabilityBanner', () => ({
  OfflineCapabilityBanner: () => null,
}));
jest.mock('@/components/PwaBootstrap', () => ({ PwaBootstrap: () => null }));
jest.mock('@/components/SentryUserContext', () => ({
  SentryUserContext: () => null,
}));
jest.mock('@/components/StaleCacheBanner', () => ({
  StaleCacheBanner: () => null,
}));
jest.mock('@/components/ResponsiveToaster', () => ({
  ResponsiveToaster: () => null,
}));
jest.mock('@/components/MobileFieldNav', () => ({ MobileFieldNav: () => null }));
jest.mock('@/lib/browser-sensitive-storage', () => ({
  clearSensitiveBrowserStorage: jest.fn().mockResolvedValue(undefined),
}));

describe('troca de empresa no painel', () => {
  const mounted = jest.fn();
  function Page() {
    useEffect(() => {
      mounted();
    }, []);
    return <p>página</p>;
  }

  const choose = async (id: string) => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: `escolher ${id}` }));
    });
  };

  it('remonta a página só quando a empresa muda', async () => {
    selectedTenantStore.clear();
    siteStore.clear();
    mockHeaderMounted.mockClear();
    mockHeaderUnmounted.mockClear();
    render(
      <DashboardLayout>
        <Page />
      </DashboardLayout>,
    );

    expect(mockHeaderMounted).toHaveBeenCalledTimes(1);

    await choose('a');
    expect(screen.getByText('página')).toBeInTheDocument();
    expect(mockHeaderUnmounted).toHaveBeenCalledTimes(1);
    expect(mockHeaderMounted).toHaveBeenCalledTimes(2);
    mounted.mockClear();
    mockHeaderMounted.mockClear();
    mockHeaderUnmounted.mockClear();

    await choose('a');
    expect(mounted).not.toHaveBeenCalled();
    expect(mockHeaderUnmounted).not.toHaveBeenCalled();

    await choose('b');
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(mockHeaderUnmounted).toHaveBeenCalledTimes(1);
    expect(mockHeaderMounted).toHaveBeenCalledTimes(1);
  });

  it('remonta o cabeçalho quando a obra ativa muda', async () => {
    siteStore.clear();
    mockHeaderMounted.mockClear();
    mockHeaderUnmounted.mockClear();

    const { unmount } = render(
      <DashboardLayout>
        <Page />
      </DashboardLayout>,
    );

    expect(mockHeaderMounted).toHaveBeenCalledTimes(1);
    await act(async () => {
      await siteStore.set({
        siteId: 'site-h6-test',
        siteName: 'Obra sintética',
        companyId: 'company-h6-test',
      });
    });

    expect(mockHeaderUnmounted).toHaveBeenCalledTimes(1);
    expect(mockHeaderMounted).toHaveBeenCalledTimes(2);

    unmount();
    siteStore.clear();
  });

  it('desmonta o cabeçalho ao encerrar a sessão', () => {
    mockAuthUser = { id: 'u' };
    mockHeaderMounted.mockClear();
    mockHeaderUnmounted.mockClear();

    const { rerender } = render(
      <DashboardLayout>
        <Page />
      </DashboardLayout>,
    );

    expect(mockHeaderMounted).toHaveBeenCalledTimes(1);
    mockAuthUser = null;
    rerender(
      <DashboardLayout>
        <Page />
      </DashboardLayout>,
    );

    expect(mockHeaderUnmounted).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Sessão não encontrada')).toBeInTheDocument();
    mockAuthUser = { id: 'u' };
  });
});
