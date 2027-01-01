/**
 * Única lista de filas do worker. Ela é usada no registro das filas, no
 * encerramento e no inventário operacional; adicionar uma fila exige atualizar
 * este contrato e o respectivo processor/scheduler.
 */
export const APP_QUEUE_NAMES = [
  'mail',
  'pdf-generation',
  'document-import',
  'sla-escalation',
  'expiry-notifications',
  'document-retention',
  'ai-recovery',
  'tenant-backup',
  'dashboard-revalidate',
  'business-metrics-refresh',
] as const;

export const DLQ_QUEUE_NAMES = [
  'mail-dlq',
  'pdf-generation-dlq',
  'document-import-dlq',
] as const;

export const ALL_QUEUE_NAMES = [
  ...APP_QUEUE_NAMES,
  ...DLQ_QUEUE_NAMES,
] as const;

export type AppQueueName = (typeof APP_QUEUE_NAMES)[number];
export type DlqQueueName = (typeof DLQ_QUEUE_NAMES)[number];
export type QueueName = (typeof ALL_QUEUE_NAMES)[number];

export const APP_QUEUE_REGISTRATIONS = APP_QUEUE_NAMES.map((name) => ({
  name,
}));
