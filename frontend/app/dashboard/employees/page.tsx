'use client';
import { logger } from '@/lib/logger';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useLatestRequest } from '@/hooks/useLatestRequest';
import { useDebounce } from '@/hooks/useDebounce';
import Link from 'next/link';
import {
  Building2,
  Clock3,
  Map as MapIcon,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
} from 'lucide-react';
import { ModalFrame, ModalHeader, ModalBody, ModalFooter } from '@/components/ui/modal-frame';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { usersService, User } from '@/services/usersService';
import { maskCpf } from '@/lib/format/cpf';
import { authService } from '@/services/authService';
import {
  createStepUpCredential,
  type StepUpCredentialMethod,
} from '@/lib/step-up-credential';
import { PaginationControls } from '@/components/PaginationControls';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState, ErrorState, InlineLoadingState } from '@/components/ui/state';
import { InlineCallout } from '@/components/ui/inline-callout';
import { StatusPill } from '@/components/ui/status-pill';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ListPageLayout } from '@/components/layout';
import { cn } from '@/lib/utils';
import { selectedTenantStore } from '@/lib/selectedTenantStore';
import { sessionStore } from '@/lib/sessionStore';
import { ResponsiveDataList } from '@/components/ui/responsive-data-list';
import {
  CatalogMobileCard,
  catalogMobileActionClassName,
} from '../components/CatalogMobileCard';
import { formatCountLabel } from '@/lib/count-label';
import { showApiError } from '@/lib/error-handler';

const searchInputClassName =
  'w-full rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-base)] py-2 pl-10 pr-4 text-sm text-[var(--ds-color-text-primary)] motion-safe:transition-all motion-safe:duration-[var(--ds-motion-base)] focus:border-[var(--ds-color-focus)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-color-focus-ring)]';

export default function EmployeesPage() {
  const [employees, setEmployees] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDebounce(searchTerm);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(() =>
    selectedTenantStore.get()?.companyId || sessionStore.get()?.companyId || null,
  );
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [stepUpCode, setStepUpCode] = useState('');
  const [stepUpMethod, setStepUpMethod] =
    useState<StepUpCredentialMethod>('password');
  const [stepUpLoading, setStepUpLoading] = useState(false);
  const [stepUpError, setStepUpError] = useState<string | null>(null);

  useEffect(() => {
    const syncActiveCompanyId = () => {
      setActiveCompanyId(
        selectedTenantStore.get()?.companyId ||
          sessionStore.get()?.companyId ||
          null,
      );
    };

    syncActiveCompanyId();
    const unsubscribe = selectedTenantStore.subscribe(syncActiveCompanyId);
    return () => {
      unsubscribe();
    };
  }, []);

  const handlePrevPage = useCallback(() => {
    setPage((current) => Math.max(1, current - 1));
  }, [setPage]);

  const handleNextPage = useCallback(() => {
    setPage((current) => Math.min(lastPage, current + 1));
  }, [lastPage, setPage]);

  const beginEmployeesRequest = useLatestRequest();
  const loadEmployees = useCallback(async () => {
    const isLatest = beginEmployeesRequest();
    try {
      setLoading(true);
      setLoadError(null);
      if (!activeCompanyId) {
        setEmployees([]);
        setTotal(0);
        setLastPage(1);
        return;
      }
      const res = await usersService.findPaginated({
        page,
        search: deferredSearchTerm || undefined,
        companyId: activeCompanyId,
      });
      if (!isLatest()) return;
      setEmployees(res.data);
      setTotal(res.total);
      setLastPage(res.lastPage);
    } catch (error) {
      if (!isLatest()) return;
      logger.error('Erro ao carregar funcionários:', error);
      setLoadError('Não foi possível carregar a lista de funcionários.');
      showApiError(error, 'Erro ao carregar lista de funcionários.');
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [beginEmployeesRequest, activeCompanyId, page, deferredSearchTerm]);

  useEffect(() => {
    setPage(1);
  }, [deferredSearchTerm]);

  useEffect(() => {
    void loadEmployees();
  }, [loadEmployees]);

  function handleDelete(id: string) {
    if (!activeCompanyId) {
      toast.error('Selecione uma empresa antes de excluir um funcionário.');
      return;
    }
    setDeleteTargetId(id);
    setStepUpCode('');
    setStepUpMethod('password');
    setStepUpError(null);
    setIsDeleteModalOpen(true);
  }

  function handleCloseModal() {
    if (stepUpLoading) return;
    setIsDeleteModalOpen(false);
  }

  async function handleConfirmDelete() {
    if (!deleteTargetId || !activeCompanyId) {
      toast.error('Selecione um funcionário e uma empresa antes de confirmar.');
      return;
    }

    const credential = createStepUpCredential(stepUpMethod, stepUpCode);
    if (!credential) {
      toast.error(
        stepUpMethod === 'mfa'
          ? 'Informe o código MFA (6 a 8 dígitos) ou um código de recuperação.'
          : 'Informe sua senha.',
      );
      return;
    }

    try {
      setStepUpLoading(true);
      setStepUpError(null);

      const stepUp = await authService.verifyStepUp({
        reason: 'user_delete',
        ...credential,
      });

      await usersService.delete(
        deleteTargetId,
        stepUp.stepUpToken,
        activeCompanyId || undefined,
      );
      setEmployees((current) => current.filter((employee) => employee.id !== deleteTargetId));
      toast.success('Funcionário excluído com sucesso.');
      setIsDeleteModalOpen(false);
      setDeleteTargetId(null);
      setStepUpCode('');
    } catch (error) {
      logger.error('Erro ao excluir funcionário:', error);
      setStepUpError(
        stepUpMethod === 'mfa'
          ? 'Código inválido ou erro na operação. Tente novamente.'
          : 'Senha incorreta ou erro na operação. Tente novamente.',
      );
    } finally {
      setStepUpLoading(false);
    }
  }

  const displayedEmployees = useMemo(
    () => employees.filter((employee) => employee.profile?.nome !== 'Administrador Geral'),
    [employees],
  );

  const summary = useMemo(() => {
    const companies = new Set(displayedEmployees.map((employee) => employee.company?.id).filter(Boolean));
    const withSite = displayedEmployees.filter((employee) => employee.site?.id).length;

    return {
      visible: displayedEmployees.length,
      companies: companies.size,
      withSite,
      withoutSite: Math.max(displayedEmployees.length - withSite, 0),
    };
  }, [displayedEmployees]);

  if (loadError) {
    return (
      <ErrorState
        title="Falha ao carregar funcionários"
        description={loadError}
        action={
          <Button type="button" onClick={loadEmployees}>
            Tentar novamente
          </Button>
        }
      />
    );
  }

  return (
    <ListPageLayout
      eyebrow="Base de pessoas"
      title="Funcionários"
      description="Gerencie colaboradores por empresa, obra/setor e contexto operacional."
      icon={<UserRound className="h-5 w-5" />}
      actions={
        <Link href="/dashboard/employees/new" className={buttonVariants()}>
          <Plus className="mr-2 h-4 w-4" />
          Novo funcionário
        </Link>
      }
      metrics={
        loading && displayedEmployees.length === 0
          ? []
          : [
        {
          label: 'Funcionários no recorte',
          value: total,
          note: 'Colaboradores visíveis nesta página.',
        },
        {
          label: 'Empresas no recorte',
          value: summary.companies,
          note: 'Diversidade de vínculo empresarial.',
          tone: 'primary',
        },
        {
          label: 'Vinculados a obra',
          value: summary.withSite,
          note: 'Colaboradores com contexto de campo definido.',
          tone: 'success',
        },
        {
          label: 'Sem obra vinculada',
          value: summary.withoutSite,
          note: 'Pendências de alocação operacional.',
          tone: 'warning',
        },
          ]
      }
      toolbarTitle="Base de funcionários"
      toolbarDescription={`${formatCountLabel(displayedEmployees.length, 'registro visível', 'registros visíveis')} nesta página, com administrador geral oculto da visão operacional.`}
      toolbarContent={
        <div className="ds-list-search">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ds-color-text-muted)]" />
          <input
            type="text"
            placeholder="Pesquisar por nome ou CPF"
            aria-label="Pesquisar funcionários por nome ou CPF"
            className={searchInputClassName}
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
          />
        </div>
      }
      footer={
        displayedEmployees.length > 0 ? (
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
          {loading && displayedEmployees.length === 0 ? (
            <div className="p-6">
              <InlineLoadingState label="Carregando funcionários..." />
            </div>
          ) : null}

          {summary.withoutSite > 0 ? (
            <InlineCallout
              tone="warning"
              icon={<ShieldCheck className="h-4 w-4" />}
              title="Atenção operacional"
              description={`Há ${formatCountLabel(summary.withoutSite, 'colaborador sem obra/setor vinculado', 'colaboradores sem obra/setor vinculado')} nesta página. Revise a alocação para evitar inconsistências em APR, PT e relatórios por obra.`}
            />
          ) : null}

        {!loading && displayedEmployees.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Nenhum funcionário encontrado"
              description={
                deferredSearchTerm
                  ? 'Nenhum colaborador corresponde ao filtro aplicado.'
                  : 'Ainda não existem funcionários operacionais cadastrados para este tenant.'
              }
              action={
                !deferredSearchTerm ? (
                  <Link
                    href="/dashboard/employees/new"
                    className={cn(buttonVariants(), 'inline-flex items-center')}
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    Novo funcionário
                  </Link>
                ) : undefined
              }
            />
          </div>
        ) : (
          <ResponsiveDataList
            items={displayedEmployees}
            getKey={(employee) => employee.id}
            mobileClassName="grid min-w-0 gap-3 p-3"
            desktop={() => (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>CPF</TableHead>
                <TableHead>Função</TableHead>
                <TableHead>Empresa</TableHead>
                <TableHead>Obra/Setor</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {displayedEmployees.map((employee) => (
                <TableRow key={employee.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[color:var(--ds-color-action-primary)]/12 text-[var(--ds-color-action-primary)]">
                        <UserRound className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="font-medium text-[var(--ds-color-text-primary)]">
                          {employee.nome}
                        </div>
                        <div className="text-xs text-[var(--ds-color-text-muted)]">
                          Perfil {employee.profile?.nome ?? 'Não definido'}
                        </div>
                        <div className="mt-1">
                          <EmployeeAccessPill employee={employee} />
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>{maskCpf(employee.cpf)}</TableCell>
                  <TableCell className="text-[var(--ds-color-text-secondary)]">
                    {employee.funcao || '-'}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2 text-[var(--ds-color-text-secondary)]">
                      <Building2 className="h-4 w-4 text-[var(--ds-color-text-muted)]" />
                      <span>{employee.company?.razao_social || 'N/A'}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2 text-[var(--ds-color-text-secondary)]">
                      <MapIcon className="h-4 w-4 text-[var(--ds-color-text-muted)]" />
                      <span>
                        {employee.site?.nome || (
                          <span className="text-[var(--ds-color-text-muted)]">Não vinculada</span>
                        )}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Link
                        href={`/dashboard/employees/${employee.id}`}
                        className={buttonVariants({ size: 'icon', variant: 'ghost' })}
                        title="Editar funcionário"
                      >
                        <Pencil className="h-4 w-4" />
                      </Link>
                      <Link
                        href={`/dashboard/workers/timeline?userId=${employee.id}`}
                        className={buttonVariants({ size: 'icon', variant: 'ghost' })}
                        title="Abrir timeline operacional"
                      >
                        <Clock3 className="h-4 w-4" />
                      </Link>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={() => handleDelete(employee.id)}
                        title="Excluir funcionário"
                        className="text-[var(--ds-color-danger)] hover:bg-[color:var(--ds-color-danger)]/10 hover:text-[var(--ds-color-danger)]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
            )}
            mobile={(employee) => (
              <CatalogMobileCard
                title={employee.nome}
                description={employee.funcao || 'Função não informada'}
                fields={[
                  { label: 'CPF', value: maskCpf(employee.cpf) },
                  { label: 'Perfil', value: employee.profile?.nome || 'Não definido' },
                  { label: 'Empresa', value: employee.company?.razao_social || 'N/A' },
                  { label: 'Obra/Setor', value: employee.site?.nome || 'Não vinculada' },
                  { label: 'Acesso', value: <EmployeeAccessPill employee={employee} /> },
                ]}
                actionsLabel={`Ações do funcionário ${employee.nome}`}
                actions={
                  <>
                    <Link href={`/dashboard/employees/${employee.id}`} className={cn(buttonVariants({ size: 'sm', variant: 'outline' }), catalogMobileActionClassName, 'min-h-11')}>
                      <Pencil className="h-4 w-4" /> Editar
                    </Link>
                    <Link href={`/dashboard/workers/timeline?userId=${employee.id}`} className={cn(buttonVariants({ size: 'sm', variant: 'outline' }), catalogMobileActionClassName, 'min-h-11')}>
                      <Clock3 className="h-4 w-4" /> Timeline
                    </Link>
                    <Button type="button" size="sm" variant="outline" onClick={() => handleDelete(employee.id)} className={cn(catalogMobileActionClassName, 'min-h-11 text-[var(--ds-color-danger)]')}>
                      <Trash2 className="h-4 w-4" /> Excluir
                    </Button>
                  </>
                }
              />
            )}
          />
        )}
      </div>

      <ModalFrame isOpen={isDeleteModalOpen} onClose={handleCloseModal} shellClassName="max-w-sm">
        <ModalHeader
          title="Confirmar exclusão de funcionário"
          description="Esta ação requer verificação adicional de segurança."
          onClose={handleCloseModal}
          icon={<ShieldCheck className="h-5 w-5" />}
        />
        <ModalBody>
          <label htmlFor="stepUpMethod" className="block text-sm font-medium text-[var(--ds-color-text-secondary)]">
            Método de confirmação
          </label>
          <select
            id="stepUpMethod"
            value={stepUpMethod}
            onChange={(e) => {
              const method = e.target.value;
              if (method !== 'password' && method !== 'mfa') return;
              setStepUpMethod(method);
              setStepUpCode('');
              setStepUpError(null);
            }}
            disabled={stepUpLoading}
            className="mt-1.5 mb-3 w-full rounded-md border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
          >
            <option value="password">Senha atual</option>
            <option value="mfa">Código MFA ou de recuperação</option>
          </select>
          <label htmlFor="stepUpCode" className="block text-sm font-medium text-[var(--ds-color-text-secondary)]">
            {stepUpMethod === 'mfa' ? 'Código MFA ou de recuperação' : 'Senha atual'}
          </label>
          <Input
            id="stepUpCode"
            type={stepUpMethod === 'mfa' ? 'text' : 'password'}
            inputMode={stepUpMethod === 'mfa' ? 'text' : undefined}
            placeholder={
              stepUpMethod === 'mfa'
                ? '6 a 8 dígitos ou XXXX-XXXX-XXXX-XXXX'
                : 'Digite sua senha'
            }
            value={stepUpCode}
            onChange={(e) => setStepUpCode(e.target.value)}
            disabled={stepUpLoading}
            autoComplete={stepUpMethod === 'mfa' ? 'one-time-code' : 'current-password'}
            aria-invalid={!!stepUpError}
            className="mt-1.5"
          />
          {stepUpError ? (
            <p role="alert" className="mt-2 text-xs font-medium text-[var(--ds-color-danger)]">
              {stepUpError}
            </p>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <div className="flex justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => setIsDeleteModalOpen(false)} disabled={stepUpLoading}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleConfirmDelete}
              disabled={stepUpLoading || !stepUpCode.trim()}
            >
              {stepUpLoading ? 'Verificando...' : 'Excluir funcionário'}
            </Button>
          </div>
        </ModalFooter>
      </ModalFrame>
    </ListPageLayout>
  );
}

function EmployeeAccessPill({ employee }: { employee: User }) {
  if (employee.access_status === 'credentialed') {
    return (
      <StatusPill tone="success" size="sm">
        Com acesso
      </StatusPill>
    );
  }

  if (employee.access_status === 'missing_credentials') {
    return (
      <StatusPill tone="warning" size="sm">
        Credencial pendente
      </StatusPill>
    );
  }

  if (employee.access_status === 'no_login') {
    return (
      <StatusPill tone="info" size="sm">
        Sem login
      </StatusPill>
    );
  }

  return (
    <StatusPill tone="neutral" size="sm">
      Não classificado
    </StatusPill>
  );
}
