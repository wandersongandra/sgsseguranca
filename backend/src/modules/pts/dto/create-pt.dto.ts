import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsDateString,
  IsUUID,
  IsArray,
  IsEnum,
  IsIn,
  IsBoolean,
  IsInt,
  IsNumber,
  Matches,
  MaxLength,
  Min,
  Max,
  ArrayMaxSize,
  ArrayUnique,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { IsOmittable } from '../../../shared/dto/is-omittable.decorator';

export class HeightChecklistItemDto {
  @IsString()
  @MaxLength(100)
  id: string;

  @IsString()
  @MaxLength(2000)
  pergunta: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  section?: string;

  @IsOptional()
  @IsEnum(['Sim', 'Não', 'Não aplicável'])
  resposta?: 'Sim' | 'Não' | 'Não aplicável';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  justificativa?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  anexo_nome?: string;

  // Aceito para round-trip do form, mas o service sempre restaura o valor
  // persistido — o cliente não consegue forjar referências governadas.
  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  anexo_ref?: string;
}

export class PtAtmosphericReadingDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  id?: string;

  @IsOptional()
  @IsIn(['inicial', 'durante'])
  tipo?: 'inicial' | 'durante';

  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'hora deve estar no formato HH:mm',
  })
  hora: string;

  @IsNumber()
  @Min(0)
  @Max(25)
  oxigenio: number;

  @IsNumber()
  @Min(0)
  @Max(100)
  inflamaveis_lel: number;

  @IsNumber()
  @Min(0)
  @Max(1000)
  co: number;

  @IsNumber()
  @Min(0)
  @Max(500)
  h2s: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  instrumento: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'calibracao_valida_ate deve estar no formato YYYY-MM-DD',
  })
  calibracao_valida_ate?: string;

  // Aceitos apenas para preservar round-trip do form em edições; o servidor
  // ignora estes campos para novas leituras e preserva o registro salvo.
  @IsOptional()
  @IsUUID()
  medido_por_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  registrado_em?: string;

  @IsString()
  @IsOptional()
  @MaxLength(200)
  responsavel?: string;
}

export class RecommendationChecklistItemDto {
  @IsString()
  @MaxLength(100)
  id: string;

  @IsString()
  @MaxLength(2000)
  pergunta: string;

  @IsOptional()
  @IsEnum(['Ciente', 'Não'])
  resposta?: 'Ciente' | 'Não';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  justificativa?: string;
}

export class RapidRiskChecklistItemDto {
  @IsString()
  @MaxLength(100)
  id: string;

  @IsString()
  @MaxLength(2000)
  pergunta: string;

  @IsEnum(['basica', 'adicional'])
  secao: 'basica' | 'adicional';

  @IsOptional()
  @IsEnum(['Sim', 'Não', 'Não aplicável'])
  resposta?: 'Sim' | 'Não' | 'Não aplicável';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  justificativa?: string;
}

export class CreatePtDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  numero: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  titulo: string;

  @IsString()
  @IsOptional()
  @MaxLength(5000)
  descricao?: string;

  @IsDateString()
  @IsNotEmpty()
  data_hora_inicio: string;

  @IsDateString()
  @IsNotEmpty()
  data_hora_fim: string;

  @IsString()
  @IsOmittable()
  @IsEnum(['Pendente', 'Aprovada', 'Cancelada', 'Encerrada', 'Expirada'])
  status?: string;

  @IsUUID()
  @IsNotEmpty()
  site_id: string;

  @IsUUID()
  @IsOptional()
  apr_id?: string;

  @IsUUID()
  @IsNotEmpty()
  responsavel_id: string;

  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  @IsOptional()
  executantes?: string[];

  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  @IsOptional()
  supervisores_entrada?: string[];

  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  @IsOptional()
  vigias?: string[];

  @IsString()
  @IsOptional()
  @MaxLength(500)
  identificacao_espaco_confinado?: string;

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  objetivo_entrada?: string;

  @IsBoolean()
  @IsOmittable()
  trabalho_altura?: boolean;

  @IsBoolean()
  @IsOmittable()
  espaco_confinado?: boolean;

  @IsBoolean()
  @IsOmittable()
  trabalho_quente?: boolean;

  @IsBoolean()
  @IsOmittable()
  eletricidade?: boolean;

  @IsBoolean()
  @IsOmittable()
  escavacao?: boolean;

  @IsInt()
  @Min(1)
  @Max(5)
  @IsOptional()
  probability?: number;

  @IsInt()
  @Min(1)
  @Max(5)
  @IsOptional()
  severity?: number;

  @IsInt()
  @Min(1)
  @Max(5)
  @IsOptional()
  exposure?: number;

  @IsEnum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
  @IsOptional()
  residual_risk?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

  @IsString()
  @IsOptional()
  @MaxLength(100_000)
  evidence_photo?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100_000)
  evidence_document?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  control_description?: string;

  @IsBoolean()
  @IsOptional()
  control_evidence?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => HeightChecklistItemDto)
  trabalho_altura_checklist?: HeightChecklistItemDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => HeightChecklistItemDto)
  trabalho_eletrico_checklist?: HeightChecklistItemDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => HeightChecklistItemDto)
  trabalho_quente_checklist?: HeightChecklistItemDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => HeightChecklistItemDto)
  trabalho_espaco_confinado_checklist?: HeightChecklistItemDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => HeightChecklistItemDto)
  trabalho_escavacao_checklist?: HeightChecklistItemDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => RecommendationChecklistItemDto)
  recomendacoes_gerais_checklist?: RecommendationChecklistItemDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => RapidRiskChecklistItemDto)
  analise_risco_rapida_checklist?: RapidRiskChecklistItemDto[];

  @IsString()
  @IsOptional()
  @MaxLength(5000)
  analise_risco_rapida_observacoes?: string;

  @IsOmittable()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => PtAtmosphericReadingDto)
  medicoes_atmosfericas?: PtAtmosphericReadingDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  epis_obrigatorios?: string[];

  @IsString()
  @IsOptional()
  @MaxLength(200)
  contato_emergencia?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  plano_resgate?: string;

  @IsString()
  @IsOptional()
  @MaxLength(300)
  ponto_encontro?: string;

  @IsUUID()
  @IsOptional()
  vigia_user_id?: string;

  @IsString()
  @IsOptional()
  @MaxLength(200)
  vigia_nome?: string;

  @IsUUID()
  @IsOptional()
  auditado_por_id?: string;

  @IsDateString()
  @IsOptional()
  data_auditoria?: string;

  @IsString()
  @IsOptional()
  @MaxLength(200)
  resultado_auditoria?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  notas_auditoria?: string;
}
