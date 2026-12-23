import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  SIGNATURE_DATA_MAX_LENGTH,
  SIGNATURE_DATA_MAX_LENGTH_MESSAGE,
} from '../../signatures/signature-proof.util';

export class TrainingSignatureInputDto {
  @IsUUID()
  user_id: string;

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

export class ReplaceTrainingSignaturesDto {
  @IsArray()
  @ArrayMaxSize(2, { message: 'Máximo 2 assinaturas por treinamento.' })
  @ArrayUnique((signature: TrainingSignatureInputDto) => signature.user_id, {
    message: 'Cada signatário só pode aparecer uma vez nas assinaturas.',
  })
  @ValidateNested({ each: true })
  @Type(() => TrainingSignatureInputDto)
  signatures: TrainingSignatureInputDto[];
}
