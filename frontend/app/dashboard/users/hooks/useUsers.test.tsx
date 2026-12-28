import { renderHook, waitFor, act } from '@testing-library/react';
import { toast } from 'sonner';

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
    success: jest.fn(),
  },
}));

jest.mock('@/lib/error-handler', () => ({
  handleApiError: jest.fn(),
}));

jest.mock('@/lib/sessionStore', () => ({
  sessionStore: {
    get: jest.fn(() => ({ companyId: 'company-x' })),
  },
}));

jest.mock('@/lib/selectedTenantStore', () => ({
  selectedTenantStore: {
    get: jest.fn(() => ({ companyId: 'company-x', companyName: 'Empresa X' })),
  },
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

import { useUsers } from './useUsers';
import { usersService, UserIdentityType } from '@/services/usersService';
import { authService } from '@/services/authService';
import type { User as UserType } from '@/services/usersService';

const findPaginatedMock = usersService.findPaginated as jest.Mock;
const findRemovedPaginatedMock = usersService.findRemovedPaginated as jest.Mock;
const hardDeleteMock = usersService.delete as jest.Mock;
const gdprErasureMock = usersService.gdprErasure as jest.Mock;
const verifyStepUpMock = authService.verifyStepUp as jest.Mock;

function makeUser(overrides: Partial<UserType> = {}): UserType {
  return {
    id: 'user-1',
    nome: 'Fulano',
    email: 'fulano@example.com',
    cpf: '12345678900',
    role: 'colaborador',
    company_id: 'company-x',
    profile_id: 'profile-1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  findPaginatedMock.mockResolvedValue({
    data: [
      makeUser({ id: 'user-1', nome: 'Ana', cpf: '11111111111' }),
      makeUser({ id: 'user-2', nome: 'Bruno', cpf: '22222222222' }),
    ],
    total: 2,
    lastPage: 1,
  });
  verifyStepUpMock.mockResolvedValue({ stepUpToken: 'token-123' });
  findRemovedPaginatedMock.mockResolvedValue({
    data: [],
    total: 0,
    lastPage: 1,
  });
  (UserIdentityType.SYSTEM_USER as string);
});

describe('useUsers', () => {
  it('não quebra quando um usuário tem cpf null (regressão do crash .includes)', async () => {
    findPaginatedMock.mockResolvedValue({
      data: [
        makeUser({ id: 'user-1', nome: 'Ana', cpf: '11111111111' }),
        makeUser({ id: 'user-2', nome: 'Anonimizado', cpf: null }),
      ],
      total: 2,
      lastPage: 1,
    });

    const { result } = renderHook(() => useUsers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.setSearchTerm('ana');
    });

    await waitFor(() => {
      expect(result.current.filteredUsers.map((u) => u.id)).toEqual(['user-1']);
    });
  });

  it('não quebra quando nome é undefined e busca vazia retorna todos', async () => {
    findPaginatedMock.mockResolvedValue({
      data: [
        makeUser({ id: 'user-1', nome: undefined as unknown as string, cpf: '11111111111' }),
        makeUser({ id: 'user-2', nome: 'Bruno', cpf: null }),
      ],
      total: 2,
      lastPage: 1,
    });

    const { result } = renderHook(() => useUsers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.filteredUsers).toHaveLength(2);
  });

  it('hard delete envia companyId resolvido do tenant/sessão', async () => {
    hardDeleteMock.mockResolvedValue(undefined);

    const { result } = renderHook(() => useUsers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.requestHardDelete('user-1');
    });
    act(() => {
      result.current.setStepUpValue('123456');
    });
    await act(async () => {
      await result.current.confirmDelete();
    });

    expect(hardDeleteMock).toHaveBeenCalledWith('user-1', 'token-123', 'company-x');
    expect(result.current.users.map((u) => u.id)).toEqual(['user-2']);
    expect(toast.success).toHaveBeenCalled();
  });

  it('gdpr erasure remove o usuário da lista local', async () => {
    gdprErasureMock.mockResolvedValue(undefined);

    const { result } = renderHook(() => useUsers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.requestGdprErase('user-2');
    });
    act(() => {
      result.current.setStepUpValue('123456');
    });
    await act(async () => {
      await result.current.confirmDelete();
    });

    expect(gdprErasureMock).toHaveBeenCalledWith('user-2', 'token-123', 'company-x');
    expect(result.current.users.map((u) => u.id)).toEqual(['user-1']);
    expect(toast.success).toHaveBeenCalled();
  });

  it('envia uma senha só de dígitos como senha, sem deduzir que é código MFA', async () => {
    hardDeleteMock.mockResolvedValue(undefined);

    const { result } = renderHook(() => useUsers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.requestHardDelete('user-1');
    });
    act(() => {
      result.current.setStepUpValue('12345678');
    });
    await act(async () => {
      await result.current.confirmDelete();
    });

    expect(verifyStepUpMock).toHaveBeenCalledWith({
      reason: 'user_delete',
      password: '12345678',
    });
  });

  it('envia o código de recuperação como código quando o método MFA é escolhido', async () => {
    gdprErasureMock.mockResolvedValue(undefined);

    const { result } = renderHook(() => useUsers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.requestGdprErase('user-2');
      result.current.setStepUpMethod('mfa');
    });
    act(() => {
      result.current.setStepUpValue('aaaa-bbbb-cccc-dddd');
    });
    await act(async () => {
      await result.current.confirmDelete();
    });

    expect(verifyStepUpMock).toHaveBeenCalledWith({
      reason: 'user_gdpr_erasure',
      code: 'AAAA-BBBB-CCCC-DDDD',
    });
    expect(result.current.stepUpMethod).toBe('password');
  });

  it('não chama a API quando o código MFA está mal formado', async () => {
    const { result } = renderHook(() => useUsers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.requestHardDelete('user-1');
      result.current.setStepUpMethod('mfa');
    });
    act(() => {
      result.current.setStepUpValue('senha-errada');
    });
    await act(async () => {
      await result.current.confirmDelete();
    });

    expect(verifyStepUpMock).not.toHaveBeenCalled();
    expect(hardDeleteMock).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      'Informe o código MFA (6 a 8 dígitos) ou um código de recuperação.',
    );
  });

  it('alterna para removidos, carrega lista sem CPF/e-mail e remove linha após anonimização com step-up', async () => {
    findRemovedPaginatedMock.mockResolvedValue({
      data: [
        {
          id: 'rem-1',
          nome: 'Ex Trabalhador',
          funcao: 'Armador',
          site_id: 'site-1',
          site: { id: 'site-1', nome: 'Obra Beta' },
          deleted_at: '2026-04-02T15:00:00.000Z',
        },
      ],
      total: 1,
      lastPage: 1,
    });
    gdprErasureMock.mockResolvedValue(undefined);

    const { result } = renderHook(() => useUsers());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.setStatusFilter('removed');
    });

    await waitFor(() =>
      expect(result.current.removedUsers.map((u) => u.id)).toEqual(['rem-1']),
    );
    expect(findRemovedPaginatedMock).toHaveBeenCalledWith({
      page: 1,
      limit: 20,
      companyId: 'company-x',
    });

    act(() => {
      result.current.requestGdprErase('rem-1');
    });
    act(() => {
      result.current.setStepUpValue('SenhaSegura#1');
    });
    await act(async () => {
      await result.current.confirmDelete();
    });

    expect(verifyStepUpMock).toHaveBeenCalledWith({
      reason: 'user_gdpr_erasure',
      password: 'SenhaSegura#1',
    });
    expect(gdprErasureMock).toHaveBeenCalledWith(
      'rem-1',
      'token-123',
      'company-x',
    );
    expect(result.current.removedUsers).toEqual([]);
  });
});