import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Company } from '../../companies/entities/company.entity';
import { DocumentEpi } from '../../epis/entities/epi.entity';
import { DocumentSite } from '../../sites/entities/site.entity';
import { DocumentUser } from '../../users/entities/user.entity';

export type EpiAssignmentStatus = 'entregue' | 'devolvido' | 'substituido';

export interface EpiSignatureStamp {
  signer_user_id?: string;
  signed_on_behalf_of_user_id?: string;
  signer_name?: string;
  signature_data: string;
  signature_type: string;
  signature_hash: string;
  timestamp_token: string;
  timestamp_issued_at: string;
  timestamp_authority: string;
  timestamp_token_version?: string;
  signature_key_id?: string;
}

@Entity('epi_assignments')
@Index(['company_id', 'status'])
@Index(['company_id', 'user_id'])
@Index(['company_id', 'created_at'])
export class EpiAssignment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  company_id: string;

  @ManyToOne(() => Company)
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Column()
  epi_id: string;

  @ManyToOne(() => DocumentEpi)
  @JoinColumn({ name: 'epi_id' })
  epi: DocumentEpi;

  @Column()
  user_id: string;

  @ManyToOne(() => DocumentUser)
  @JoinColumn({ name: 'user_id' })
  user: DocumentUser;

  /** Só existe depois da exclusão pela LGPD, que anonimiza o cadastro. */
  @Column({ type: 'text', nullable: true })
  nome_trabalhador?: string | null;

  @Column({ nullable: true })
  site_id?: string;

  @ManyToOne(() => DocumentSite, { nullable: true })
  @JoinColumn({ name: 'site_id' })
  site?: DocumentSite;

  @Column({ nullable: true })
  ca?: string;

  @Column({ type: 'date', nullable: true })
  validade_ca?: Date;

  @Column({ type: 'int', default: 1 })
  quantidade: number;

  @Column({ type: 'varchar', default: 'entregue' })
  status: EpiAssignmentStatus;

  @Column({ type: 'timestamp' })
  entregue_em: Date;

  @Column({ type: 'timestamp', nullable: true })
  devolvido_em?: Date;

  @Column({ type: 'text', nullable: true })
  motivo_devolucao?: string;

  @Column({ type: 'text', nullable: true })
  observacoes?: string;

  @Column({ type: 'jsonb' })
  assinatura_entrega: EpiSignatureStamp;

  @Column({ type: 'jsonb', nullable: true })
  assinatura_devolucao?: EpiSignatureStamp;

  @Column({ type: 'text', nullable: true })
  pdf_file_key?: string | null;

  @Column({ type: 'text', nullable: true })
  pdf_folder_path?: string | null;

  @Column({ type: 'text', nullable: true })
  pdf_original_name?: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  final_pdf_hash_sha256?: string | null;

  @Column({ type: 'timestamp', nullable: true })
  pdf_generated_at?: Date | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  document_code?: string | null;

  @Column({ type: 'uuid', nullable: true })
  emitted_by_user_id?: string | null;

  @Column({ nullable: true })
  created_by_id?: string;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'created_by_id' })
  created_by?: DocumentUser;

  @Column({ nullable: true })
  updated_by_id?: string;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'updated_by_id' })
  updated_by?: DocumentUser;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @DeleteDateColumn({ type: 'timestamptz', nullable: true })
  deleted_at?: Date | null;
}
