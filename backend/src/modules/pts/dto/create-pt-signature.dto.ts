import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  SIGNATURE_DATA_MAX_LENGTH,
  SIGNATURE_DATA_MAX_LENGTH_MESSAGE,
} from '../../signatures/signature-proof.util';

export class CreatePtSignatureDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(SIGNATURE_DATA_MAX_LENGTH, {
    message: SIGNATURE_DATA_MAX_LENGTH_MESSAGE,
  })
  signature_data: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  type: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4,6}$/, { message: 'PIN deve ter 4 a 6 dígitos numéricos.' })
  pin?: string;
}
