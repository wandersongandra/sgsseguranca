import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Company } from '../../modules/companies/entities/company.entity';
import { DocumentUser } from '../../modules/users/entities/user.entity';

@Entity('pdf_integrity_records')
@Index('UQ_pdf_integrity_records_hash_company', ['hash', 'company_id'], {
  unique: true,
})
export class PdfIntegrityRecord {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64 })
  hash: string;

  @Column({ type: 'text', nullable: true })
  original_name: string | null;

  // Mantido por compatibilidade: em fluxos de assinatura armazena o signatário;
  // em fluxos de governança documental armazena quem registrou a integridade final.
  @Column({ type: 'varchar', nullable: true })
  signed_by_user_id: string | null;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'signed_by_user_id' })
  signed_by_user?: DocumentUser | null;

  @Column({ type: 'varchar', nullable: true })
  company_id: string | null;

  @ManyToOne(() => Company, { nullable: true })
  @JoinColumn({ name: 'company_id' })
  company?: Company | null;

  @CreateDateColumn()
  created_at: Date;
}
