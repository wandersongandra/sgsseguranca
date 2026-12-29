import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  VersionColumn,
} from 'typeorm';
import { BaseAuditEntity } from '../../../shared/entities/base-audit.entity';
import { Company } from '../../companies/entities/company.entity';
import { DocumentSite } from '../../sites/entities/site.entity';
import { DocumentUser } from '../../users/entities/user.entity';

@Entity('audits')
export class Audit extends BaseAuditEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  titulo: string;

  @Column({ type: 'date' })
  data_auditoria: Date;

  @Column()
  tipo_auditoria: string; // interna, externa, cliente, legal, sistema de gestão

  @ManyToOne(() => Company)
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Column()
  company_id: string;

  @ManyToOne(() => DocumentSite)
  @JoinColumn({ name: 'site_id' })
  site: DocumentSite;

  @Column()
  site_id: string;

  @ManyToOne(() => DocumentUser)
  @JoinColumn({ name: 'auditor_id' })
  auditor: DocumentUser;

  @Column()
  auditor_id: string;

  @Column({ type: 'text', nullable: true })
  representantes_empresa: string;

  @Column({ type: 'text', nullable: true })
  objetivo: string;

  @Column({ type: 'text', nullable: true })
  escopo: string;

  @Column({ type: 'jsonb', nullable: true })
  referencias: string[];

  @Column({ type: 'text', nullable: true })
  metodologia: string;

  @Column({ type: 'jsonb', nullable: true })
  caracterizacao: {
    cnae?: string;
    grau_risco?: string;
    num_trabalhadores?: number;
    turnos?: string;
    atividades_principais?: string;
  };

  @Column({ type: 'jsonb', nullable: true })
  documentos_avaliados: string[];

  @Column({ type: 'jsonb', nullable: true })
  resultados_conformidades: string[];

  @Column({ type: 'jsonb', nullable: true })
  resultados_nao_conformidades: {
    descricao: string;
    requisito: string;
    evidencia: string;
    classificacao: 'Leve' | 'Moderada' | 'Grave' | 'Crítica';
  }[];

  @Column({ type: 'jsonb', nullable: true })
  resultados_observacoes: string[];

  @Column({ type: 'jsonb', nullable: true })
  resultados_oportunidades: string[];

  @Column({ type: 'jsonb', nullable: true })
  avaliacao_riscos: {
    perigo: string;
    classificacao: string;
    impactos: string;
    medidas_controle: string;
  }[];

  @Column({ type: 'jsonb', nullable: true })
  plano_acao: {
    item: string;
    acao: string;
    responsavel: string;
    prazo: string;
    status: string;
  }[];

  @Column({ type: 'jsonb', nullable: true })
  checklist_respostas: {
    sectionId: string;
    sectionTitle: string;
    questionId: string;
    question: string;
    requirement: string;
    criticality: 'baixa' | 'media' | 'alta' | 'critica';
    answer: 'sim' | 'nao' | 'na';
    observation?: string;
    allowsPhoto?: boolean;
    photoRequiredWhen?: 'always' | 'nao';
    suggestedAction?: string;
    evidences?: {
      id: string;
      fileName: string;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      size: number;
      dataUrl: string;
      capturedAt: string;
      hash?: string;
    }[];
  }[];

  @Column({ type: 'text', nullable: true })
  conclusao: string;

  @Column({ type: 'text', nullable: true })
  pdf_file_key: string;

  @Column({ type: 'text', nullable: true })
  pdf_folder_path: string;

  @Column({ type: 'text', nullable: true })
  pdf_original_name: string;

  @Column({ type: 'text', nullable: true })
  pdf_file_hash: string;

  @Column({ type: 'timestamp', nullable: true })
  pdf_generated_at: Date;

  /**
   * Versão da linha: incrementada a cada gravação. Usada por
   * `lockAndAssertRowVersion` para recusar (409) uma edição feita sobre uma
   * leitura que já ficou velha. Distinta de qualquer "versão" de negócio.
   */
  @VersionColumn({ name: 'row_version' })
  row_version: number;
}
