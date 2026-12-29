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

@Index('IDX_pt_prorrogacoes_pt_created', ['pt_id', 'created_at'])
@Index('IDX_pt_prorrogacoes_company_pt', ['company_id', 'pt_id'])
@Entity('pt_prorrogacoes')
export class PtProrrogacao {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Company, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Column({ type: 'uuid' })
  company_id: string;

  @ManyToOne(() => Pt, (pt) => pt.prorrogacoes, {
    onDelete: 'CASCADE',
    orphanedRowAction: 'disable',
  })
  @JoinColumn({ name: 'pt_id' })
  pt: Pt;

  @Column({ type: 'uuid' })
  pt_id: string;

  @ManyToOne(() => DocumentUser)
  @JoinColumn({ name: 'prorrogado_por_id' })
  prorrogado_por?: DocumentUser;

  @Column({ type: 'uuid' })
  prorrogado_por_id: string;

  @Column({ type: 'timestamptz' })
  data_hora_fim_anterior: Date;

  @Column({ type: 'timestamptz' })
  nova_data_hora_fim: Date;

  @Column({ type: 'boolean' })
  mesmas_atividades_e_riscos: boolean;

  @Column({ type: 'text' })
  intervalos_parada_retomada: string;

  @Column({ type: 'boolean' })
  mesmos_trabalhadores_vigias_supervisores: boolean;

  @Column({ type: 'text' })
  continuidade_e_substituicoes: string;

  @Column({ type: 'boolean' })
  monitoramento_continuo_atmosfera: boolean;

  @Column({ type: 'boolean' })
  presenca_continua_vigia: boolean;

  @Column({ type: 'boolean' })
  medidas_prevencao_reavaliadas: boolean;

  @Column({ type: 'varchar', length: 120, nullable: true })
  leitura_id?: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
