import { IntersectionType } from '@nestjs/mapped-types';
import { EditGuardDto } from '../../../shared/dto/edit-guard.dto';
import { CreateChecklistDto } from './create-checklist.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateChecklistDto extends IntersectionType(
  EditOf(CreateChecklistDto),
  EditGuardDto,
) {}
