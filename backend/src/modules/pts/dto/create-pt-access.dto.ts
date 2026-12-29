import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import {
  PT_ACCESS_TYPES,
  type PtAccessTipo,
} from '../entities/pt-acesso.entity';

/**
 * Registro append-only de acesso do vigia/supervisor na PET (NR-33 item 33.3.4).
 * Carimbo de data/hora (`registrado_em`) e autor (`registrado_por_id`) são
 * sempre definidos pelo servidor a partir do usuário autenticado e relógio do servidor.
 */
export class CreatePtAccessDto {
  @IsIn(PT_ACCESS_TYPES)
  tipo: PtAccessTipo;

  @IsOptional()
  @IsUUID()
  executante_id?: string;

  @IsOptional()
  @IsUUID()
  referencia_acesso_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  motivo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  observacao?: string;
}
