import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import DashboardLayout from './layout';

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
    user: { id: 'u' },
    loading: false,
    isAdminGeral: true,
    hasPermission: () => true,
    logout: jest.fn(),
  }),
}));
jest.mock('@/components/Sidebar', () => ({ Sidebar: () => null }));
jest.mock('@/components/Header', () => ({ Header: () => null }));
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
    render(
      <DashboardLayout>
        <Page />
      </DashboardLayout>,
    );

    await choose('a');
    expect(screen.getByText('página')).toBeInTheDocument();
    mounted.mockClear();

    await choose('a');
    expect(mounted).not.toHaveBeenCalled();

    await choose('b');
    expect(mounted).toHaveBeenCalledTimes(1);
  });
});
