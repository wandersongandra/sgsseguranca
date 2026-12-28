import {
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { BaseAuditEntity } from '../../../shared/entities/base-audit.entity';
import { Company } from '../../companies/entities/company.entity';
import { DocumentUser } from '../../users/entities/user.entity';
import { encryptedTextTransformer } from '../../../shared/security/encrypted-column.transformer';

@Index('IDX_medical_exams_company_created', ['company_id', 'created_at'])
@Index(
  'IDX_medical_exams_company_result_hash',
  ['company_id', 'resultado_hash'],
  {
    where: 'deleted_at IS NULL',
  },
)
export type MedicalExamAnnexVExposure =
  | 'nenhuma'
  | 'substancia_quimica_cancerigena'
  | 'radiacao_ionizante';

@Entity('medical_exams')
export class MedicalExam extends BaseAuditEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  tipo_exame: string; // admissional | periodico | retorno | demissional | mudanca_funcao

  @Column({ transformer: encryptedTextTransformer })
  resultado: string; // apto | inapto | apto_com_restricoes

  @Column({ type: 'varchar', length: 40, default: 'nenhuma' })
  exposicao_anexo_v: MedicalExamAnnexVExposure;

  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  resultado_hash?: string | null;

  @Column({ type: 'date' })
  data_realizacao: Date;

  @Column({ type: 'date', nullable: true })
  data_vencimento: Date | null;

  @Column({
    type: 'varchar',
    nullable: true,
    transformer: encryptedTextTransformer,
  })
  medico_responsavel: string | null;

  @Column({
    type: 'varchar',
    nullable: true,
    transformer: encryptedTextTransformer,
  })
  crm_medico: string | null;

  @Column({
    type: 'text',
    nullable: true,
    transformer: encryptedTextTransformer,
  })
  observacoes: string | null;

  @ManyToOne(() => DocumentUser)
  @JoinColumn({ name: 'user_id' })
  user: DocumentUser;

  @Column()
  user_id: string;

  @ManyToOne(() => Company)
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Column()
  company_id: string;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'auditado_por_id' })
  auditado_por: DocumentUser;

  @Column({ type: 'varchar', nullable: true })
  auditado_por_id: string | null;

  @Column({ type: 'timestamp', nullable: true })
  data_auditoria: Date | null;

  @Column({
    type: 'varchar',
    nullable: true,
    transformer: encryptedTextTransformer,
  })
  resultado_auditoria: string | null;

  @Column({
    type: 'text',
    nullable: true,
    transformer: encryptedTextTransformer,
  })
  notas_auditoria: string | null;
}
