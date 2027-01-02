'use client';

import { UserRound, Plus, Search, Shield, Building2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useMemo } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Permission } from '@/lib/permissions';
import { useUsers } from './hooks/useUsers';
import { UsersTable } from './components/UsersTable';
import { RemovedUsersTable } from './components/RemovedUsersTable';
import { PaginationControls } from '@/components/PaginationControls';
import { ListPageLayout } from '@/components/layout';
import { Button, buttonVariants } from '@/components/ui/button';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { formatCountLabel } from '@/lib/count-label';

export default function UsersPage() {
  const { hasPermission } = useAuth();
  const canManageUsers = hasPermission(Permission.CAN_MANAGE_USERS);
  const {
    loading,
    filteredUsers,
    filteredRemovedUsers,
    statusFilter,
    setStatusFilter,
    users,
    searchTerm,
    setSearchTerm,
    page,
    setPage,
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
  } = useUsers();

  const showingRemoved = canManageUsers && statusFilter === 'removed';

  const metrics = useMemo(() => {
    if (showingRemoved) {
      return {
        visiveis: filteredRemovedUsers.length,
        withEmail: 0,
        withProfile: 0,
        companies: 0,
      };
    }

    const withEmail = users.filter((user) => Boolean(user.email)).length;
    const withProfile = users.filter((user) => Boolean(user.profile?.nome)).length;
    const companies = new Set(users.map((user) => user.company_id).filter(Boolean)).size;

    return {
      visiveis: filteredUsers.length,
      withEmail,
      withProfile,
      companies,
    };
  }, [
    filteredRemovedUsers.length,
    filteredUsers.length,
    showingRemoved,
    users,
  ]);

  const handlePrevPage = useCallback(() => {
    setPage((current) => Math.max(1, current - 1));
  }, [setPage]);

  const handleNextPage = useCallback(() => {
    setPage((current) => Math.min(lastPage, current + 1));
  }, [lastPage, setPage]);

  return (
    <>
    <ListPageLayout
      eyebrow="Acesso e governança"
      title="Usuários"
      description="Gerencie os usuários cadastrados no sistema com um fluxo mais limpo e focado em operação."
      icon={<UserRound className="h-5 w-5" />}
      actions={
        <Link href="/dashboard/users/new" className={cn(buttonVariants(), 'inline-flex items-center')}>
          <Plus className="mr-2 h-4 w-4" />
          Novo usuário
        </Link>
      }
      metrics={
        showingRemoved
          ? [
              {
                label: 'Pessoas removidas',
                value: metrics.visiveis,
                note: `${formatCountLabel(total, 'pessoa removida pendente', 'pessoas removidas pendentes')} de anonimização.`,
                tone: 'warning',
              },
            ]
          : [
              {
                label: 'Total da página',
                value: metrics.visiveis,
                note: `${formatCountLabel(total, 'usuário', 'usuários')} no recorte atual.`,
              },
              {
                label: 'Com e-mail',
                value: metrics.withEmail,
                note: 'Cadastros com contato configurado.',
                tone: 'primary',
              },
              {
                label: 'Com perfil',
                value: metrics.withProfile,
                note: 'Permissões atribuídas no tenant.',
                tone: 'success',
              },
              {
                label: 'Empresas na página',
                value: metrics.companies,
                note: 'Distribuição visível por empresa.',
              },
            ]
      }
      toolbarTitle={showingRemoved ? 'Pessoas removidas' : 'Base de usuários'}
      toolbarDescription={
        showingRemoved
          ? 'Pessoas desligadas da empresa ainda não anonimizadas pela LGPD.'
          : 'Pesquise por nome, CPF ou e-mail sem navegar por blocos redundantes.'
      }
      toolbarContent={
        <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
          {canManageUsers ? (
            <div
              role="group"
              aria-label="Filtro de usuários"
              className="inline-flex items-center gap-1 rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-subtle)] p-1"
            >
              <Button
                type="button"
                size="sm"
                variant={!showingRemoved ? 'primary' : 'ghost'}
                aria-pressed={!showingRemoved}
                onClick={() => setStatusFilter('active')}
              >
                Ativos
              </Button>
              <Button
                type="button"
                size="sm"
                variant={showingRemoved ? 'primary' : 'ghost'}
                aria-pressed={showingRemoved}
                onClick={() => setStatusFilter('removed')}
              >
                Removidos
              </Button>
            </div>
          ) : null}
          <div className="ds-list-search">
            <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
              <Search className="h-4 w-4 text-[var(--ds-color-text-muted)]" />
            </span>
            <input
              type="text"
              aria-label={
                showingRemoved
                  ? 'Pesquisar pessoas removidas por nome, função ou obra'
                  : 'Pesquisar usuários por nome, CPF ou e-mail'
              }
              placeholder={
                showingRemoved
                  ? 'Pesquisar removidos...'
                  : 'Pesquisar usuários...'
              }
              className="w-full rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-base)] py-2 pl-10 pr-4 text-sm text-[var(--ds-color-text-primary)] motion-safe:transition-all motion-safe:duration-[var(--ds-motion-base)] focus:border-[var(--ds-color-focus)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-color-focus-ring)]"
              value={searchTerm}
              onChange={(e) => onSearchChangeSafe(setSearchTerm, e.target.value)}
            />
          </div>
        </div>
      }
      footer={
        !loading ? (
          <PaginationControls
            page={page}
            lastPage={lastPage}
            total={total}
            onPrev={handlePrevPage}
            onNext={handleNextPage}
          />
        ) : null
      }
    >
      <div className="space-y-4">
        <div className="mx-4 mt-4 flex flex-wrap gap-2">
          <span className="ds-badge ds-badge--info">
            <Shield className="h-3.5 w-3.5" />
            {showingRemoved
              ? 'Triagem de anonimização (LGPD)'
              : 'Gestão de acesso ativa'}
          </span>
          {!showingRemoved ? (
            <span className="ds-badge">
              <Building2 className="h-3.5 w-3.5" />
              {formatCountLabel(metrics.companies, 'empresa', 'empresas')} no recorte
            </span>
          ) : null}
        </div>
        {showingRemoved ? (
          <RemovedUsersTable
            users={filteredRemovedUsers}
            loading={loading}
            onGdprErase={requestGdprErase}
          />
        ) : (
          <UsersTable
            users={filteredUsers}
            loading={loading}
            onGdprErase={requestGdprErase}
            onHardDelete={requestHardDelete}
          />
        )}
      </div>
    </ListPageLayout>

    <ConfirmModal
      open={!!confirmDeleteId}
      onClose={() => setConfirmDeleteId(null)}
      onConfirm={() => void confirmDelete()}
      title={
        pendingDeleteAction === 'hard_delete'
          ? 'Excluir usuário definitivamente'
          : 'Anonimizar usuário (LGPD)'
      }
      description={
        pendingDeleteAction === 'hard_delete'
          ? 'O usuário será removido permanentemente do sistema. Esta ação não pode ser desfeita.'
          : 'Os dados pessoais serão anonimizados e o usuário será desativado permanentemente. Pelo prazo que a norma manda guardar, o nome continua nos exames médicos por 20 anos após o desligamento (40 para substâncias químicas cancerígenas e 30 para radiação ionizante), nas entregas de EPI e nos treinamentos (20 anos) e nas APRs, PTs e ARRs (5 anos). Nos outros documentos a pessoa aparece como titular excluído. Esta ação não pode ser desfeita.'
      }
      confirmLabel={
        pendingDeleteAction === 'hard_delete'
          ? 'Excluir definitivamente'
          : 'Anonimizar e desativar'
      }
      loading={deleteLoading}
    >
      <div className="space-y-2">
        <label
          htmlFor="users-step-up-method"
          className="text-xs font-semibold text-[var(--ds-color-text-secondary)]"
        >
          Método de confirmação
        </label>
        <select
          id="users-step-up-method"
          value={stepUpMethod}
          onChange={(e) => {
            const method = e.target.value;
            if (method !== 'password' && method !== 'mfa') return;
            setStepUpMethod(method);
            setStepUpValue('');
          }}
          disabled={deleteLoading}
          className="w-full rounded-md border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
        >
          <option value="password">Senha atual</option>
          <option value="mfa">Código MFA ou de recuperação</option>
        </select>
        <label
          htmlFor="users-step-up-credential"
          className="text-xs font-semibold text-[var(--ds-color-text-secondary)]"
        >
          {stepUpMethod === 'mfa' ? 'Código MFA ou de recuperação' : 'Senha atual'}
        </label>
        <Input
          id="users-step-up-credential"
          type={stepUpMethod === 'mfa' ? 'text' : 'password'}
          autoComplete={
            stepUpMethod === 'mfa' ? 'one-time-code' : 'current-password'
          }
          placeholder={
            stepUpMethod === 'mfa'
              ? '6 a 8 dígitos ou XXXX-XXXX-XXXX-XXXX'
              : 'Digite sua senha'
          }
          value={stepUpValue}
          onChange={(e) => setStepUpValue(e.target.value)}
          disabled={deleteLoading}
        />
      </div>
    </ConfirmModal>
    </>
  );
}

function onSearchChangeSafe(setter: (value: string) => void, value: string) {
  setter(value);
}
