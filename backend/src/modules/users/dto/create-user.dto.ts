import {
  IsString,
  IsNotEmpty,
  IsEmail,
  IsUUID,
  IsBoolean,
  IsIn,
  IsOptional,
  IsArray,
  MinLength,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { sanitizePlainTextTransform } from '../../../shared/utils/plain-text-sanitizer.util';
import { Trim } from 'class-sanitizer';
import { IsCPF } from '../../../shared/validators/cpf.validator';
import { ValidationMessages } from '../../../shared/validation/validation-messages';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  USER_IDENTITY_TYPES,
  UserIdentityType,
} from '../constants/user-identity.constant';
import { IsOmittable } from '../../../shared/dto/is-omittable.decorator';

export class CreateUserDto {
  @ApiProperty({
    description: 'Nome completo do usuário',
    example: 'João da Silva',
    minLength: 3,
    maxLength: 100,
  })
  @IsString({ message: ValidationMessages.IS_STRING('Nome') })
  @Trim()
  @Transform(sanitizePlainTextTransform)
  @IsNotEmpty({ message: ValidationMessages.IS_NOT_EMPTY('Nome') })
  @MinLength(3, { message: ValidationMessages.MIN_LENGTH('Nome', 3) })
  @MaxLength(100, { message: ValidationMessages.MAX_LENGTH('Nome', 100) })
  nome: string;

  @ApiProperty({
    description: 'CPF do usuário (apenas números)',
    example: '12345678900',
    pattern: '^\\d{11}$',
  })
  @IsString({ message: ValidationMessages.IS_STRING('CPF') })
  @Transform(({ value }: { value: string }) =>
    typeof value === 'string' ? value.replace(/\D/g, '') : value,
  )
  @IsCPF({ message: 'CPF inválido' })
  cpf: string;

  @ApiPropertyOptional({
    description: 'Email do usuário',
    example: 'joao@example.com',
    format: 'email',
  })
  @IsEmail({}, { message: ValidationMessages.IS_EMAIL('Email') })
  @IsOptional()
  @MaxLength(100, { message: ValidationMessages.MAX_LENGTH('Email', 100) })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.length > 0
      ? value.trim().toLowerCase()
      : value,
  )
  email?: string;

  @ApiPropertyOptional({
    description: 'Senha (mínimo 8 caracteres)',
    example: 'senha12345',
    minLength: 8,
  })
  @IsString({ message: ValidationMessages.IS_STRING('Senha') })
  @IsOptional()
  @MinLength(8, { message: ValidationMessages.MIN_LENGTH('Senha', 8) })
  password?: string;

  @ApiPropertyOptional({
    description: 'Função/cargo do usuário',
    example: 'Engenheiro de Segurança',
    maxLength: 100,
  })
  @IsString({ message: ValidationMessages.IS_STRING('Função') })
  @IsOptional()
  @MaxLength(100, { message: ValidationMessages.MAX_LENGTH('Função', 100) })
  funcao?: string;

  @ApiPropertyOptional({
    description: 'ID da empresa do usuário',
    example: '123e4567-e89b-12d3-a456-426614174000',
    format: 'uuid',
  })
  @IsUUID('4', { message: ValidationMessages.IS_UUID('ID da Empresa') })
  @IsOptional()
  company_id?: string;

  @ApiProperty({
    description: 'ID do perfil do usuário',
    example: '123e4567-e89b-12d3-a456-426614174000',
    format: 'uuid',
  })
  @IsUUID('4', { message: ValidationMessages.IS_UUID('ID do Perfil') })
  @IsNotEmpty({ message: ValidationMessages.IS_NOT_EMPTY('Perfil') })
  profile_id: string;

  @ApiPropertyOptional({
    description: 'ID da obra/local do usuário',
    example: '123e4567-e89b-12d3-a456-426614174000',
    format: 'uuid',
  })
  @IsUUID('4', { message: ValidationMessages.IS_UUID('ID da Obra') })
  @IsOptional()
  site_id?: string;

  @ApiPropertyOptional({
    description: 'IDs das obras vinculadas ao usuário',
    type: [String],
    example: ['123e4567-e89b-12d3-a456-426614174000'],
  })
  @IsArray()
  @IsUUID('4', {
    each: true,
    message: ValidationMessages.IS_UUID('ID da Obra'),
  })
  @IsOptional()
  site_ids?: string[];

  @ApiPropertyOptional({
    description: 'Status do usuário (ativo/inativo)',
    example: true,
    default: true,
  })
  @IsBoolean({ message: ValidationMessages.IS_BOOLEAN('Status') })
  @IsOmittable()
  status?: boolean;

  @ApiPropertyOptional({
    description:
      'Classificação semântica do cadastro: usuário com acesso ao sistema ou funcionário/signatário sem login.',
    enum: USER_IDENTITY_TYPES,
    default: UserIdentityType.SYSTEM_USER,
  })
  @IsIn(USER_IDENTITY_TYPES)
  @IsOmittable()
  identity_type?: UserIdentityType;
}
