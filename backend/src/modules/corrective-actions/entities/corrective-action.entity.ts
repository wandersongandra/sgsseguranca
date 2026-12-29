import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { BaseAuditEntity } from '../../../shared/entities/base-audit.entity';
import { Company } from '../../companies/entities/company.entity';
import { DocumentSite } from '../../sites/entities/site.entity';
import { DocumentUser } from '../../users/entities/user.entity';

export type CorrectiveActionSource = 'manual' | 'nonconformity' | 'audit';
export type CorrectiveActionStatus =
  'open' | 'in_progress' | 'done' | 'overdue' | 'cancelled';
export type CorrectiveActionPriority = 'low' | 'medium' | 'high' | 'critical';

@Entity('corrective_actions')
export class CorrectiveAction extends BaseAuditEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  title: string;

  @Column({ type: 'text' })
  description: string;

  @Column({
    type: 'varchar',
    default: 'manual',
  })
  source_type: CorrectiveActionSource;

  @Column({ type: 'uuid', nullable: true })
  source_id?: string | null;

  @ManyToOne(() => Company)
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Column()
  company_id: string;

  @ManyToOne(() => DocumentSite, { nullable: true })
  @JoinColumn({ name: 'site_id' })
  site?: DocumentSite;

  @Column({ nullable: true })
  site_id?: string;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'responsible_user_id' })
  responsible_user?: DocumentUser;

  @Column({ nullable: true })
  responsible_user_id?: string;

  @Column({ nullable: true })
  responsible_name?: string;

  @Column({ type: 'date' })
  due_date: Date;

  @Column({
    type: 'varchar',
    default: 'open',
  })
  status: CorrectiveActionStatus;

  @Column({
    type: 'varchar',
    default: 'medium',
  })
  priority: CorrectiveActionPriority;

  @Column({ type: 'int', nullable: true })
  sla_days?: number;

  @Column({ type: 'text', nullable: true })
  evidence_notes?: string;

  @Column({ type: 'jsonb', nullable: true })
  evidence_files?: string[];

  @Column({ type: 'timestamp', nullable: true })
  last_reminder_at?: Date;

  @Column({ type: 'int', default: 0 })
  escalation_level: number;

  @Column({ type: 'timestamp', nullable: true })
  closed_at?: Date;
}
