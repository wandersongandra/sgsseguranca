import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { BaseAuditEntity } from '../../../shared/entities/base-audit.entity';
import { Company } from '../../companies/entities/company.entity';
import { DocumentSite } from '../../sites/entities/site.entity';
import { DocumentUser } from '../../users/entities/user.entity';
import { Checklist } from '../../checklists/entities/checklist.entity';

@Entity('nonconformities')
@Index(
  'UQ_nonconformities_company_codigo_nc_active',
  ['company_id', 'codigo_nc'],
  {
    unique: true,
    where: '"deleted_at" IS NULL',
  },
)
export class NonConformity extends BaseAuditEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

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

  @Column()
  codigo_nc: string;

  @Column()
  tipo: string;

  @Column({ nullable: true })
  tipo_categoria?: string;

  @Column({ nullable: true })
  tipo_subcategoria?: string;

  @Column({ type: 'date' })
  data_identificacao: Date;

  @Column()
  local_setor_area: string;

  @Column()
  atividade_envolvida: string;

  @Column()
  responsavel_area: string;

  @Column()
  auditor_responsavel: string;

  @Column({ type: 'jsonb', nullable: true })
  classificacao?: string[];

  @Column({ type: 'text' })
  descricao: string;

  @Column({ type: 'text' })
  evidencia_observada: string;

  @Column({ type: 'text' })
  condicao_insegura: string;

  @Column({ type: 'text', nullable: true })
  ato_inseguro?: string;

  @Column()
  requisito_nr: string;

  @Column()
  requisito_item: string;

  @Column({ nullable: true })
  requisito_procedimento?: string;

  @Column({ nullable: true })
  requisito_politica?: string;

  @Column({ nullable: true })
  risco_categoria?: string;

  @Column({ nullable: true })
  risco_fonte?: string;

  @Column()
  risco_perigo: string;

  @Column()
  risco_associado: string;

  @Column({ type: 'jsonb', nullable: true })
  risco_consequencias?: string[];

  @Column()
  risco_nivel: string;

  @Column({ type: 'jsonb', nullable: true })
  causa?: string[];

  @Column({ nullable: true })
  causa_outro?: string;

  @Column({ type: 'text', nullable: true })
  acao_imediata_descricao?: string;

  @Column({ type: 'date', nullable: true })
  acao_imediata_data?: Date;

  @Column({ nullable: true })
  acao_imediata_responsavel?: string;

  @Column({ nullable: true })
  acao_imediata_status?: string;

  @Column({ type: 'text', nullable: true })
  acao_definitiva_descricao?: string;

  @Column({ type: 'date', nullable: true })
  acao_definitiva_prazo?: Date;

  @Column({ nullable: true })
  acao_definitiva_responsavel?: string;

  @Column({ type: 'text', nullable: true })
  acao_definitiva_recursos?: string;

  @Column({ type: 'date', nullable: true })
  acao_definitiva_data_prevista?: Date;

  @Column({ type: 'text', nullable: true })
  acao_preventiva_medidas?: string;

  @Column({ type: 'text', nullable: true })
  acao_preventiva_treinamento?: string;

  @Column({ type: 'text', nullable: true })
  acao_preventiva_revisao_procedimento?: string;

  @Column({ type: 'text', nullable: true })
  acao_preventiva_melhoria_processo?: string;

  @Column({ type: 'text', nullable: true })
  acao_preventiva_epc_epi?: string;

  @Column({ nullable: true })
  verificacao_resultado?: string;

  @Column({ type: 'text', nullable: true })
  verificacao_evidencias?: string;

  @Column({ type: 'jsonb', nullable: true })
  fotos_evidencia?: string[];

  @Column({ type: 'jsonb', nullable: true })
  fotos_verificacao?: string[];

  @Column({ type: 'date', nullable: true })
  verificacao_data?: Date;

  @Column({ nullable: true })
  verificacao_responsavel?: string;

  @Column()
  status: string;

  @Column({ type: 'timestamp', nullable: true })
  closed_at?: Date | null;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'resolved_by' })
  resolved_by_user?: DocumentUser | null;

  @Column({ type: 'uuid', nullable: true })
  resolved_by?: string | null;

  @Column({ type: 'text', nullable: true })
  observacoes_gerais?: string;

  @Column({ type: 'jsonb', nullable: true })
  anexos?: string[];

  @Column({ nullable: true })
  assinatura_responsavel_area?: string;

  @Column({ nullable: true })
  assinatura_tecnico_auditor?: string;

  @Column({ nullable: true })
  assinatura_gestao?: string;

  @Column({ type: 'text', nullable: true })
  pdf_file_key: string;

  @Column({ type: 'text', nullable: true })
  pdf_folder_path: string;

  @Column({ type: 'text', nullable: true })
  pdf_original_name: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  final_pdf_hash_sha256: string | null;

  @Column({ type: 'varchar', length: 24, nullable: true })
  verification_code: string | null;

  @Column({ type: 'timestamp', nullable: true })
  pdf_generated_at: Date | null;

  // Link opcional para o checklist de inspeção que originou a NC (para rastreabilidade)
  @ManyToOne(() => Checklist, { nullable: true })
  @JoinColumn({ name: 'checklist_id' })
  checklist?: Checklist;

  @Index('IDX_nonconformities_checklist_id')
  @Column({ type: 'uuid', nullable: true })
  checklist_id?: string | null;
}
