'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  DoorClosed,
  DoorOpen,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/layout';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ModalBody,
  ModalFooter,
  ModalFrame,
  ModalHeader,
} from '@/components/ui/modal-frame';
import { ErrorState, InlineLoadingState } from '@/components/ui/state';
import { useAuth } from '@/context/AuthContext';
import { Permission } from '@/lib/permissions';
import { getPetAccessTypeLabel } from '@/lib/pt-display';
import { formatCountLabel } from '@/lib/count-label';
import { cn } from '@/lib/utils';
import {
  ptsService,
  type PtAccessCreatePayload,
  type PtAccessEvent,
  type PtAccessInsideWorker,
  type PtAccessLogResponse,
  type PtAccessPerson,
  type PtApprovalRules,
} from '@/services/ptsService';
import { AtmosphericReadingsSection } from './AtmosphericReadingsSection';
import {
  canReconcilePetExitNow,
  canRecordPetAccessNow,
  extractOnlineAccessErrorMessage,
  extractOnlineAccessLoadErrorMessage,
  formatAccessDateTimeBr,
  formatAccessTimeSecondsBr,
  isAccessConflictError,
  isListedPetRecorder,
  isSnapshotStale,
  PET_NO_RESUME_AFTER_ABANDONO_MESSAGE,
  PET_VIGIA_ONLY_RECORD_MESSAGE,
} from './pet-vigia-helpers';
import type { PtFormData } from './pt-schema-and-data';

type ActionDialogState =
  | { kind: 'parada' | 'abandono' | 'retomada' }
  | { kind: 'correcao'; target: PtAccessEvent }
  | null;

const OPERACAO_BADGE: Record<
  'aberta' | 'parada' | 'abandono',
  { label: string; variant: 'success' | 'warning' | 'danger' }
> = {
  aberta: { label: 'Operação normal', variant: 'success' },
  parada: { label: 'Trabalho paralisado', variant: 'warning' },
  abandono: { label: 'Abandono ordenado', variant: 'danger' },
};

const EVENT_BADGE_VARIANT: Record<
  PtAccessEvent['tipo'],
  'success' | 'neutral' | 'warning' | 'danger' | 'info'
> = {
  entrada: 'success',
  saida: 'neutral',
  parada: 'warning',
  retomada: 'info',
  abandono: 'danger',
  correcao: 'neutral',
};

const ACTION_TITLES: Record<NonNullable<ActionDialogState>['kind'], string> = {
  parada: 'Registrar parada da atividade',
  abandono: 'Ordenar abandono imediato',
  retomada: 'Registrar retomada da atividade',
  correcao: 'Corrigir lançamento anterior',
};

const ACTION_DESCRIPTIONS: Record<NonNullable<ActionDialogState>['kind'], string> = {
  parada:
    'Bloqueia novas entradas até que seja registrada uma retomada. Informe o motivo da paralisação.',
  abandono:
    'Registra ordem de evacuação e bloqueia novas entradas. Todos os trabalhadores no interior devem registrar saída.',
  retomada:
    'Libera novamente o registro de entradas dos trabalhadores autorizados desta PET.',
  correcao:
    'Cria um evento de correção vinculado ao lançamento selecionado, mantendo a trilha append-only intacta.',
};

function PetVigiaReadingsPanel({
  snapshot,
  canRecordNow,
  approvalRules,
  userName,
  onReadingAppended,
}: {
  snapshot: PtAccessLogResponse;
  canRecordNow: boolean;
  approvalRules: PtApprovalRules | null;
  userName: string;
  onReadingAppended: () => void;
}) {
  const methods = useForm<PtFormData>({
    defaultValues: {
      status: snapshot.pt.status,
      medicoes_atmosfericas: snapshot.pt.medicoes_atmosfericas ?? [],
    } as Partial<PtFormData>,
  });

  useEffect(() => {
    methods.reset({
      status: snapshot.pt.status,
      medicoes_atmosfericas: snapshot.pt.medicoes_atmosfericas ?? [],
    } as Partial<PtFormData>);
  }, [methods, snapshot.pt.medicoes_atmosfericas, snapshot.pt.status]);

  const petAcceptsReadings =
    snapshot.pt.status === 'Aprovada' && !snapshot.pt.pdf_file_key;
  const readOnlyNotice =
    !canRecordNow && petAcceptsReadings
      ? 'Nesta tela, apenas vigias listados podem registrar novas medições durante o trabalho. Supervisores de entrada listados podem registrar novas medições abrindo a PET em "Ver PET" (seção Medições Atmosféricas).'
      : undefined;

  return (
    <FormProvider {...methods}>
      <AtmosphericReadingsSection
        ptId={snapshot.pt.id}
        readOnly
        canAppendReadings={canRecordNow}
        hasPersistedSignatures
        currentUserName={userName}
        approvalRules={approvalRules}
        onReadingAppended={onReadingAppended}
        displayMode="vigia-readonly"
        ptStartDate={snapshot.pt.data_hora_inicio}
        readOnlyNotice={readOnlyNotice}
      />
    </FormProvider>
  );
}

function buildAccessActionPayload(
  dialog: NonNullable<ActionDialogState>,
  reason: string,
  note: string,
): PtAccessCreatePayload {
  const trimmedReason = reason.trim();
  const trimmedNote = note.trim();
  if (dialog.kind === 'correcao') {
    return {
      tipo: 'correcao',
      referencia_acesso_id: dialog.target.id,
      motivo: trimmedReason,
      ...(trimmedNote ? { observacao: trimmedNote } : {}),
    };
  }
  return {
    tipo: dialog.kind,
    ...(trimmedReason ? { motivo: trimmedReason } : {}),
    ...(trimmedNote ? { observacao: trimmedNote } : {}),
  };
}

function PetVigiaActionModal({
  dialog,
  loading,
  submitError,
  onClose,
  onSubmit,
}: {
  dialog: ActionDialogState;
  loading: boolean;
  submitError?: string | null;
  onClose: () => void;
  onSubmit: (payload: PtAccessCreatePayload) => void;
}) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setReason('');
    setNote('');
    setValidationError(null);
  }, [dialog]);

  if (!dialog) return null;

  const requiresReason = dialog.kind !== 'retomada';
  const displayedError = validationError || submitError;

  const handleConfirm = () => {
    if (requiresReason && !reason.trim()) {
      setValidationError('Informe o motivo obrigatório antes de confirmar.');
      return;
    }
    setValidationError(null);
    onSubmit(buildAccessActionPayload(dialog, reason, note));
  };

  return (
    <ModalFrame isOpen onClose={onClose} initialFocusRef={inputRef} shellClassName="max-w-lg">
      <ModalHeader
        title={ACTION_TITLES[dialog.kind]}
        description={ACTION_DESCRIPTIONS[dialog.kind]}
        onClose={onClose}
      />
      <ModalBody>
        <div className="space-y-4">
          {requiresReason ? (
            <div>
              <label
                htmlFor="pet-vigia-action-reason"
                className="mb-1 block text-sm font-semibold text-[var(--ds-color-text-primary)]"
              >
                Motivo <span className="text-[var(--ds-color-danger)]">*</span>
              </label>
              <textarea
                ref={inputRef}
                id="pet-vigia-action-reason"
                rows={3}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Descreva o motivo objetivo do registro."
                className="block w-full rounded-lg border border-[var(--ds-color-border-default)] px-3 py-2 text-sm"
              />
            </div>
          ) : null}

          <div>
            <label
              htmlFor="pet-vigia-action-note"
              className="mb-1 block text-sm font-medium text-[var(--ds-color-text-secondary)]"
            >
              Observação (opcional)
            </label>
            <textarea
              ref={requiresReason ? undefined : inputRef}
              id="pet-vigia-action-note"
              rows={2}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              className="block w-full rounded-lg border border-[var(--ds-color-border-default)] px-3 py-2 text-sm"
            />
          </div>

          {displayedError ? (
            <p role="alert" className="text-sm text-[var(--ds-color-danger)]">
              {displayedError}
            </p>
          ) : null}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="ghost" onClick={onClose} disabled={loading}>
          Cancelar
        </Button>
        <Button
          type="button"
          variant={dialog.kind === 'abandono' ? 'destructive' : 'primary'}
          onClick={handleConfirm}
          loading={loading}
        >
          Confirmar registro
        </Button>
      </ModalFooter>
    </ModalFrame>
  );
}

function PetVigiaSummaryGrid({
  snapshot,
  lastUpdatedAt,
  isStale,
}: {
  snapshot: PtAccessLogResponse;
  lastUpdatedAt: number | null;
  isStale: boolean;
}) {
  const { pt, resumo } = snapshot;
  const operacaoInfo = OPERACAO_BADGE[resumo.operacao_status];
  const supervisorsLabel =
    (pt.supervisores_entrada ?? []).map((u) => u.nome).join(', ') || '-';
  const vigiasLabel = (pt.vigias ?? []).map((u) => u.nome).join(', ') || '-';
  const updatedLabel = formatAccessTimeSecondsBr(lastUpdatedAt);

  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Card className="md:col-span-2">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Resumo da PET</CardTitle>
            <div className="flex items-center gap-2">
              <Badge variant={operacaoInfo.variant}>{operacaoInfo.label}</Badge>
              <Badge variant="neutral">{pt.status}</Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs text-[var(--ds-color-text-muted)]">Espaço confinado</p>
            <p className="font-medium text-[var(--ds-color-text-primary)]">
              {pt.identificacao_espaco_confinado || '-'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[var(--ds-color-text-muted)]">Vigência</p>
            <p className="font-medium text-[var(--ds-color-text-primary)]">
              {formatAccessDateTimeBr(pt.data_hora_inicio)} até{' '}
              {formatAccessDateTimeBr(pt.data_hora_fim)}
            </p>
          </div>
          <div>
            <p className="text-xs text-[var(--ds-color-text-muted)]">Supervisores de entrada</p>
            <p className="font-medium text-[var(--ds-color-text-primary)]">{supervisorsLabel}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--ds-color-text-muted)]">Vigias designados</p>
            <p className="font-medium text-[var(--ds-color-text-primary)]">{vigiasLabel}</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">No espaço confinado</CardTitle>
        </CardHeader>
        <CardContent>
          <p
            data-testid="pet-vigia-headcount"
            className="text-4xl font-bold text-[var(--ds-color-action-primary)]"
          >
            {resumo.headcount}
          </p>
          <p className="mt-1 text-xs text-[var(--ds-color-text-secondary)]">
            {formatCountLabel(
              resumo.headcount,
              'trabalhador autorizado dentro',
              'trabalhadores autorizados dentro',
            )}
          </p>
          {lastUpdatedAt !== null ? (
            <p
              data-testid="pet-vigia-updated-at"
              className="mt-1 text-[11px] text-[var(--ds-color-text-muted)]"
            >
              Atualizado às {updatedLabel}
            </p>
          ) : null}
          {isStale ? (
            <p
              role="alert"
              data-testid="pet-vigia-stale-warning"
              className="mt-2 rounded-md border border-[var(--ds-color-warning)] bg-[color:var(--ds-color-warning)]/12 px-2.5 py-2 text-xs font-medium text-[var(--ds-color-text-primary)]"
            >
              Sem conexão: a contagem pode estar desatualizada (última atualização às {updatedLabel}). Mantenha o controle em papel até a conexão voltar.
            </p>
          ) : null}
          {resumo.dentro.length > 0 ? (
            <ul className="mt-3 space-y-1.5 border-t border-[var(--ds-color-border-subtle)] pt-3 text-xs">
              {resumo.dentro.map((item) => (
                <li key={item.executante_id} className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--ds-color-text-primary)]">
                    {item.nome}
                  </span>
                  <span className="text-[var(--ds-color-text-muted)]">
                    desde {formatAccessDateTimeBr(item.entrada_em)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-xs text-[var(--ds-color-text-muted)]">
              Espaço confinado desocupado.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function PetVigiaWorkerCard({
  worker,
  insideEntry,
  canReconcileExit,
  entriesBlocked,
  submitting,
  onTrigger,
}: {
  worker: PtAccessPerson;
  insideEntry?: PtAccessInsideWorker;
  canReconcileExit: boolean;
  entriesBlocked: boolean;
  submitting: boolean;
  onTrigger: (tipo: 'entrada' | 'saida', workerId: string) => void;
}) {
  const isInside = Boolean(insideEntry);
  return (
    <div className="flex flex-col justify-between gap-3 rounded-lg border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-base font-semibold text-[var(--ds-color-text-primary)]">
            {worker.nome}
          </p>
          <p className="text-xs text-[var(--ds-color-text-secondary)]">
            {worker.funcao || 'Trabalhador autorizado'}
          </p>
        </div>
        <Badge variant={isInside ? 'success' : 'neutral'}>
          {isInside ? 'Dentro' : 'Fora'}
        </Badge>
      </div>

      {insideEntry ? (
        <p className="text-xs text-[var(--ds-color-text-muted)]">
          No interior desde {formatAccessDateTimeBr(insideEntry.entrada_em)}
        </p>
      ) : null}

      {isInside ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-12 w-full text-sm font-semibold"
          disabled={!canReconcileExit || submitting}
          aria-label={`Registrar saída de ${worker.nome}`}
          onClick={() => onTrigger('saida', worker.id)}
        >
          <DoorClosed className="h-4 w-4" /> Registrar saída
        </Button>
      ) : (
        <Button
          type="button"
          variant="primary"
          className="min-h-12 w-full text-sm font-semibold"
          disabled={entriesBlocked || submitting}
          aria-label={`Registrar entrada de ${worker.nome}`}
          onClick={() => onTrigger('entrada', worker.id)}
        >
          <DoorOpen className="h-4 w-4" /> Registrar entrada
        </Button>
      )}
    </div>
  );
}

function PetVigiaCollectiveActions({
  operacaoStatus,
  headcount,
  canRecordNow,
  canReconcileExit,
  submitting,
  onOpenDialog,
}: {
  operacaoStatus: 'aberta' | 'parada' | 'abandono';
  headcount: number;
  canRecordNow: boolean;
  canReconcileExit: boolean;
  submitting: boolean;
  onOpenDialog: (dialog: ActionDialogState) => void;
}) {
  if (operacaoStatus === 'abandono') {
    return null;
  }
  const canOrderAbandono =
    canRecordNow || (canReconcileExit && headcount > 0);
  return (
    <div className="flex flex-wrap gap-2">
      {operacaoStatus === 'aberta' ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={!canRecordNow || submitting}
          onClick={() => onOpenDialog({ kind: 'parada' })}
        >
          <PauseCircle className="h-4 w-4" /> Registrar parada
        </Button>
      ) : (
        <Button
          type="button"
          variant="primary"
          className="min-h-11"
          disabled={!canRecordNow || submitting}
          onClick={() => onOpenDialog({ kind: 'retomada' })}
        >
          <PlayCircle className="h-4 w-4" /> Registrar retomada
        </Button>
      )}
      <Button
        type="button"
        variant="destructive"
        className="min-h-11"
        disabled={!canOrderAbandono || submitting}
        onClick={() => onOpenDialog({ kind: 'abandono' })}
      >
        <AlertTriangle className="h-4 w-4" /> Ordenar abandono
      </Button>
    </div>
  );
}

function PetVigiaWorkersSection({
  snapshot,
  insideByWorkerId,
  canRecordNow,
  canReconcileExit,
  submitting,
  workerNote,
  onWorkerNoteChange,
  onOpenDialog,
  onRecordWorkerEvent,
}: {
  snapshot: PtAccessLogResponse;
  insideByWorkerId: Map<string, PtAccessInsideWorker>;
  canRecordNow: boolean;
  canReconcileExit: boolean;
  submitting: boolean;
  workerNote: string;
  onWorkerNoteChange: (next: string) => void;
  onOpenDialog: (dialog: ActionDialogState) => void;
  onRecordWorkerEvent: (tipo: 'entrada' | 'saida', workerId: string) => void;
}) {
  const { pt, resumo } = snapshot;
  const entriesBlocked = resumo.operacao_status !== 'aberta' || !canRecordNow;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-base">Trabalhadores autorizados</CardTitle>
          <PetVigiaCollectiveActions
            operacaoStatus={resumo.operacao_status}
            headcount={resumo.headcount}
            canRecordNow={canRecordNow}
            canReconcileExit={canReconcileExit}
            submitting={submitting}
            onOpenDialog={onOpenDialog}
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {canReconcileExit ? (
          <div>
            <label
              htmlFor="pet-vigia-worker-note"
              className="mb-1 block text-xs font-semibold text-[var(--ds-color-text-secondary)]"
            >
              Observação opcional para próxima entrada/saída
            </label>
            <input
              id="pet-vigia-worker-note"
              type="text"
              value={workerNote}
              onChange={(event) => onWorkerNoteChange(event.target.value)}
              placeholder="Ex: Detector individual verificado, ferramenta conferida"
              className="block w-full rounded-lg border border-[var(--ds-color-border-default)] px-3 py-2 text-sm"
            />
          </div>
        ) : null}

        <div className="grid gap-3 md:grid-cols-2">
          {(pt.executantes ?? []).map((worker) => (
            <PetVigiaWorkerCard
              key={worker.id}
              worker={worker}
              insideEntry={insideByWorkerId.get(worker.id)}
              canReconcileExit={canReconcileExit}
              entriesBlocked={entriesBlocked}
              submitting={submitting}
              onTrigger={onRecordWorkerEvent}
            />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function PetVigiaEventRow({
  event,
  canRecordNow,
  submitting,
  onCorrect,
}: {
  event: PtAccessEvent;
  canRecordNow: boolean;
  submitting: boolean;
  onCorrect: (target: PtAccessEvent) => void;
}) {
  const isCorrected = Boolean(event.corrigido_por_id);
  const canCorrect =
    canRecordNow &&
    event.tipo !== 'correcao' &&
    event.tipo !== 'abandono' &&
    !isCorrected;
  const workerPrefix = event.executante?.nome ? `${event.executante.nome} · ` : '';

  return (
    <div
      className={cn(
        'flex flex-col justify-between gap-2 rounded-lg border border-[var(--ds-color-border-subtle)] p-3 sm:flex-row sm:items-center',
        isCorrected && 'bg-[color:var(--ds-color-surface-muted)]/30 opacity-80',
      )}
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={EVENT_BADGE_VARIANT[event.tipo]}>
            {getPetAccessTypeLabel(event.tipo)}
          </Badge>
          {isCorrected ? <Badge variant="warning">Corrigido</Badge> : null}
          <span className="text-xs font-medium text-[var(--ds-color-text-secondary)]">
            {formatAccessDateTimeBr(event.registrado_em)}
          </span>
        </div>
        <p className="text-sm font-medium text-[var(--ds-color-text-primary)]">
          {workerPrefix}Registrado por {event.registrado_por?.nome || 'Sistema'}
        </p>
        {event.motivo ? (
          <p className="text-xs text-[var(--ds-color-text-secondary)]">
            Motivo: {event.motivo}
          </p>
        ) : null}
        {event.observacao ? (
          <p className="text-xs text-[var(--ds-color-text-muted)]">
            Obs.: {event.observacao}
          </p>
        ) : null}
        {event.corrigido_motivo ? (
          <p className="text-xs text-[var(--ds-color-warning)]">
            Corrigido: {event.corrigido_motivo}
          </p>
        ) : null}
      </div>
      {canCorrect ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={submitting}
          onClick={() => onCorrect(event)}
        >
          <RotateCcw className="h-3.5 w-3.5" /> Corrigir
        </Button>
      ) : null}
    </div>
  );
}

function PetVigiaBanners({
  snapshot,
  isListedRecorder,
  canRecordNow,
  mutationError,
}: {
  snapshot: PtAccessLogResponse;
  isListedRecorder: boolean;
  canRecordNow: boolean;
  mutationError: string | null;
}) {
  const showAbandonoAlert = snapshot.resumo.operacao_status === 'abandono';
  const hasWorkersInside = snapshot.resumo.headcount > 0;
  const abandonoTitle = hasWorkersInside
    ? 'Evacuação ordenada em andamento'
    : 'Ordem de abandono registrada';
  const abandonoDescription = hasWorkersInside
    ? `Ainda restam ${formatCountLabel(snapshot.resumo.headcount, 'trabalhador', 'trabalhadores')} no interior. ${PET_NO_RESUME_AFTER_ABANDONO_MESSAGE}`
    : `Todos os trabalhadores já saíram do espaço confinado. ${PET_NO_RESUME_AFTER_ABANDONO_MESSAGE}`;
  const readOnlyReason = !isListedRecorder
    ? `Modo leitura: ${PET_VIGIA_ONLY_RECORD_MESSAGE}`
    : snapshot.pt.status === 'Expirada' && !snapshot.pt.pdf_file_key
      ? 'PET expirada: novas entradas, paradas e retomadas estão bloqueadas. Apenas saídas, correções e ordem de abandono (com trabalhador dentro) permanecem liberadas.'
      : `Modo leitura: a PET está com status ${snapshot.pt.status}. Novos registros exigem status Aprovada dentro da vigência.`;

  return (
    <>
      {mutationError ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--ds-color-danger)] bg-[color:var(--ds-color-danger)]/10 px-4 py-3 text-sm font-medium text-[var(--ds-color-danger)]"
        >
          {mutationError}
        </div>
      ) : null}

      {showAbandonoAlert ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-[var(--ds-color-danger)] bg-[color:var(--ds-color-danger)]/12 p-4 text-sm text-[var(--ds-color-text-primary)]"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[var(--ds-color-danger)]" />
          <div>
            <p className="font-semibold text-[var(--ds-color-danger)]">
              {abandonoTitle}
            </p>
            <p>{abandonoDescription}</p>
          </div>
        </div>
      ) : null}

      {!canRecordNow ? (
        <div className="rounded-lg border border-[var(--ds-color-border-default)] bg-[color:var(--ds-color-surface-muted)]/20 px-4 py-3 text-sm text-[var(--ds-color-text-secondary)]">
          {readOnlyReason}
        </div>
      ) : null}
    </>
  );
}

function PetVigiaHistoryCard({
  snapshot,
  canRecordNow,
  submitting,
  onCorrect,
}: {
  snapshot: PtAccessLogResponse;
  canRecordNow: boolean;
  submitting: boolean;
  onCorrect: (target: PtAccessEvent) => void;
}) {
  const showAllOutNotice =
    snapshot.resumo.headcount === 0 && snapshot.acessos.length > 0;

  return (
    <>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            Histórico cronológico ({snapshot.acessos.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {snapshot.acessos.length === 0 ? (
            <p className="text-sm text-[var(--ds-color-text-muted)]">
              Nenhum evento registrado até o momento.
            </p>
          ) : (
            <div className="space-y-3">
              {snapshot.acessos.map((event) => (
                <PetVigiaEventRow
                  key={event.id}
                  event={event}
                  canRecordNow={canRecordNow}
                  submitting={submitting}
                  onCorrect={onCorrect}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {showAllOutNotice ? (
        <div className="flex items-center gap-2 text-xs text-[var(--ds-color-success)]">
          <CheckCircle2 className="h-4 w-4" /> Todos os trabalhadores registrados já saíram do espaço confinado.
        </div>
      ) : null}
    </>
  );
}

const VIGIA_REFRESH_INTERVAL_MS = 15_000;
const VIGIA_STALE_TICK_MS = 5_000;

function usePetVigiaPolling(
  enabled: boolean,
  onRefresh: () => Promise<void>,
) {
  useEffect(() => {
    if (!enabled) return;
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void onRefresh();
      }
    };
    const timer = window.setInterval(
      handleVisibilityOrFocus,
      VIGIA_REFRESH_INTERVAL_MS,
    );
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [enabled, onRefresh]);
}

function useNowTick(enabled: boolean) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), VIGIA_STALE_TICK_MS);
    return () => window.clearInterval(timer);
  }, [enabled]);
  return nowMs;
}

function usePetVigiaSubmit(params: {
  ptId: string;
  requestSeqRef: React.MutableRefObject<number>;
  applySnapshotIfLatest: (seq: number, next: PtAccessLogResponse) => boolean;
  refreshAccessLogSilent: () => Promise<void>;
}) {
  const { ptId, requestSeqRef, applySnapshotIfLatest, refreshAccessLogSilent } =
    params;
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submitAccessPayload = useCallback(
    async (payload: PtAccessCreatePayload, onSuccess?: () => void) => {
      if (submitting) return;
      const seq = ++requestSeqRef.current;
      setSubmitting(true);
      setMutationError(null);
      try {
        const updated = await ptsService.recordAccess(ptId, payload);
        applySnapshotIfLatest(seq, updated);
        onSuccess?.();
        toast.success(`${getPetAccessTypeLabel(payload.tipo)} registrada.`);
      } catch (error) {
        const message = extractOnlineAccessErrorMessage(error);
        setMutationError(message);
        toast.error(message);
        if (isAccessConflictError(error)) {
          void refreshAccessLogSilent();
        }
      } finally {
        setSubmitting(false);
      }
    },
    [applySnapshotIfLatest, ptId, refreshAccessLogSilent, requestSeqRef, submitting],
  );

  return { mutationError, setMutationError, submitting, submitAccessPayload };
}

function usePetVigiaLog(ptId: string, canViewPt: boolean) {
  const [snapshot, setSnapshot] = useState<PtAccessLogResponse | null>(null);
  const [approvalRules, setApprovalRules] = useState<PtApprovalRules | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);

  const snapshotRef = useRef<PtAccessLogResponse | null>(null);
  const requestSeqRef = useRef(0);
  const lastAppliedSeqRef = useRef(0);

  const applySnapshotIfLatest = useCallback((seq: number, next: PtAccessLogResponse) => {
    if (seq <= lastAppliedSeqRef.current) return false;
    lastAppliedSeqRef.current = seq;
    snapshotRef.current = next;
    setSnapshot(next);
    setLastUpdatedAt(Date.now());
    setRefreshFailed(false);
    setLoadError(null);
    return true;
  }, []);

  const loadAccessLog = useCallback(async () => {
    if (!canViewPt || !ptId) {
      setLoading(false);
      return;
    }
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const [logData, rulesData] = await Promise.all([
        ptsService.getAccessLog(ptId),
        ptsService.getApprovalRules().catch(() => null),
      ]);
      applySnapshotIfLatest(seq, logData);
      if (rulesData) {
        setApprovalRules(rulesData);
      }
    } catch (error) {
      if (snapshotRef.current !== null) {
        setRefreshFailed(true);
      } else {
        setLoadError(extractOnlineAccessLoadErrorMessage(error));
      }
    } finally {
      setLoading(false);
    }
  }, [applySnapshotIfLatest, canViewPt, ptId]);

  const refreshAccessLogSilent = useCallback(async () => {
    if (!canViewPt || !ptId) return;
    const seq = ++requestSeqRef.current;
    try {
      const latest = await ptsService.getAccessLog(ptId);
      applySnapshotIfLatest(seq, latest);
    } catch {
      setRefreshFailed(true);
    }
  }, [applySnapshotIfLatest, canViewPt, ptId]);

  useEffect(() => {
    void loadAccessLog();
  }, [loadAccessLog]);

  const { mutationError, setMutationError, submitting, submitAccessPayload } =
    usePetVigiaSubmit({
      ptId,
      requestSeqRef,
      applySnapshotIfLatest,
      refreshAccessLogSilent,
    });

  usePetVigiaPolling(canViewPt && Boolean(ptId) && !submitting, refreshAccessLogSilent);
  const nowMs = useNowTick(Boolean(snapshot));
  const isStale = refreshFailed || isSnapshotStale(lastUpdatedAt, nowMs);

  return {
    snapshot,
    approvalRules,
    loading,
    loadError,
    mutationError,
    setMutationError,
    submitting,
    lastUpdatedAt,
    isStale,
    loadAccessLog,
    refreshAccessLogSilent,
    submitAccessPayload,
  };
}

function PetVigiaConsoleHeader({ pt }: { pt: PtAccessLogResponse['pt'] }) {
  return (
    <PageHeader
      eyebrow="PET · Controle do Vigia (NR-33 item 33.3.4)"
      title={`${pt.numero} — Entradas e Saídas`}
      description={pt.titulo}
      icon={<Users className="h-5 w-5" />}
      actions={
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/dashboard/pts/edit/${pt.id}`}
            className={cn(buttonVariants({ variant: 'outline' }), 'inline-flex items-center')}
          >
            Ver PET
          </Link>
          <Link
            href="/dashboard/pts"
            className={cn(buttonVariants({ variant: 'outline' }), 'inline-flex items-center')}
          >
            <ArrowLeft className="h-4 w-4" /> Voltar
          </Link>
        </div>
      }
    />
  );
}

export function PetVigiaConsole({ ptId }: { ptId: string }) {
  const { user, hasPermission } = useAuth();
  const canViewPt = hasPermission(Permission.CAN_VIEW_PT);
  const {
    snapshot,
    approvalRules,
    loading,
    loadError,
    mutationError,
    setMutationError,
    submitting,
    lastUpdatedAt,
    isStale,
    loadAccessLog,
    refreshAccessLogSilent,
    submitAccessPayload,
  } = usePetVigiaLog(ptId, canViewPt);
  const [workerNote, setWorkerNote] = useState('');
  const [actionDialog, setActionDialog] = useState<ActionDialogState>(null);

  const openActionDialog = (next: ActionDialogState) => {
    setMutationError(null);
    setActionDialog(next);
  };

  const insideByWorkerId = useMemo(
    () =>
      new Map(
        (snapshot?.resumo.dentro ?? []).map((item) => [item.executante_id, item]),
      ),
    [snapshot?.resumo.dentro],
  );

  const isListedRecorder = useMemo(
    () => isListedPetRecorder(snapshot, user?.id),
    [snapshot, user?.id],
  );

  const canRecordNow = canRecordPetAccessNow(snapshot, isListedRecorder);
  const canReconcileExit = canReconcilePetExitNow(snapshot, isListedRecorder);

  const handleWorkerEvent = (tipo: 'entrada' | 'saida', executante_id: string) => {
    const trimmed = workerNote.trim();
    const payload: PtAccessCreatePayload = trimmed
      ? { tipo, executante_id, observacao: trimmed }
      : { tipo, executante_id };
    void submitAccessPayload(payload, () => setWorkerNote(''));
  };

  if (!canViewPt) {
    return (
      <div className="mx-auto max-w-4xl py-8">
        <ErrorState
          title="Acesso restrito"
          description="Você não possui permissão para visualizar o controle de entradas e saídas desta PET."
          action={
            <Link href="/dashboard/pts" className={buttonVariants({ variant: 'outline' })}>
              Voltar para PTs
            </Link>
          }
        />
      </div>
    );
  }

  if (loading && !snapshot) {
    return (
      <div className="mx-auto max-w-4xl py-8">
        <InlineLoadingState label="Carregando controle do vigia..." />
      </div>
    );
  }

  if (loadError || !snapshot) {
    return (
      <div className="mx-auto max-w-4xl py-8">
        <ErrorState
          title="Não foi possível carregar o controle da PET"
          description={loadError || 'Registro não encontrado.'}
          action={
            <Button type="button" onClick={() => void loadAccessLog()}>
              Tentar novamente
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="ds-form-page mx-auto max-w-5xl space-y-6 pb-16">
      <PetVigiaConsoleHeader pt={snapshot.pt} />

      <PetVigiaBanners
        snapshot={snapshot}
        isListedRecorder={isListedRecorder}
        canRecordNow={canRecordNow}
        mutationError={mutationError}
      />

      <PetVigiaSummaryGrid
        snapshot={snapshot}
        lastUpdatedAt={lastUpdatedAt}
        isStale={isStale}
      />

      <PetVigiaWorkersSection
        snapshot={snapshot}
        insideByWorkerId={insideByWorkerId}
        canRecordNow={canRecordNow}
        canReconcileExit={canReconcileExit}
        submitting={submitting}
        workerNote={workerNote}
        onWorkerNoteChange={setWorkerNote}
        onOpenDialog={openActionDialog}
        onRecordWorkerEvent={handleWorkerEvent}
      />

      <PetVigiaReadingsPanel
        snapshot={snapshot}
        canRecordNow={canRecordNow}
        approvalRules={approvalRules}
        userName={user?.nome || ''}
        onReadingAppended={() => void refreshAccessLogSilent()}
      />

      <PetVigiaHistoryCard
        snapshot={snapshot}
        canRecordNow={canReconcileExit}
        submitting={submitting}
        onCorrect={(target) => openActionDialog({ kind: 'correcao', target })}
      />

      <PetVigiaActionModal
        dialog={actionDialog}
        loading={submitting}
        submitError={mutationError}
        onClose={() => {
          if (!submitting) {
            setMutationError(null);
            setActionDialog(null);
          }
        }}
        onSubmit={(payload) =>
          void submitAccessPayload(payload, () => {
            setMutationError(null);
            setActionDialog(null);
          })
        }
      />
    </div>
  );
}

export default PetVigiaConsole;
