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
  VersionColumn,
} from 'typeorm';
import { Company } from '../../companies/entities/company.entity';
import { DocumentSite } from '../../sites/entities/site.entity';
import { DocumentUser } from '../../users/entities/user.entity';
import {
  encryptedJsonTransformer,
  encryptedTextTransformer,
} from '../../../shared/security/encrypted-column.transformer';

const isSqlite =
  process.env.DATABASE_TYPE === 'sqlite' ||
  process.env.DATABASE_TYPE === 'better-sqlite3';

export type CatStatus = 'aberta' | 'investigacao' | 'fechada';
export type CatTipo = 'tipico' | 'trajeto' | 'doenca_ocupacional' | 'outros';
export type CatGravidade = 'leve' | 'moderada' | 'grave' | 'fatal';
export type CatAttachmentCategory =
  'abertura' | 'investigacao' | 'fechamento' | 'geral';

export interface CatAttachment {
  id: string;
  file_name: string;
  file_key: string;
  file_type: string;
  file_hash?: string;
  category: CatAttachmentCategory;
  uploaded_by_id?: string;
  uploaded_at: Date;
}

@Entity('cats')
@Index(['company_id', 'status'])
@Index(['company_id', 'created_at'])
@Index(['company_id', 'worker_id'])
@Index('IDX_cats_company_site', ['company_id', 'site_id'])
@Index('UQ_cats_company_numero_active', ['company_id', 'numero'], {
  unique: true,
  where: '"deleted_at" IS NULL',
})
export class Cat {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  numero: string;

  @Column()
  company_id: string;

  @ManyToOne(() => Company)
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Column({ nullable: true })
  site_id?: string;

  @ManyToOne(() => DocumentSite, { nullable: true })
  @JoinColumn({ name: 'site_id' })
  site?: DocumentSite;

  @Column({ nullable: true })
  worker_id?: string;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'worker_id' })
  worker?: DocumentUser;

  @Column()
  data_ocorrencia: Date;

  @Column({ type: 'varchar', default: 'tipico' })
  tipo: CatTipo;

  @Column({ type: 'varchar', default: 'moderada' })
  gravidade: CatGravidade;

  @Column({ type: 'text', transformer: encryptedTextTransformer })
  descricao: string;

  @Column({
    type: 'text',
    nullable: true,
    transformer: encryptedTextTransformer,
  })
  local_ocorrencia?: string;

  @Column({
    type: isSqlite ? 'simple-json' : 'jsonb',
    nullable: true,
    transformer: encryptedJsonTransformer,
  })
  pessoas_envolvidas?: string[];

  @Column({
    type: 'text',
    nullable: true,
    transformer: encryptedTextTransformer,
  })
  acao_imediata?: string;

  @Column({
    type: 'text',
    nullable: true,
    transformer: encryptedTextTransformer,
  })
  investigacao_detalhes?: string;

  @Column({
    type: 'text',
    nullable: true,
    transformer: encryptedTextTransformer,
  })
  causa_raiz?: string;

  @Column({
    type: 'text',
    nullable: true,
    transformer: encryptedTextTransformer,
  })
  plano_acao_fechamento?: string;

  @Column({
    type: 'text',
    nullable: true,
    transformer: encryptedTextTransformer,
  })
  licoes_aprendidas?: string;

  @Column({ type: 'varchar', default: 'aberta' })
  status: CatStatus;

  @Column({ nullable: true })
  opened_by_id?: string;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'opened_by_id' })
  opened_by?: DocumentUser;

  @Column({ nullable: true })
  investigated_by_id?: string;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'investigated_by_id' })
  investigated_by?: DocumentUser;

  @Column({ nullable: true })
  closed_by_id?: string;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'closed_by_id' })
  closed_by?: DocumentUser;

  @Column({ nullable: true })
  opened_at?: Date;

  @Column({ nullable: true })
  investigated_at?: Date;

  @Column({ nullable: true })
  closed_at?: Date;

  @Column({
    type: isSqlite ? 'simple-json' : 'jsonb',
    nullable: true,
    transformer: encryptedJsonTransformer,
  })
  attachments?: CatAttachment[];

  @Column({ nullable: true })
  pdf_file_key?: string;

  @Column({ nullable: true })
  pdf_folder_path?: string;

  @Column({
    nullable: true,
    type: 'text',
    transformer: encryptedTextTransformer,
  })
  pdf_original_name?: string;

  @Column({ nullable: true })
  pdf_file_hash?: string;

  @Column({ nullable: true })
  pdf_generated_at?: Date;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @DeleteDateColumn({ nullable: true })
  deleted_at: Date | null;

  /**
   * Versão da linha: incrementada a cada gravação. Usada por
   * `lockAndAssertRowVersion` para recusar (409) uma edição feita sobre uma
   * leitura que já ficou velha. Distinta de qualquer "versão" de negócio.
   */
  @VersionColumn({ name: 'row_version' })
  row_version: number;
}
