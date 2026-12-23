import { PartialType } from '@nestjs/mapped-types';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateTrainingDto } from './create-training.dto';

export class UpdateTrainingDto extends PartialType(CreateTrainingDto) {
  /**
   * Quando uma alteração em campo assinado invalida as assinaturas existentes
   * do treinamento, o cliente deve reenviar a requisição com este campo como
   * `true` para confirmar o reset (soft delete) das assinaturas.
   */
  @IsBoolean()
  @IsOptional()
  confirm_signature_reset?: boolean;
}
