import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsString,
  IsNotEmpty,
  IsDateString,
  IsEmpty,
  IsOptional,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const emptyStringToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? null : value;

const emptyStringToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

export class TrainingInstructorDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  nome: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  qualificacao: string;
}

export class CreateTrainingDto {
  @IsString()
  @IsNotEmpty()
  nome: string;

  @IsString()
  @IsOptional()
  nr_codigo?: string;

  @IsInt()
  @Min(1)
  @IsOptional()
  carga_horaria?: number;

  @IsBoolean()
  @IsOptional()
  obrigatorio_para_funcao?: boolean;

  @IsBoolean()
  @IsOptional()
  bloqueia_operacao_quando_vencido?: boolean;

  @IsDateString()
  @IsNotEmpty()
  data_conclusao: string;

  @IsDateString()
  @IsNotEmpty()
  data_vencimento: string;

  @IsString()
  @IsOptional()
  certificado_url?: string;

  @Transform(emptyStringToNull)
  @IsString()
  @MaxLength(20_000)
  @IsOptional()
  conteudo_programatico?: string | null;

  @Transform(emptyStringToNull)
  @IsString()
  @MaxLength(255)
  @IsOptional()
  local_realizacao?: string | null;

  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TrainingInstructorDto)
  @IsOptional()
  instrutores?: TrainingInstructorDto[] | null;

  @Transform(emptyStringToNull)
  @IsUUID()
  @IsOptional()
  responsavel_tecnico_id?: string | null;

  @IsUUID()
  @IsNotEmpty()
  user_id: string;

  @IsOptional()
  @IsEmpty({
    message:
      'company_id não é permitido no payload. O tenant autenticado define a empresa.',
  })
  company_id?: never;

  @Transform(emptyStringToUndefined)
  @IsUUID()
  @IsOptional()
  auditado_por_id?: string;

  @Transform(emptyStringToUndefined)
  @IsDateString()
  @IsOptional()
  data_auditoria?: string;

  @IsString()
  @IsOptional()
  resultado_auditoria?: string;

  @IsString()
  @IsOptional()
  notas_auditoria?: string;
}
