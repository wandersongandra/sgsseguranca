import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import UsersPage from './page';
import { usersService } from '@/services/usersService';
import { authService } from '@/services/authService';
import { Permission } from '@/lib/permissions';
import { sessionStore } from '@/lib/sessionStore';
import { selectedTenantStore } from '@/lib/selectedTenantStore';

const hasPermissionMock = jest.fn();

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    hasPermission: hasPermissionMock,
  }),
}));

jest.mock('@/services/authService', () => ({
  authService: {
    verifyStepUp: jest.fn(),
  },
}));

jest.mock('@/services/usersService', () => ({
  usersService: {
    findPaginated: jest.fn(),
    findRemovedPaginated: jest.fn(),
    delete: jest.fn(),
    gdprErasure: jest.fn(),
  },
  UserIdentityType: {
    SYSTEM_USER: 'system_user',
    EMPLOYEE_SIGNER: 'employee_signer',
  },
}));

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn(),
  },
}));

describe('UsersPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    selectedTenantStore.clear();
    sessionStore.set({
      userId: 'admin-1',
      companyId: 'company-1',
      user: {
        id: 'admin-1',
        companyId: 'company-1',
        isAdminGeral: false,
      },
    });
    jest.mocked(usersService.findPaginated).mockResolvedValue({
      data: [
        {
          id: 'active-1',
          nome: 'Ana Ativa',
          email: 'ana@example.com',
          cpf: '12345678900',
          funcao: 'Engenheira',
          role: 'TST',
          company_id: 'company-1',
          profile_id: 'profile-1',
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      lastPage: 1,
    });
    jest.mocked(usersService.findRemovedPaginated).mockResolvedValue({
      data: [
        {
          id: 'removed-1',
          nome: 'Paulo Desligado',
          funcao: 'Montador',
          site_id: 'site-1',
          site: { id: 'site-1', nome: 'Obra Centro' },
          deleted_at: '2026-04-12T12:00:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      lastPage: 1,
    });
    jest.mocked(authService.verifyStepUp).mockResolvedValue({
      stepUpToken: 'step-up-123',
      expiresIn: 300,
    });
    jest.mocked(usersService.gdprErasure).mockResolvedValue(undefined);
  });

  it('oculta o filtro Removidos quando o usuário não tem permissão can_manage_users', async () => {
    hasPermissionMock.mockReturnValue(false);

    render(<UsersPage />);

    expect(await screen.findAllByText('Ana Ativa')).not.toHaveLength(0);
    expect(
      screen.queryByRole('button', { name: 'Removidos' }),
    ).not.toBeInTheDocument();
    expect(hasPermissionMock).toHaveBeenCalledWith(Permission.CAN_MANAGE_USERS);
  });

  it('exibe o filtro Removidos para can_manage_users, lista sem CPF/e-mail e anonimiza com step-up retirando da lista', async () => {
    hasPermissionMock.mockImplementation(
      (permission: string) => permission === Permission.CAN_MANAGE_USERS,
    );

    render(<UsersPage />);

    const removedButton = await screen.findByRole('button', {
      name: 'Removidos',
    });
    fireEvent.click(removedButton);

    expect(await screen.findAllByText('Paulo Desligado')).not.toHaveLength(0);
    expect(screen.getAllByText('Montador')).not.toHaveLength(0);
    expect(screen.getAllByText('Obra Centro')).not.toHaveLength(0);
    expect(screen.getAllByText('12/04/2026')).not.toHaveLength(0);
    expect(screen.queryByText('CPF')).not.toBeInTheDocument();
    expect(screen.queryByText(/ana@example\.com/)).not.toBeInTheDocument();

    const [eraseButton] = screen.getAllByRole('button', {
      name: /Anonimizar \(LGPD\)/i,
    });
    if (!eraseButton) {
      throw new Error('Botão Anonimizar (LGPD) não encontrado');
    }
    fireEvent.click(eraseButton);

    expect(
      await screen.findByText('Anonimizar usuário (LGPD)'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /exames médicos por 20 anos após o desligamento \(40 para substâncias químicas cancerígenas e 30 para radiação ionizante\), nas entregas de EPI e nos treinamentos \(20 anos\) e nas APRs, PTs e ARRs \(5 anos\)/i,
      ),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Senha atual'), {
      target: { value: 'SenhaForte#1' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Anonimizar e desativar' }),
    );

    await waitFor(() => {
      expect(authService.verifyStepUp).toHaveBeenCalledWith({
        reason: 'user_gdpr_erasure',
        password: 'SenhaForte#1',
      });
    });
    await waitFor(() => {
      expect(usersService.gdprErasure).toHaveBeenCalledWith(
        'removed-1',
        'step-up-123',
        'company-1',
      );
    });
    await waitFor(() => {
      expect(screen.queryByText('Paulo Desligado')).not.toBeInTheDocument();
    });
  });
});
