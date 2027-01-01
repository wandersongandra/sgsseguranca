import { APP_QUEUE_NAMES, APP_QUEUE_REGISTRATIONS } from './queue-names';

describe('lista única de filas BullMQ', () => {
  it('cobre filas principais, DLQs, tarefas agendadas e métricas', () => {
    expect(APP_QUEUE_NAMES).toEqual([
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
    ]);
    expect(new Set(APP_QUEUE_NAMES).size).toBe(APP_QUEUE_NAMES.length);
    expect(APP_QUEUE_REGISTRATIONS).toEqual(
      APP_QUEUE_NAMES.map((name) => ({ name })),
    );
  });
});
