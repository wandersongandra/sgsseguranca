import { useState, useEffect, useMemo, useCallback } from 'react';
import { useLatestRequest } from '@/hooks/useLatestRequest';
import {
  RemovedUser,
  usersService,
  User,
  UserIdentityType,
} from '@/services/usersService';
import { handleApiError } from '@/lib/error-handler';
import { toast } from 'sonner';
import { authService } from '@/services/authService';
import {
  createStepUpCredential,
  type StepUpCredentialMethod,
} from '@/lib/step-up-credential';
import { selectedTenantStore } from '@/lib/selectedTenantStore';
import { sessionStore } from '@/lib/sessionStore';

type PendingDeleteAction = 'gdpr_erasure' | 'hard_delete';
export type UsersStatusFilter = 'active' | 'removed';

function resolveActiveCompanyId(): string | undefined {
  return (
    selectedTenantStore.get()?.companyId ||
    sessionStore.get()?.companyId ||
    undefined
  );
}

export function useUsers() {
  const [users, setUsers] = useState<User[]>([]);
  const [removedUsers, setRemovedUsers] = useState<RemovedUser[]>([]);
  const [statusFilter, setStatusFilterState] =
    useState<UsersStatusFilter>('active');
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [stepUpValue, setStepUpValue] = useState('');
  const [stepUpMethod, setStepUpMethod] =
    useState<StepUpCredentialMethod>('password');
  const [pendingDeleteAction, setPendingDeleteAction] =
    useState<PendingDeleteAction>('gdpr_erasure');

  const setStatusFilter = useCallback((next: UsersStatusFilter) => {
    setPage(1);
    setSearchTerm('');
    setStatusFilterState(next);
  }, []);

  const beginUsersRequest = useLatestRequest();
  const loadUsers = useCallback(async () => {
    const isLatest = beginUsersRequest();
    try {
      setLoading(true);
      if (statusFilter === 'removed') {
        const res = await usersService.findRemovedPaginated({
          page,
          limit,
          companyId: resolveActiveCompanyId(),
        });
        setRemovedUsers(res.data);
        setTotal(res.total);
        setLastPage(res.lastPage);
        return;
      }

      const res = await usersService.findPaginated({
        page,
        limit,
        identityType: UserIdentityType.SYSTEM_USER,
      });
      if (!isLatest()) return;
      setUsers(res.data);
      setTotal(res.total);
      setLastPage(res.lastPage);
    } catch (error) {
      if (!isLatest()) return;
      handleApiError(error, 'Usuários');
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [beginUsersRequest, page, limit, statusFilter]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const requestGdprErase = useCallback((id: string) => {
    setPendingDeleteAction('gdpr_erasure');
    setConfirmDeleteId(id);
  }, []);

  const requestHardDelete = useCallback((id: string) => {
    setPendingDeleteAction('hard_delete');
    setConfirmDeleteId(id);
  }, []);

  const confirmDelete = useCallback(async () => {
    if (!confirmDeleteId) return;
    setDeleteLoading(true);
    try {
      const credential = createStepUpCredential(stepUpMethod, stepUpValue);
      if (!credential) {
        toast.error(
          stepUpMethod === 'mfa'
            ? 'Informe o código MFA (6 a 8 dígitos) ou um código de recuperação.'
            : 'Informe sua senha.',
        );
        return;
      }

      const reason =
        pendingDeleteAction === 'hard_delete'
          ? 'user_delete'
          : 'user_gdpr_erasure';
      const stepUp = await authService.verifyStepUp({ reason, ...credential });

      if (pendingDeleteAction === 'hard_delete') {
        await usersService.delete(
          confirmDeleteId,
          stepUp.stepUpToken,
          resolveActiveCompanyId(),
        );
        setUsers((prev) => prev.filter((u) => u.id !== confirmDeleteId));
        toast.success('Usuário excluído definitivamente.');
      } else {
        await usersService.gdprErasure(
          confirmDeleteId,
          stepUp.stepUpToken,
          resolveActiveCompanyId(),
        );
        setUsers((prev) => prev.filter((u) => u.id !== confirmDeleteId));
        setRemovedUsers((prev) =>
          prev.filter((u) => u.id !== confirmDeleteId),
        );
        setTotal((prev) => Math.max(0, prev - 1));
        toast.success('Dados anonimizados e usuário desativado!');
      }
      setConfirmDeleteId(null);
      setStepUpValue('');
      setStepUpMethod('password');
    } catch (error) {
      handleApiError(error, 'Usuário');
    } finally {
      setDeleteLoading(false);
    }
  }, [confirmDeleteId, pendingDeleteAction, stepUpMethod, stepUpValue]);

  const filteredUsers = useMemo(() => {
    const term = searchTerm.toLowerCase();
    return users.filter(
      (user) =>
        (user.nome ?? '').toLowerCase().includes(term) ||
        (user.cpf ?? '').includes(term) ||
        (user.email ?? '').toLowerCase().includes(term),
    );
  }, [users, searchTerm]);

  const filteredRemovedUsers = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return removedUsers;
    return removedUsers.filter((user) => {
      const siteNames = user.sites?.map((s) => s.nome).join(' ') ?? '';
      return (
        (user.nome ?? '').toLowerCase().includes(term) ||
        (user.funcao ?? '').toLowerCase().includes(term) ||
        (user.site?.nome ?? '').toLowerCase().includes(term) ||
        siteNames.toLowerCase().includes(term)
      );
    });
  }, [removedUsers, searchTerm]);

  return {
    users,
    removedUsers,
    filteredRemovedUsers,
    statusFilter,
    setStatusFilter,
    loading,
    filteredUsers,
    searchTerm,
    setSearchTerm,
    page,
    setPage,
    limit,
    total,
    lastPage,
    requestGdprErase,
    requestHardDelete,
    confirmDelete,
    confirmDeleteId,
    setConfirmDeleteId,
    deleteLoading,
    stepUpValue,
    setStepUpValue,
    stepUpMethod,
    setStepUpMethod,
    pendingDeleteAction,
    loadUsers,
  };
}
