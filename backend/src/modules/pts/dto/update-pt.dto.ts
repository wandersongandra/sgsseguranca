import { IntersectionType } from '@nestjs/mapped-types';
import { EditGuardDto } from '../../../shared/dto/edit-guard.dto';
import { CreatePtDto } from './create-pt.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdatePtDto extends IntersectionType(
  EditOf(CreatePtDto),
  EditGuardDto,
) {}
