import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { withDefaultJobOptions } from '../../infra/queue/default-job-options';

const DAILY_BACKUP_SCHEDULER_ID = 'tenant-backup-daily-all-tenants';
const DAILY_BACKUP_CRON = '0 3 * * *';
const DAILY_PRUNE_SCHEDULER_ID = 'tenant-backup-daily-prune';
const DAILY_PRUNE_CRON = '30 3 * * *';

@Injectable()
export class TenantBackupSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(TenantBackupSchedulerService.name);

  constructor(
    @InjectQueue('tenant-backup')
    private readonly tenantBackupQueue: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.tenantBackupQueue.upsertJobScheduler(
        DAILY_BACKUP_SCHEDULER_ID,
        { pattern: DAILY_BACKUP_CRON },
        {
          name: 'backup-all-active-tenants',
          data: {
            type: 'backup_all_active_tenants',
            triggerSource: 'scheduled_daily',
          },
          opts: withDefaultJobOptions({
            removeOnComplete: 50,
            removeOnFail: 50,
          }),
        },
      );

      await this.tenantBackupQueue.upsertJobScheduler(
        DAILY_PRUNE_SCHEDULER_ID,
        { pattern: DAILY_PRUNE_CRON },
        {
          name: 'prune-tenant-backups',
          data: { type: 'prune_tenant_backups' },
          opts: withDefaultJobOptions({
            removeOnComplete: 50,
            removeOnFail: 50,
          }),
        },
      );

      this.logger.log({
        event: 'tenant_backup_schedule_ready',
        queue: 'tenant-backup',
        dailyBackupCron: DAILY_BACKUP_CRON,
        pruneCron: DAILY_PRUNE_CRON,
      });
    } catch (error) {
      this.logger.warn(
        `Falha ao registrar agendamentos de backup por tenant (não bloqueante): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
