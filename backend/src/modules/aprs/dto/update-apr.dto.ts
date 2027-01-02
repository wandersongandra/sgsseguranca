import { IntersectionType } from '@nestjs/mapped-types';
import { EditGuardDto } from '../../../shared/dto/edit-guard.dto';
import { CreateAprDto } from './create-apr.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateAprDto extends IntersectionType(
  EditOf(CreateAprDto),
  EditGuardDto,
) {}
