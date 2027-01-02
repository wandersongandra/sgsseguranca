import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
  VersionColumn,
} from 'typeorm';
import { BaseAuditEntity } from '../../../shared/entities/base-audit.entity';
import { Company } from '../../companies/entities/company.entity';
import { DocumentSite } from '../../sites/entities/site.entity';
import { DocumentUser } from '../../users/entities/user.entity';
import {
  type ChecklistItemValue,
  type ChecklistStatus,
} from '../types/checklist-item.type';

@Entity('checklists')
export class Checklist extends BaseAuditEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  titulo: string;

  @Column({ type: 'text', nullable: true })
  descricao: string;

  @Column({ nullable: true })
  equipamento: string;

  @Column({ nullable: true })
  maquina: string;

  @Column({ type: 'text', nullable: true })
  foto_equipamento: string;

  @Column({ type: 'date' })
  data: Date;

  @Column({ type: 'varchar', default: 'Pendente' })
  status: ChecklistStatus;

  @ManyToOne(() => Company)
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Index('IDX_checklist_company_id', ['company_id'])
  @Column()
  company_id: string;

  @ManyToOne(() => DocumentSite, { nullable: true })
  @JoinColumn({ name: 'site_id' })
  site: DocumentSite;

  @Index('IDX_checklist_site_id', ['site_id'])
  @Column({ nullable: true })
  site_id: string;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'inspetor_id' })
  inspetor: DocumentUser;

  @Index('IDX_checklist_inspetor_id', ['inspetor_id'])
  @Column({ nullable: true })
  inspetor_id: string;

  @Column({ type: 'jsonb', nullable: true })
  itens: ChecklistItemValue[]; // Lista de itens verificados

  @Column({ default: false })
  is_modelo: boolean;

  @ManyToOne(() => Checklist, { nullable: true })
  @JoinColumn({ name: 'template_id' })
  template: Checklist;

  @Column({ nullable: true })
  template_id: string;

  @Column({ default: true })
  ativo: boolean;

  @Column({ nullable: true })
  categoria: string; // SST, Qualidade, Equipamento, Interno

  @Column({ nullable: true })
  periodicidade: string; // Diário, Semanal, Mensal, Eventual

  @Column({ nullable: true })
  nivel_risco_padrao: string; // Baixo, Médio, Alto

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'auditado_por_id' })
  auditado_por: DocumentUser;

  @Column({ nullable: true })
  auditado_por_id: string;

  @Column({ type: 'timestamp', nullable: true })
  data_auditoria: Date | null;

  @Column({ nullable: true })
  resultado_auditoria: string; // Conforme, Não Conforme, Observação

  @Column({ type: 'text', nullable: true })
  notas_auditoria: string;

  @Column({ type: 'text', nullable: true })
  pdf_file_key: string;

  @Column({ type: 'text', nullable: true })
  pdf_folder_path: string;

  @Column({ type: 'text', nullable: true })
  pdf_original_name: string;

  /**
   * Versão da linha: incrementada a cada gravação. Usada por
   * `lockAndAssertRowVersion` para recusar (409) uma edição feita sobre uma
   * leitura que já ficou velha. Distinta de qualquer "versão" de negócio.
   */
  @VersionColumn({ name: 'row_version' })
  row_version: number;
}
