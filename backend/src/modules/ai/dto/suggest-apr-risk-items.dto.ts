import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class SuggestAprRiskItemsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  tipo_atividade: string;

  @IsString()
  @MaxLength(4_000)
  @IsOptional()
  descricao?: string;

  @IsString()
  @MaxLength(200)
  @IsOptional()
  frente?: string;

  @IsString()
  @MaxLength(200)
  @IsOptional()
  area?: string;
}
