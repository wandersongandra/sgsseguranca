import {
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
} from 'typeorm';
import { Company } from '../../companies/entities/company.entity';
import { DocumentUser } from '../../users/entities/user.entity';
import { Pt } from './pt.entity';

export const PT_ACCESS_TYPES = [
  'entrada',
  'saida',
  'parada',
  'retomada',
  'abandono',
  'correcao',
] as const;

export type PtAccessTipo = (typeof PT_ACCESS_TYPES)[number];

@Index('IDX_pt_acessos_pt_registrado', ['pt_id', 'registrado_em', 'id'])
@Index('IDX_pt_acessos_company_pt', ['company_id', 'pt_id'])
@Entity('pt_acessos')
export class PtAccess {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Company, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Column({ type: 'uuid' })
  company_id: string;

  @ManyToOne(() => Pt, (pt) => pt.acessos, {
    onDelete: 'CASCADE',
    orphanedRowAction: 'disable',
  })
  @JoinColumn({ name: 'pt_id' })
  pt: Pt;

  @Column({ type: 'uuid' })
  pt_id: string;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'executante_id' })
  executante?: DocumentUser | null;

  @Column({ type: 'uuid', nullable: true })
  executante_id?: string | null;

  @ManyToOne(() => DocumentUser)
  @JoinColumn({ name: 'registrado_por_id' })
  registrado_por?: DocumentUser;

  @Column({ type: 'uuid' })
  registrado_por_id: string;

  @Column({ type: 'varchar', length: 20 })
  tipo: PtAccessTipo;

  @Column({ type: 'uuid', nullable: true })
  referencia_acesso_id?: string | null;

  @Column({ type: 'text', nullable: true })
  motivo?: string | null;

  @Column({ type: 'text', nullable: true })
  observacao?: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  registrado_em: Date;
}
