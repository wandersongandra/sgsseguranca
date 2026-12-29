import { Exclude, Expose, Type, plainToInstance } from 'class-transformer';
import { SiteResponseDto } from '../../sites/dto/site-response.dto';
import { UserResponseDto } from '../../users/dto/user-response.dto';
import {
  Pt,
  PtCondicaoAreaEncerramento,
  PtEvidencePhotoFase,
  PtMotivoEncerramentoPet,
  PtAtmosphericReadingTipo,
} from '../entities/pt.entity';

@Exclude()
class PtChecklistItemResponseDto {
  @Expose()
  id: string;

  @Expose()
  pergunta: string;

  @Expose()
  section?: string;

  @Expose()
  resposta?: 'Sim' | 'Não' | 'Não aplicável';

  @Expose()
  justificativa?: string;

  @Expose()
  anexo_nome?: string;

  @Expose()
  anexo_ref?: string;
}

@Exclude()
class PtEvidencePhotoResponseDto {
  @Expose()
  ref: string;

  @Expose()
  legenda?: string;

  @Expose()
  fase: PtEvidencePhotoFase;

  @Expose()
  uploaded_by_id?: string;

  @Expose()
  uploaded_at: string;
}

@Exclude()
class PtAtmosphericReadingResponseDto {
  @Expose()
  id: string;

  @Expose()
  tipo?: PtAtmosphericReadingTipo;

  @Expose()
  hora: string;

  @Expose()
  oxigenio: number;

  @Expose()
  inflamaveis_lel: number;

  @Expose()
  co: number;

  @Expose()
  h2s: number;

  @Expose()
  instrumento: string;

  @Expose()
  calibracao_valida_ate?: string | null;

  @Expose()
  medido_por_id?: string | null;

  @Expose()
  registrado_em?: string | null;

  @Expose()
  responsavel: string;
}

@Exclude()
class PtProrrogacaoResponseDto {
  @Expose()
  id: string;

  @Expose()
  pt_id: string;

  @Expose()
  prorrogado_por_id: string;

  @Expose()
  @Type(() => UserResponseDto)
  prorrogado_por?: UserResponseDto;

  @Expose()
  data_hora_fim_anterior: Date;

  @Expose()
  nova_data_hora_fim: Date;

  @Expose()
  mesmas_atividades_e_riscos: boolean;

  @Expose()
  intervalos_parada_retomada: string;

  @Expose()
  mesmos_trabalhadores_vigias_supervisores: boolean;

  @Expose()
  continuidade_e_substituicoes: string;

  @Expose()
  monitoramento_continuo_atmosfera: boolean;

  @Expose()
  presenca_continua_vigia: boolean;

  @Expose()
  medidas_prevencao_reavaliadas: boolean;

  @Expose()
  leitura_id?: string | null;

  @Expose()
  created_at: Date;
}

@Exclude()
class PtRecommendationChecklistItemResponseDto {
  @Expose()
  id: string;

  @Expose()
  pergunta: string;

  @Expose()
  resposta?: 'Ciente' | 'Não';

  @Expose()
  justificativa?: string;
}

@Exclude()
class PtRapidRiskChecklistItemResponseDto {
  @Expose()
  id: string;

  @Expose()
  pergunta: string;

  @Expose()
  secao: 'basica' | 'adicional';

  @Expose()
  resposta?: 'Sim' | 'Não' | 'Não aplicável';

  @Expose()
  justificativa?: string;
}

@Exclude()
class PtAprSummaryResponseDto {
  @Expose()
  id: string;

  @Expose()
  numero: string;

  @Expose()
  titulo?: string | null;

  @Expose()
  status?: string | null;
}

@Exclude()
export class PtResponseDto {
  @Expose()
  id: string;

  @Expose()
  numero: string;

  @Expose()
  titulo: string;

  @Expose()
  descricao?: string | null;

  @Expose()
  data_hora_inicio: Date;

  @Expose()
  data_hora_fim: Date;

  @Expose()
  status: string;

  @Expose()
  company_id: string;

  @Expose()
  site_id: string;

  @Expose()
  apr_id?: string | null;

  @Expose()
  responsavel_id: string;

  @Expose()
  trabalho_altura: boolean;

  @Expose()
  espaco_confinado: boolean;

  @Expose()
  trabalho_quente: boolean;

  @Expose()
  eletricidade: boolean;

  @Expose()
  escavacao: boolean;

  @Expose()
  probability?: number | null;

  @Expose()
  severity?: number | null;

  @Expose()
  exposure?: number | null;

  @Expose()
  initial_risk?: number | null;

  @Expose()
  residual_risk?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null;

  @Expose()
  evidence_photo?: string | null;

  @Expose()
  evidence_document?: string | null;

  @Expose()
  control_description?: string | null;

  @Expose()
  control_evidence: boolean;

  @Expose()
  auditado_por_id?: string | null;

  @Expose()
  data_auditoria?: Date | null;

  @Expose()
  resultado_auditoria?: string | null;

  @Expose()
  notas_auditoria?: string | null;

  @Expose()
  pdf_file_key?: string | null;

  @Expose()
  pdf_folder_path?: string | null;

  @Expose()
  pdf_original_name?: string | null;

  @Expose()
  final_pdf_hash_sha256?: string | null;

  @Expose()
  pdf_generated_at?: Date | string | null;

  @Expose()
  aprovado_por_id?: string | null;

  @Expose()
  @Type(() => UserResponseDto)
  aprovado_por?: UserResponseDto;

  @Expose()
  aprovado_em?: Date | null;

  @Expose()
  aprovado_motivo?: string | null;

  @Expose()
  reprovado_por_id?: string | null;

  @Expose()
  @Type(() => UserResponseDto)
  reprovado_por?: UserResponseDto;

  @Expose()
  reprovado_em?: Date | null;

  @Expose()
  reprovado_motivo?: string | null;

  @Expose()
  created_at: Date;

  @Expose()
  updated_at: Date;

  @Expose()
  @Type(() => PtChecklistItemResponseDto)
  trabalho_altura_checklist?: PtChecklistItemResponseDto[];

  @Expose()
  @Type(() => PtChecklistItemResponseDto)
  trabalho_eletrico_checklist?: PtChecklistItemResponseDto[];

  @Expose()
  @Type(() => PtChecklistItemResponseDto)
  trabalho_quente_checklist?: PtChecklistItemResponseDto[];

  @Expose()
  @Type(() => PtChecklistItemResponseDto)
  trabalho_espaco_confinado_checklist?: PtChecklistItemResponseDto[];

  @Expose()
  @Type(() => PtChecklistItemResponseDto)
  trabalho_escavacao_checklist?: PtChecklistItemResponseDto[];

  @Expose()
  @Type(() => PtRecommendationChecklistItemResponseDto)
  recomendacoes_gerais_checklist?: PtRecommendationChecklistItemResponseDto[];

  @Expose()
  @Type(() => PtRapidRiskChecklistItemResponseDto)
  analise_risco_rapida_checklist?: PtRapidRiskChecklistItemResponseDto[];

  @Expose()
  analise_risco_rapida_observacoes?: string | null;

  @Expose()
  @Type(() => PtEvidencePhotoResponseDto)
  fotos_evidencia?: PtEvidencePhotoResponseDto[];

  @Expose()
  @Type(() => PtAtmosphericReadingResponseDto)
  medicoes_atmosfericas?: PtAtmosphericReadingResponseDto[];

  @Expose()
  epis_obrigatorios?: string[];

  @Expose()
  contato_emergencia?: string | null;

  @Expose()
  plano_resgate?: string | null;

  @Expose()
  ponto_encontro?: string | null;

  @Expose()
  vigia_user_id?: string | null;

  @Expose()
  vigia_nome?: string | null;

  @Expose()
  @Type(() => UserResponseDto)
  vigia?: UserResponseDto;

  @Expose()
  encerrado_por_id?: string | null;

  @Expose()
  @Type(() => UserResponseDto)
  encerrado_por?: UserResponseDto;

  @Expose()
  data_hora_real_fim?: Date | null;

  @Expose()
  condicao_area_encerramento?: PtCondicaoAreaEncerramento | null;

  @Expose()
  motivo_encerramento?: PtMotivoEncerramentoPet | null;

  @Expose()
  observacoes_encerramento?: string | null;

  @Expose()
  identificacao_espaco_confinado?: string | null;

  @Expose()
  objetivo_entrada?: string | null;

  @Expose()
  @Type(() => SiteResponseDto)
  site?: SiteResponseDto;

  @Expose()
  @Type(() => PtAprSummaryResponseDto)
  apr?: PtAprSummaryResponseDto;

  @Expose()
  @Type(() => UserResponseDto)
  responsavel?: UserResponseDto;

  @Expose()
  @Type(() => UserResponseDto)
  auditado_por?: UserResponseDto;

  @Expose()
  @Type(() => UserResponseDto)
  executantes: UserResponseDto[];

  @Expose()
  @Type(() => UserResponseDto)
  supervisores_entrada?: UserResponseDto[];

  @Expose()
  @Type(() => UserResponseDto)
  vigias?: UserResponseDto[];

  @Expose()
  @Type(() => PtProrrogacaoResponseDto)
  prorrogacoes?: PtProrrogacaoResponseDto[];
}

export function toPtResponseDto(pt: Pt): PtResponseDto {
  return plainToInstance(PtResponseDto, pt, {
    excludeExtraneousValues: true,
  });
}
