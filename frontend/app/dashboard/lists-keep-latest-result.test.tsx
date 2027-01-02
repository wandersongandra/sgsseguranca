import type { ComponentType } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ActivitiesPage from './activities/page';
import EmployeesPage from './employees/page';
import EpisPage from './epis/page';
import MachinesPage from './machines/page';
import SitesPage from './sites/page';
import ToolsPage from './tools/page';
import { selectedTenantStore } from '@/lib/selectedTenantStore';
import { sessionStore } from '@/lib/sessionStore';
import { activitiesService } from '@/services/activitiesService';
import { episService } from '@/services/episService';
import { machinesService } from '@/services/machinesService';
import { sitesService } from '@/services/sitesService';
import { toolsService } from '@/services/toolsService';
import { usersService } from '@/services/usersService';

jest.mock('sonner', () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}));
jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1' },
    hasPermission: () => true,
    isAdminGeral: false,
  }),
}));

type Search = { search?: string };
type Service = { findPaginated: (options: Search) => Promise<unknown> };

const screens: [string, ComponentType, Service][] = [
  ['atividades', ActivitiesPage, activitiesService as unknown as Service],
  ['EPIs', EpisPage, episService as unknown as Service],
  ['funcionários', EmployeesPage, usersService as unknown as Service],
  ['ferramentas', ToolsPage, toolsService as unknown as Service],
  ['máquinas', MachinesPage, machinesService as unknown as Service],
  ['obras', SitesPage, sitesService as unknown as Service],
];

const pageWith = (nome: string) => ({
  data: [{ id: nome, nome, company_id: 'company-1' }],
  total: 1,
  page: 1,
  lastPage: 1,
});

/** A busca antiga pode responder depois da nova: a tela fica com a nova. */
describe('listas com busca', () => {
  beforeEach(() => {
    selectedTenantStore.clear();
    sessionStore.set({
      userId: 'user-1',
      companyId: 'company-1',
      user: { id: 'user-1', companyId: 'company-1', isAdminGeral: false },
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it.each(screens)(
    '%s: a resposta atrasada não troca o resultado',
    async (_name, Screen, service) => {
      const answers = new Map<string, (value: unknown) => void>();
      jest.spyOn(service, 'findPaginated').mockImplementation(
        ({ search }) =>
          new Promise((resolve) => {
            if (!search) resolve(pageWith('Registro inicial'));
            else answers.set(search, resolve);
          }),
      );

      render(<Screen />);
      await screen.findAllByText('Registro inicial');

      const input = screen.getByPlaceholderText(/busca|nome/i);
      fireEvent.change(input, { target: { value: 'ant' } });
      await waitFor(() => expect(answers.has('ant')).toBe(true));
      fireEvent.change(input, { target: { value: 'nov' } });
      await waitFor(() => expect(answers.has('nov')).toBe(true));

      await act(async () => answers.get('nov')?.(pageWith('Resultado novo')));
      await act(async () => answers.get('ant')?.(pageWith('Resultado antigo')));

      expect(screen.getAllByText('Resultado novo').length).toBeGreaterThan(0);
      expect(screen.queryByText('Resultado antigo')).not.toBeInTheDocument();
    },
  );
});
