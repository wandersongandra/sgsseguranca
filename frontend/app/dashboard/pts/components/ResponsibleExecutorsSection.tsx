'use client';

import React, { useMemo } from 'react';
import { useFormContext } from 'react-hook-form';
import { CheckCircle2, PenLine } from 'lucide-react';
import type { PersonOption } from '@/services/usersService';
import { cn } from '@/lib/utils';
import { StatusPill } from '@/components/ui/status-pill';

export type PtTeamRoleField =
  | 'executantes'
  | 'supervisores_entrada'
  | 'vigias';

type ResponsibleExecutorsSectionProps = {
  filteredUsers: PersonOption[];
  selectedCompanyId: string;
  signatures: Record<string, { data: string; type: string }>;
  espacoConfinado?: boolean;
  onToggleExecutante: (userId: string) => void;
  onToggleRoleMember?: (roleField: PtTeamRoleField, userId: string) => void;
};

type RolePickerGroupProps = {
  title: string;
  description: string;
  roleField: PtTeamRoleField;
  usersList: PersonOption[];
  selectedIds: string[];
  blockedIds?: Set<string>;
  blockedLabel?: string;
  signatures: Record<string, { data: string; type: string }>;
  errorMessage?: string;
  onToggle: (userId: string) => void;
};

function RolePickerGroup({
  title,
  description,
  usersList,
  selectedIds,
  blockedIds,
  blockedLabel,
  signatures,
  errorMessage,
  onToggle,
}: RolePickerGroupProps) {
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-base font-semibold text-[var(--ds-color-text-primary)]">
          {title}
        </h3>
        <p className="text-xs text-[var(--ds-color-text-secondary)]">
          {description}
        </p>
        {errorMessage ? (
          <p className="mt-1 text-xs font-medium text-[var(--ds-color-danger)]">
            {errorMessage}
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {usersList.map((u) => {
          const isSelected = selectedIds.includes(u.id);
          const hasSignature = !!signatures[u.id]?.data;
          const isBlocked = !isSelected && Boolean(blockedIds?.has(u.id));

          return (
            <button
              key={u.id}
              type="button"
              disabled={isBlocked}
              onClick={() => onToggle(u.id)}
              title={isBlocked ? blockedLabel : undefined}
              className={cn(
                'flex w-full items-center justify-between rounded-xl border p-4 text-left motion-safe:transition-all',
                isBlocked
                  ? 'cursor-not-allowed border-[var(--ds-color-border-default)] bg-[color:var(--ds-color-surface-muted)]/35 opacity-60'
                  : 'hover:bg-[color:var(--ds-color-surface-muted)]/24',
                isSelected
                  ? 'border-[color:var(--ds-color-warning)]/24 bg-[color:var(--ds-color-warning-subtle)]'
                  : 'border-[var(--ds-color-border-default)]',
              )}
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[var(--ds-color-text-primary)]">
                  {u.nome}
                </p>
                <p className="truncate text-xs text-[var(--ds-color-text-secondary)]">
                  {u.funcao?.trim() || 'Função não informada'}
                </p>
                {isBlocked && blockedLabel ? (
                  <p className="mt-0.5 truncate text-[11px] font-medium text-[var(--ds-color-warning)]">
                    {blockedLabel}
                  </p>
                ) : null}
              </div>

              <div className="ml-3 flex shrink-0 items-center gap-2">
                {hasSignature ? (
                  <StatusPill tone="success">
                    <CheckCircle2 className="h-4 w-4" />
                    Assinado
                  </StatusPill>
                ) : (
                  <StatusPill>
                    <PenLine className="h-4 w-4" />
                    Assinar
                  </StatusPill>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ResponsibleExecutorsSection({
  filteredUsers,
  selectedCompanyId,
  signatures,
  espacoConfinado = false,
  onToggleExecutante,
  onToggleRoleMember,
}: ResponsibleExecutorsSectionProps) {
  const {
    watch,
    formState: { errors },
  } = useFormContext();
  const watchedExecutantes = watch('executantes') as string[] | undefined;
  const watchedSupervisores = watch('supervisores_entrada') as string[] | undefined;
  const watchedVigias = watch('vigias') as string[] | undefined;
  const selectedExecutanteIds = useMemo(
    () => watchedExecutantes || [],
    [watchedExecutantes],
  );
  const selectedSupervisorIds = useMemo(
    () => watchedSupervisores || [],
    [watchedSupervisores],
  );
  const selectedVigiaIds = useMemo(
    () => watchedVigias || [],
    [watchedVigias],
  );
  const watchedConfined = Boolean(espacoConfinado || watch('espaco_confinado'));

  const usersList = useMemo(() => filteredUsers || [], [filteredUsers]);
  const vigiaSet = useMemo(() => new Set(selectedVigiaIds), [selectedVigiaIds]);
  const executanteSet = useMemo(
    () => new Set(selectedExecutanteIds),
    [selectedExecutanteIds],
  );

  const toggleMember = (roleField: PtTeamRoleField, userId: string) => {
    if (onToggleRoleMember) {
      onToggleRoleMember(roleField, userId);
      return;
    }
    if (roleField === 'executantes') {
      onToggleExecutante(userId);
    }
  };

  const getFieldError = (field: PtTeamRoleField): string | undefined => {
    const err = errors?.[field];
    return err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
      ? err.message
      : undefined;
  };

  return (
    <div className="ds-form-section">
      <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold text-[var(--ds-color-text-primary)]">
        {watchedConfined
          ? 'Equipe da PET e Assinaturas (NR-33)'
          : 'Executantes e Assinaturas'}
        <span className="h-2 w-2 rounded-full bg-[var(--ds-color-success)]"></span>
      </h2>
      <p className="mb-6 text-sm text-[var(--ds-color-text-primary)]">
        {watchedConfined
          ? 'Selecione ao menos um supervisor de entrada, um vigia e os trabalhadores autorizados (executantes). O vigia não pode atuar como executante na mesma entrada.'
          : 'Selecione os executantes e colete as assinaturas necessárias.'}
      </p>

      {!selectedCompanyId ? (
        <div className="rounded-lg border border-[color:var(--ds-color-warning)]/18 bg-[color:var(--ds-color-warning-subtle)] p-4 text-sm text-[var(--ds-color-warning)]">
          Selecione uma empresa na etapa anterior para listar os colaboradores.
        </div>
      ) : usersList.length === 0 ? (
        <div className="rounded-lg border border-[var(--ds-color-border-default)] bg-[color:var(--ds-color-surface-muted)]/24 p-4 text-sm text-[var(--ds-color-text-primary)]">
          Nenhum colaborador encontrado para esta empresa.
        </div>
      ) : (
        <div className="space-y-6">
          {watchedConfined ? (
            <>
              <RolePickerGroup
                title="Supervisores de Entrada (NR-33)"
                description="Devem assinar a PET e acompanhar a liberação, medições iniciais, prorrogações e encerramento."
                roleField="supervisores_entrada"
                usersList={usersList}
                selectedIds={selectedSupervisorIds}
                signatures={signatures}
                errorMessage={getFieldError('supervisores_entrada')}
                onToggle={(userId) => toggleMember('supervisores_entrada', userId)}
              />
              <RolePickerGroup
                title="Vigias (NR-33)"
                description="Permanecem do lado externo durante toda a operação; não podem atuar como executantes autorizados."
                roleField="vigias"
                usersList={usersList}
                selectedIds={selectedVigiaIds}
                blockedIds={executanteSet}
                blockedLabel="Já selecionado como executante"
                signatures={signatures}
                errorMessage={getFieldError('vigias')}
                onToggle={(userId) => toggleMember('vigias', userId)}
              />
            </>
          ) : null}

          <RolePickerGroup
            title={
              watchedConfined
                ? 'Trabalhadores Autorizados / Executantes'
                : 'Executantes'
            }
            description={
              watchedConfined
                ? 'Trabalhadores autorizados a entrar no espaço confinado com ASO apto e NR-33 em dia.'
                : 'Selecione os executantes e colete as assinaturas.'
            }
            roleField="executantes"
            usersList={usersList}
            selectedIds={selectedExecutanteIds}
            blockedIds={watchedConfined ? vigiaSet : undefined}
            blockedLabel={
              watchedConfined ? 'Vigia não pode atuar como executante (NR-33)' : undefined
            }
            signatures={signatures}
            errorMessage={getFieldError('executantes')}
            onToggle={(userId) => toggleMember('executantes', userId)}
          />
        </div>
      )}
    </div>
  );
}
