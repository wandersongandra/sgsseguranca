import {
  Index,
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
} from 'typeorm';

@Index('UQ_push_subscriptions_endpoint_active', ['endpoint'], {
  unique: true,
  where: '"deleted_at" IS NULL',
})
@Index('IDX_push_subscriptions_tenant_user_endpoint', [
  'tenantId',
  'userId',
  'endpoint',
])
@Entity('push_subscriptions')
export class PushSubscription {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'uuid' })
  tenantId: string;

  @Column()
  endpoint: string;

  @Column('simple-json')
  keys: {
    p256dh: string;
    auth: string;
  };

  @CreateDateColumn()
  createdAt: Date;

  // A migration 1709000000201 criou a coluna como "deleted_at"; sem o nome
  // explícito o TypeORM consultava "deletedAt" e toda leitura falhava.
  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null;
}
