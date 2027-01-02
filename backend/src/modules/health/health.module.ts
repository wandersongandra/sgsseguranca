import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TerminusModule } from '@nestjs/terminus';
import { shouldUseRedisQueueInfra } from '../../infra/queue/redis-queue-infra.util';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

@Module({
  imports: [
    TerminusModule.forRoot({
      errorLogStyle: 'pretty',
    }),
    // Sem isto o `@Optional()` do controller deixava as filas de fora, e a
    // verificação respondia "em ordem" sem nunca consultá-las.
    ...(shouldUseRedisQueueInfra()
      ? [BullModule.registerQueue({ name: 'mail' }, { name: 'pdf-generation' })]
      : []),
  ],
  controllers: [HealthController],
  providers: [HealthService],
  exports: [HealthService],
})
export class HealthModule {}
