import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Company } from '../../companies/entities/company.entity';

export abstract class ToolColumns {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  nome: string;

  @Column({ nullable: true })
  numero_serie: string;

  @Column({ type: 'text', nullable: true })
  descricao: string;

  @Column({ default: true })
  status: boolean;

  @ManyToOne(() => Company)
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Column()
  company_id: string;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

/**
 * Ferramenta como aparece em um documento (leitura apenas). Declarada antes de
 * `Tool` para manter vínculos em APRs após remoção do catálogo.
 */
@Entity('tools', { synchronize: false })
export class DocumentTool extends ToolColumns {
  @Column({ name: 'deleted_at', type: 'timestamp', nullable: true })
  deleted_at?: Date | null;
}

@Entity('tools')
export class Tool extends ToolColumns {
  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deleted_at?: Date | null;
}
