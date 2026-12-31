import {
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  ManyToMany,
  JoinTable,
  OneToMany,
} from 'typeorm';
import { BaseAuditEntity } from '../../../shared/entities/base-audit.entity';

export enum PtStatus {
  PENDENTE = 'Pendente',
  APROVADA = 'Aprovada',
  CANCELADA = 'Cancelada',
  ENCERRADA = 'Encerrada',
  EXPIRADA = 'Expirada',
}

export const PT_ALLOWED_TRANSITIONS: Record<PtStatus, PtStatus[]> = {
  [PtStatus.PENDENTE]: [PtStatus.APROVADA, PtStatus.CANCELADA],
  [PtStatus.APROVADA]: [PtStatus.ENCERRADA, PtStatus.CANCELADA],
  [PtStatus.CANCELADA]: [],
  [PtStatus.ENCERRADA]: [],
  [PtStatus.EXPIRADA]: [PtStatus.ENCERRADA],
};

export type PtEvidencePhotoFase = 'antes' | 'durante' | 'depois';

export const PT_CONDICOES_AREA_ENCERRAMENTO = [
  'Limpa e liberada',
  'Isolada com pendências',
  'Outro',
] as const;

export type PtCondicaoAreaEncerramento =
  (typeof PT_CONDICOES_AREA_ENCERRAMENTO)[number];

export const PT_MOTIVOS_ENCERRAMENTO_PET = [
  'Atividades concluídas',
  'Condição não prevista',
  'Saída de todos os trabalhadores do espaço confinado',
  'Substituição de vigia por outro não relacionado na PET',
] as const;

export type PtMotivoEncerramentoPet =
  (typeof PT_MOTIVOS_ENCERRAMENTO_PET)[number];

export type PtAtmosphericReadingTipo = 'inicial' | 'durante';

export type PtEvidencePhoto = {
  ref: string;
  legenda?: string;
  fase: PtEvidencePhotoFase;
  uploaded_by_id?: string;
  uploaded_at: string;
};

export type PtAtmosphericReading = {
  id: string;
  hora: string;
  tipo?: PtAtmosphericReadingTipo;
  oxigenio: number;
  inflamaveis_lel: number;
  co: number;
  h2s: number;
  instrumento: string;
  calibracao_valida_ate?: string | null;
  medido_por_id?: string | null;
  registrado_em?: string | null;
  responsavel: string;
};
import { Company } from '../../companies/entities/company.entity';
import { DocumentSite } from '../../sites/entities/site.entity';
import { DocumentUser } from '../../users/entities/user.entity';
import { Apr } from '../../aprs/entities/apr.entity';
import { PtProrrogacao } from './pt-prorrogacao.entity';
import { PtAccess } from './pt-acesso.entity';

@Index('IDX_pts_company_created', ['company_id', 'created_at'])
@Index('UQ_pts_company_numero', ['company_id', 'numero'], {
  unique: true,
  where: '"deleted_at" IS NULL',
})
@Entity('pts')
export class Pt extends BaseAuditEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  numero: string;

  @Column()
  titulo: string;

  @Column({ type: 'text', nullable: true })
  descricao: string;

  @Column({ type: 'timestamp' })
  data_hora_inicio: Date;

  @Column({ type: 'timestamp' })
  data_hora_fim: Date;

  @Column({ default: 'Pendente' })
  status: string; // Pendente, Aprovada, Cancelada, Encerrada, Expirada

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

  @ManyToOne(() => Apr)
  @JoinColumn({ name: 'apr_id' })
  apr: Apr;

  @Column({ nullable: true })
  apr_id: string;

  @ManyToOne(() => DocumentUser)
  @JoinColumn({ name: 'responsavel_id' })
  responsavel: DocumentUser;

  @Column()
  responsavel_id: string;

  @ManyToMany(() => DocumentUser)
  @JoinTable({
    name: 'pt_executantes',
    joinColumn: { name: 'pt_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'user_id', referencedColumnName: 'id' },
  })
  executantes: DocumentUser[];

  @ManyToMany(() => DocumentUser)
  @JoinTable({
    name: 'pt_supervisores_entrada',
    joinColumn: { name: 'pt_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'user_id', referencedColumnName: 'id' },
  })
  supervisores_entrada: DocumentUser[];

  @ManyToMany(() => DocumentUser)
  @JoinTable({
    name: 'pt_vigias',
    joinColumn: { name: 'pt_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'user_id', referencedColumnName: 'id' },
  })
  vigias: DocumentUser[];

  @OneToMany(() => PtProrrogacao, (prorrogacao) => prorrogacao.pt)
  prorrogacoes?: PtProrrogacao[];

  @OneToMany(() => PtAccess, (acesso) => acesso.pt)
  acessos?: PtAccess[];

  @Column({ type: 'text', nullable: true })
  identificacao_espaco_confinado?: string | null;

  @Column({ type: 'text', nullable: true })
  objetivo_entrada?: string | null;

  @Column({ default: false })
  trabalho_altura: boolean;

  @Column({ default: false })
  espaco_confinado: boolean;

  @Column({ default: false })
  trabalho_quente: boolean;

  @Column({ default: false })
  eletricidade: boolean;

  @Column({ default: false })
  escavacao: boolean;

  @Column({ type: 'int', nullable: true })
  probability?: number | null;

  @Column({ type: 'int', nullable: true })
  severity?: number | null;

  @Column({ type: 'int', nullable: true })
  exposure?: number | null;

  @Column({ type: 'int', nullable: true })
  initial_risk?: number | null;

  @Column({ type: 'varchar', nullable: true })
  residual_risk?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null;

  @Column({ type: 'text', nullable: true })
  evidence_photo?: string | null;

  @Column({ type: 'text', nullable: true })
  evidence_document?: string | null;

  @Column({ type: 'text', nullable: true })
  control_description?: string | null;

  @Column({ default: false })
  control_evidence: boolean;

  @Column({ type: 'jsonb', nullable: true })
  trabalho_altura_checklist?: Array<{
    id: string;
    pergunta: string;
    resposta?: 'Sim' | 'Não' | 'Não aplicável';
    justificativa?: string;
    anexo_nome?: string;
    anexo_ref?: string;
  }>;

  @Column({ type: 'jsonb', nullable: true })
  trabalho_eletrico_checklist?: Array<{
    id: string;
    pergunta: string;
    resposta?: 'Sim' | 'Não' | 'Não aplicável';
    justificativa?: string;
    anexo_nome?: string;
    anexo_ref?: string;
  }>;

  @Column({ type: 'jsonb', nullable: true })
  trabalho_quente_checklist?: Array<{
    id: string;
    pergunta: string;
    resposta?: 'Sim' | 'Não' | 'Não aplicável';
    justificativa?: string;
    anexo_nome?: string;
    anexo_ref?: string;
  }>;

  @Column({ type: 'jsonb', nullable: true })
  trabalho_espaco_confinado_checklist?: Array<{
    id: string;
    pergunta: string;
    section?: string;
    resposta?: 'Sim' | 'Não' | 'Não aplicável';
    justificativa?: string;
    anexo_nome?: string;
    anexo_ref?: string;
  }>;

  @Column({ type: 'jsonb', nullable: true })
  trabalho_escavacao_checklist?: Array<{
    id: string;
    pergunta: string;
    section?: string;
    resposta?: 'Sim' | 'Não' | 'Não aplicável';
    justificativa?: string;
    anexo_nome?: string;
    anexo_ref?: string;
  }>;

  @Column({ type: 'jsonb', nullable: true })
  recomendacoes_gerais_checklist?: Array<{
    id: string;
    pergunta: string;
    resposta?: 'Ciente' | 'Não';
    justificativa?: string;
  }>;

  @Column({ type: 'jsonb', nullable: true })
  analise_risco_rapida_checklist?: Array<{
    id: string;
    pergunta: string;
    secao: 'basica' | 'adicional';
    resposta?: 'Sim' | 'Não' | 'Não aplicável';
    justificativa?: string;
  }>;

  @Column({ type: 'text', nullable: true })
  analise_risco_rapida_observacoes?: string;

  /** Evidências fotográficas governadas da área (referências gst:pt-photo:). */
  @Column({ type: 'jsonb', nullable: true })
  fotos_evidencia?: PtEvidencePhoto[];

  /** Medições atmosféricas NR-33 (espaço confinado). */
  @Column({ type: 'jsonb', nullable: true })
  medicoes_atmosfericas?: PtAtmosphericReading[];

  /** Lista de EPIs obrigatórios para a atividade. */
  @Column({ type: 'jsonb', nullable: true })
  epis_obrigatorios?: string[];

  @Column({ type: 'text', nullable: true })
  contato_emergencia?: string | null;

  @Column({ type: 'text', nullable: true })
  plano_resgate?: string | null;

  @Column({ type: 'text', nullable: true })
  ponto_encontro?: string | null;

  /** Vigia designado para espaço confinado (usuário do sistema OU nome livre). */
  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'vigia_user_id' })
  vigia?: DocumentUser;

  @Column({ type: 'uuid', nullable: true })
  vigia_user_id?: string | null;

  @Column({ type: 'text', nullable: true })
  vigia_nome?: string | null;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'encerrado_por_id' })
  encerrado_por?: DocumentUser;

  @Column({ type: 'uuid', nullable: true })
  encerrado_por_id?: string | null;

  @Column({ type: 'timestamp', nullable: true })
  data_hora_real_fim?: Date | null;

  @Column({ type: 'varchar', nullable: true })
  condicao_area_encerramento?: PtCondicaoAreaEncerramento | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  motivo_encerramento?: PtMotivoEncerramentoPet | null;

  @Column({ type: 'text', nullable: true })
  observacoes_encerramento?: string | null;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'auditado_por_id' })
  auditado_por: DocumentUser;

  @Column({ nullable: true })
  auditado_por_id: string;

  @Column({ type: 'timestamp', nullable: true })
  data_auditoria: Date;

  @Column({ nullable: true })
  resultado_auditoria: string; // Conforme, Não Conforme

  @Column({ type: 'text', nullable: true })
  notas_auditoria: string;

  @Column({ type: 'text', nullable: true })
  pdf_file_key: string;

  @Column({ type: 'text', nullable: true })
  pdf_folder_path: string;

  @Column({ type: 'text', nullable: true })
  pdf_original_name: string;

  // SHA-256 (hex) do PDF final governado, computado server-side no attachPdf.
  // Espelha dds.final_pdf_hash_sha256 — base da validação séria/tamper-evidence.
  @Column({ type: 'varchar', length: 64, nullable: true })
  final_pdf_hash_sha256: string | null;

  @Column({ type: 'timestamp', nullable: true })
  pdf_generated_at: Date | null;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'aprovado_por_id' })
  aprovado_por?: DocumentUser;

  @Column({ type: 'uuid', nullable: true })
  aprovado_por_id?: string | null;

  @Column({ type: 'timestamp', nullable: true })
  aprovado_em?: Date;

  @Column({ type: 'text', nullable: true })
  aprovado_motivo?: string;

  @ManyToOne(() => DocumentUser, { nullable: true })
  @JoinColumn({ name: 'reprovado_por_id' })
  reprovado_por?: DocumentUser;

  @Column({ type: 'uuid', nullable: true })
  reprovado_por_id?: string | null;

  @Column({ type: 'timestamp', nullable: true })
  reprovado_em?: Date;

  @Column({ type: 'text', nullable: true })
  reprovado_motivo?: string;
}
