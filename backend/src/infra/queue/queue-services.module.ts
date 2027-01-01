import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QueueMonitorService } from './queue-monitor.service';
import { TempCleanupService } from '../../shared/services/temp-cleanup.service';
import { DlqRetentionService } from './dlq-retention.service';
import { BullQueueShutdownService } from './bull-queue-shutdown.service';
import { APP_QUEUE_REGISTRATIONS } from './queue-names';

@Module({
  imports: [
    BullModule.registerQueue(...APP_QUEUE_REGISTRATIONS),
  ],
  providers: [
    QueueMonitorService,
    TempCleanupService,
    DlqRetentionService,
    BullQueueShutdownService,
  ],
  exports: [
    QueueMonitorService,
    TempCleanupService,
    DlqRetentionService,
    BullQueueShutdownService,
  ],
})
export class QueueServicesModule {}
