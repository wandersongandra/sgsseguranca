export const CLOSED_PT_STATUSES = [
  'Aprovada',
  'Encerrada',
  'Expirada',
  'Cancelada',
] as const;

export type ClosedPtStatus = (typeof CLOSED_PT_STATUSES)[number];
export type PtReadinessTone = 'success' | 'neutral' | 'warning' | 'danger';

export interface PtReadinessDisplay {
  isClosed: boolean;
  ready: boolean;
  tone: PtReadinessTone;
  statusLabel: string;
  releaseLabel: string;
  stepPillLabel: string;
  headline: string;
  description: string;
  suppressBlockers: boolean;
}

export function isClosedPtStatus(
  status?: string | null,
): status is ClosedPtStatus {
  return (
    typeof status === 'string' &&
    (CLOSED_PT_STATUSES as readonly string[]).includes(status)
  );
}

export function formatCountLabel(
  count: number,
  singular: string,
  plural: string,
): string {
  const normalized = Number.isFinite(count)
    ? Math.max(0, Math.trunc(count))
    : 0;
  return `${normalized} ${normalized === 1 ? singular : plural}`;
}

export function getPtReadinessDisplay(
  status: string | null | undefined,
  ready: boolean,
): PtReadinessDisplay {
  switch (status) {
    case 'Aprovada':
      return {
        isClosed: true,
        ready: true,
        tone: 'success',
        statusLabel: 'Aprovada',
        releaseLabel: 'Aprovada',
        stepPillLabel: 'Aprovada',
        headline: 'PT aprovada',
        description: 'A PT foi aprovada e não possui pendências de liberação.',
        suppressBlockers: true,
      };
    case 'Encerrada':
      return {
        isClosed: true,
        ready: false,
        tone: 'neutral',
        statusLabel: 'Encerrada',
        releaseLabel: 'Encerrada',
        stepPillLabel: 'Encerrada',
        headline: 'PT encerrada',
        description:
          'A PT foi encerrada; o histórico operacional está preservado.',
        suppressBlockers: true,
      };
    case 'Expirada':
      return {
        isClosed: true,
        ready: false,
        tone: 'warning',
        statusLabel: 'Expirada',
        releaseLabel: 'Expirada',
        stepPillLabel: 'Expirada',
        headline: 'PT expirada',
        description:
          'A validade da PT terminou; esta permissão não está liberada para execução.',
        suppressBlockers: true,
      };
    case 'Cancelada':
      return {
        isClosed: true,
        ready: false,
        tone: 'danger',
        statusLabel: 'Cancelada',
        releaseLabel: 'Cancelada',
        stepPillLabel: 'Cancelada',
        headline: 'PT cancelada',
        description:
          'Esta PT foi cancelada e não pode ser liberada ou utilizada.',
        suppressBlockers: true,
      };
    default:
      return {
        isClosed: false,
        ready,
        tone: ready ? 'success' : 'warning',
        statusLabel: ready ? 'Pronta' : 'Bloqueada',
        releaseLabel: ready ? 'Liberável' : 'Com bloqueios',
        stepPillLabel: ready
          ? 'Pronta para liberar'
          : 'Há bloqueios de fechamento',
        headline: ready
          ? 'PT pronta para revisão final'
          : 'Pendências antes da liberação',
        description: ready
          ? 'Os dados principais, os checklists críticos e as assinaturas mínimas já estão consistentes.'
          : 'Use este painel para identificar rapidamente o que ainda impede uma liberação segura da atividade.',
        suppressBlockers: false,
      };
  }
}
