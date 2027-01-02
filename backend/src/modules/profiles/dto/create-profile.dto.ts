import { IsBoolean, IsNotEmpty, IsString } from 'class-validator';
import { Transform } from 'class-transformer';
import { sanitizePlainTextTransform } from '../../../shared/utils/plain-text-sanitizer.util';
import { Trim } from 'class-sanitizer';
import { ProfilePermissions } from '../types/profile-permissions.type';
import { IsOmittable } from '../../../shared/dto/is-omittable.decorator';

export class CreateProfileDto {
  @IsString()
  @Trim()
  @Transform(sanitizePlainTextTransform)
  @IsNotEmpty({ message: 'Nome do perfil é obrigatório' })
  nome: string;

  @IsNotEmpty({ message: 'Permissões são obrigatórias' })
  permissoes: ProfilePermissions;

  @IsBoolean()
  @IsOmittable()
  status?: boolean;
}
