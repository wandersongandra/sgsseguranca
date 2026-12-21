'use client';

import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, PenLine, ShieldAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { StatusPill } from '@/components/ui/status-pill';
import { getPtReadinessDisplay } from '@/lib/pt-readiness-rules';

type PtReadinessPanelProps = {
  readyForRelease: boolean;
  status?: string | null;
  blockers: string[];
  unansweredChecklistItems: number;
  adverseChecklistItems: number;
  pendingSignatures: number;
  hasRapidRiskBlocker: boolean;
  className?: string;
};

export function PtReadinessPanel({
  readyForRelease,
  status,
  blockers,
  unansweredChecklistItems,
  adverseChecklistItems,
  pendingSignatures,
  hasRapidRiskBlocker,
  className,
}: PtReadinessPanelProps) {
  const readinessDisplay = getPtReadinessDisplay(status, readyForRelease);
  const displayBlockers = readinessDisplay.suppressBlockers ? [] : blockers;

  return (
    <div
      className={cn(
        'rounded-[var(--ds-radius-xl)] border px-5 py-4',
        readinessDisplay.ready
          ? 'border-[color:var(--ds-color-success)]/18 bg-[color:var(--ds-color-success-subtle)]/78'
          : 'border-[color:var(--ds-color-warning)]/18 bg-[color:var(--ds-color-warning-subtle)]/72',
        className,
      )}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--ds-color-text-secondary)]">
            Prontidão operacional
          </p>
          <h3 className="mt-2 flex items-center gap-2 text-lg font-semibold text-[var(--ds-color-text-primary)]">
            {readinessDisplay.ready ? (
              <>
                <CheckCircle2 className="h-5 w-5 text-[var(--ds-color-success)]" />
                {readinessDisplay.headline}
              </>
            ) : (
              <>
                <ShieldAlert className="h-5 w-5 text-[var(--ds-color-warning)]" />
                Pendências antes da liberação
              </>
            )}
          </h3>
          <p className="mt-2 text-sm text-[var(--ds-color-text-primary)]">
            {readinessDisplay.description}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 md:min-w-[280px]">
          <ReadinessMetric
            icon={<ClipboardCheck className="h-4 w-4" />}
            label="Sem resposta"
            value={String(unansweredChecklistItems)}
          />
          <ReadinessMetric
            icon={<AlertTriangle className="h-4 w-4" />}
            label="Respostas críticas"
            value={String(adverseChecklistItems)}
          />
          <ReadinessMetric
            icon={<PenLine className="h-4 w-4" />}
            label="Assinaturas pendentes"
            value={String(pendingSignatures)}
          />
          <ReadinessMetric
            icon={<ShieldAlert className="h-4 w-4" />}
            label="Risco rápido"
            value={hasRapidRiskBlocker ? 'Ação' : 'OK'}
          />
        </div>
      </div>

      {displayBlockers.length > 0 ? (
        <ul className="mt-4 grid gap-2 md:grid-cols-2">
          {displayBlockers.map((blocker) => (
            <li
              key={blocker}
              className="rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)]/78 px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
            >
              {blocker}
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-4 rounded-[var(--ds-radius-lg)] border border-[color:var(--ds-color-success)]/18 bg-[var(--ds-color-surface-base)]/78 px-3 py-2 text-sm text-[var(--ds-color-success)]">
          Nenhuma pendência crítica detectada neste momento. Revise a PT e salve a emissão.
        </div>
      )}
    </div>
  );
}

function ReadinessMetric({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)]/76 px-3 py-2 text-[var(--ds-color-text-primary)]">
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ds-color-text-secondary)]">
        {icon}
        <span>{label}</span>
      </div>
      <div className="mt-2">
        <StatusPill tone={value === 'OK' ? 'success' : value === 'Ação' ? 'warning' : 'neutral'}>
          {value}
        </StatusPill>
      </div>
    </div>
  );
}
