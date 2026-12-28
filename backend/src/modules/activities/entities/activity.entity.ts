import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Company } from '../../companies/entities/company.entity';

export abstract class ActivityColumns {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  nome: string;

  @Column({ type: 'text', nullable: true })
  descricao: string;

  @Column({ default: true })
  status: boolean;

  @ManyToOne(() => Company)
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Index('IDX_activity_company_id', ['company_id'])
  @Column()
  company_id: string;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

/**
 * Atividade como aparece em um documento (leitura apenas). Declarada antes de
 * `Activity` para manter vínculos em APRs após remoção do catálogo.
 */
@Entity('activities', { synchronize: false })
export class DocumentActivity extends ActivityColumns {
  @Column({ name: 'deleted_at', type: 'timestamp', nullable: true })
  deleted_at?: Date | null;
}

@Entity('activities')
export class Activity extends ActivityColumns {
  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deleted_at?: Date | null;
}
