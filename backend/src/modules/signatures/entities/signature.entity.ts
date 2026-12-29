import {
  Index,
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Company } from '../../companies/entities/company.entity';
import { DocumentSite } from '../../sites/entities/site.entity';
import { DocumentUser } from '../../users/entities/user.entity';

@Entity('signatures')
@Index('IDX_signatures_document_type_document_id', [
  'document_type',
  'document_id',
])
export class Signature {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Column({ type: 'uuid' })
  company_id: string;

  @ManyToOne(() => DocumentSite, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'site_id' })
  site?: DocumentSite | null;

  @Column({ type: 'uuid', nullable: true })
  site_id: string | null;

  @ManyToOne(() => DocumentUser)
  @JoinColumn({ name: 'user_id' })
  user: DocumentUser;

  @Column({ type: 'uuid' })
  user_id: string;

  @Column()
  document_id: string;

  @Column()
  document_type: string; // 'DDS', 'APR', etc.

  @Column({ type: 'text', nullable: true })
  signature_data: string | null; // base64/hmac string; null when offloaded to S3

  @Column({ type: 'varchar', length: 512, nullable: true })
  signature_data_key: string | null; // S3 key when signature_data was offloaded

  @Column()
  type: string; // 'digital', 'upload', 'facial'

  @Column({ nullable: true })
  signature_hash?: string;

  @Column({ nullable: true })
  timestamp_token?: string;

  @Column({ nullable: true })
  timestamp_authority?: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  timestamp_token_version?: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  signature_key_id?: string | null;

  @Column({ type: 'timestamp', nullable: true })
  signed_at?: Date;

  @Column({ type: 'jsonb', nullable: true })
  integrity_payload?: Record<string, unknown>;

  @CreateDateColumn()
  created_at: Date;

  @DeleteDateColumn({ type: 'timestamptz', nullable: true })
  deleted_at?: Date | null;
}
