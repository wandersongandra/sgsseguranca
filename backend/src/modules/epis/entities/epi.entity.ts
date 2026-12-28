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

export abstract class EpiColumns {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  nome: string;

  @Column({ nullable: true })
  ca: string; // Certificado de Aprovação

  @Column({ type: 'date', nullable: true })
  validade_ca: Date;

  @Column({ type: 'text', nullable: true })
  descricao: string;

  @Column({ default: true })
  status: boolean;

  // SGS-EPI-BR-007: NULL = estoque não rastreado (legado e EPIs sem controle de saldo).
  // Quando preenchido, entregas são bloqueadas se o saldo for insuficiente e
  // devoluções/substituições incrementam o saldo automaticamente.
  @Column({ type: 'int', nullable: true })
  quantidade_estoque?: number | null;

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
 * EPI como aparece em um documento ou ficha de entrega (leitura apenas).
 * Declarada antes de `Epi` para preservar registros após remoção do catálogo.
 */
@Entity('epis', { synchronize: false })
export class DocumentEpi extends EpiColumns {
  @Column({ name: 'deleted_at', type: 'timestamp', nullable: true })
  deleted_at?: Date | null;
}

@Entity('epis')
export class Epi extends EpiColumns {
  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deleted_at?: Date | null;
}
