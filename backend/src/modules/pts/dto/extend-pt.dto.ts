import {
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PtAtmosphericReadingDto } from './create-pt.dto';

/**
 * Prorrogação da PET conforme NR-33 item 33.5.12.1 (a–g).
 */
export class ExtendPtDto {
  @IsDateString()
  @IsNotEmpty()
  nova_data_hora_fim: string;

  @IsBoolean()
  mesmas_atividades_e_riscos: boolean;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  intervalos_parada_retomada: string;

  @IsBoolean()
  mesmos_trabalhadores_vigias_supervisores: boolean;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  continuidade_e_substituicoes: string;

  @IsBoolean()
  monitoramento_continuo_atmosfera: boolean;

  @IsBoolean()
  presenca_continua_vigia: boolean;

  @IsBoolean()
  medidas_prevencao_reavaliadas: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  leitura_id?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => PtAtmosphericReadingDto)
  nova_leitura?: PtAtmosphericReadingDto;
}
