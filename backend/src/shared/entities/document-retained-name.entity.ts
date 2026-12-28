import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/** Documentos que a norma manda arquivar com o nome de quem participou. */
export type RetainedNameModule =
  | 'training'
  | 'apr'
  | 'pt'
  | 'arr'
  | 'medical_exam'
  | 'medical_exam_radiation'
  | 'medical_exam_carcinogen';

export const MEDICAL_EXAM_RETAINED_MODULES: readonly RetainedNameModule[] = [
  'medical_exam',
  'medical_exam_radiation',
  'medical_exam_carcinogen',
];

/**
 * Nome de quem pediu exclusão pela LGPD, preso a um documento e guardado até o
 * fim do prazo dele (LGPD, art. 16, I). O runtime só lê: quem grava é
 * `gdpr_delete_user_data()` e quem apaga é a limpeza diária.
 */
@Entity('document_retained_names')
export class DocumentRetainedName {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  company_id: string;

  @Column({ type: 'text' })
  module: RetainedNameModule;

  @Column({ type: 'uuid' })
  document_id: string;

  @Column({ type: 'uuid' })
  user_id: string;

  @Column({ type: 'text' })
  nome: string;

  /** Data do documento, de onde o prazo de guarda é contado. */
  @Column({ type: 'date' })
  document_date: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
