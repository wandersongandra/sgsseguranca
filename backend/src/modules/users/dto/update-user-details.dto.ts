import { OmitType } from '@nestjs/mapped-types';
import { CreateUserDto } from './create-user.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateUserDetailsDto extends EditOf(
  OmitType(CreateUserDto, ['profile_id'] as const),
) {}
