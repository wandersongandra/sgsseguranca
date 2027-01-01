import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QueueMonitorService } from './queue-monitor.service';
import { TempCleanupService } from '../../shared/services/temp-cleanup.service';
import { DlqRetentionService } from './dlq-retention.service';
import { ALL_QUEUE_NAMES } from './queue-names';
import { WorkerJobTracker } from './worker-job-tracker';

@Module({
  imports: [
    BullModule.registerQueue(...ALL_QUEUE_NAMES.map((name) => ({ name }))),
  ],
  providers: [
    QueueMonitorService,
    TempCleanupService,
    DlqRetentionService,
    WorkerJobTracker,
  ],
  exports: [
    QueueMonitorService,
    TempCleanupService,
    DlqRetentionService,
    WorkerJobTracker,
  ],
})
export class QueueServicesModule {}
