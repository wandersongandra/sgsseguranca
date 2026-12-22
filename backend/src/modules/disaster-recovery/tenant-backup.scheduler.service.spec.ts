import type { Queue } from 'bullmq';
import { TenantBackupSchedulerService } from './tenant-backup.scheduler.service';

describe('TenantBackupSchedulerService', () => {
  it('agenda o backup diário às 03:00 e a limpeza às 03:30', async () => {
    const upsertJobScheduler = jest.fn().mockResolvedValue(undefined);
    const service = new TenantBackupSchedulerService({
      upsertJobScheduler,
    } as unknown as Queue);

    await service.onModuleInit();

    expect(upsertJobScheduler.mock.calls).toEqual([
      [
        'tenant-backup-daily-all-tenants',
        { pattern: '0 3 * * *' },
        expect.objectContaining({
          name: 'backup-all-active-tenants',
          data: {
            type: 'backup_all_active_tenants',
            triggerSource: 'scheduled_daily',
          },
        }),
      ],
      [
        'tenant-backup-daily-prune',
        { pattern: '30 3 * * *' },
        expect.objectContaining({
          name: 'prune-tenant-backups',
          data: { type: 'prune_tenant_backups' },
        }),
      ],
    ]);
  });
});
