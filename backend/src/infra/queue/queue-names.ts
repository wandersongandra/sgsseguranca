/**
 * Única lista de filas do worker. Ela é usada no registro das filas, no
 * encerramento e no inventário operacional; adicionar uma fila exige atualizar
 * este contrato e o respectivo processor/scheduler.
 */
export const APP_QUEUE_NAMES = [
  'mail',
  'mail-dlq',
  'pdf-generation',
  'pdf-generation-dlq',
  'document-import',
  'document-import-dlq',
  'sla-escalation',
  'expiry-notifications',
  'document-retention',
  'ai-recovery',
  'tenant-backup',
  'dashboard-revalidate',
  'business-metrics-refresh',
] as const;

export type AppQueueName = (typeof APP_QUEUE_NAMES)[number];

export const APP_QUEUE_REGISTRATIONS = APP_QUEUE_NAMES.map((name) => ({
  name,
}));
