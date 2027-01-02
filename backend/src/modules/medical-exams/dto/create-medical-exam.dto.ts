import {
  IsString,
  IsNotEmpty,
  IsDateString,
  IsEmpty,
  IsOptional,
  IsUUID,
  IsIn,
} from 'class-validator';
import type { MedicalExamAnnexVExposure } from '../entities/medical-exam.entity';
import { IsOmittable } from '../../../shared/dto/is-omittable.decorator';

const TIPOS_EXAME = [
  'admissional',
  'periodico',
  'retorno',
  'demissional',
  'mudanca_funcao',
];
const RESULTADOS = ['apto', 'inapto', 'apto_com_restricoes'];
export const EXPOSICOES_ANEXO_V: readonly MedicalExamAnnexVExposure[] = [
  'nenhuma',
  'substancia_quimica_cancerigena',
  'radiacao_ionizante',
];

export class CreateMedicalExamDto {
  @IsIn(TIPOS_EXAME)
  @IsNotEmpty()
  tipo_exame: string;

  @IsIn(RESULTADOS)
  @IsNotEmpty()
  resultado: string;

  @IsIn(EXPOSICOES_ANEXO_V)
  @IsOmittable()
  exposicao_anexo_v?: MedicalExamAnnexVExposure;

  @IsDateString()
  @IsNotEmpty()
  data_realizacao: string;

  @IsDateString()
  @IsOptional()
  data_vencimento?: string;

  @IsString()
  @IsOptional()
  medico_responsavel?: string;

  @IsString()
  @IsOptional()
  crm_medico?: string;

  @IsString()
  @IsOptional()
  observacoes?: string;

  @IsUUID()
  @IsNotEmpty()
  user_id: string;

  @IsOptional()
  @IsEmpty({
    message:
      'company_id não é permitido no payload. O tenant autenticado define a empresa.',
  })
  company_id?: never;

  @IsUUID()
  @IsOptional()
  auditado_por_id?: string;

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
