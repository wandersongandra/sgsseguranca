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

export abstract class MachineColumns {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  nome: string;

  @Column({ nullable: true })
  placa: string;

  @Column({ type: 'float', default: 0 })
  horimetro_atual: number;

  @Column({ type: 'text', nullable: true })
  descricao: string;

  @Column({ type: 'text', nullable: true })
  requisitos_seguranca: string;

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
 * Máquina/equipamento como aparece em um documento (leitura apenas). Declarada
 * antes de `Machine` para manter vínculos em APRs após remoção do catálogo.
 */
@Entity('machines', { synchronize: false })
export class DocumentMachine extends MachineColumns {
  @Column({ name: 'deleted_at', type: 'timestamp', nullable: true })
  deleted_at?: Date | null;
}

@Entity('machines')
export class Machine extends MachineColumns {
  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deleted_at?: Date | null;
}
