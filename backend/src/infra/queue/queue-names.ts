/**
 * Lista única das filas BullMQ do SGS.
 *
 * Fonte única para o registro (`BullModule.registerQueue`), o monitoramento,
 * o shutdown (`BullQueueShutdownService`) e a documentação (`CLAUDE.md`).
 * O `queue-names.spec.ts` falha se algum nome de fila usado no código ou na
 * documentação ficar fora desta lista, ou se um nome daqui não for usado.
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
