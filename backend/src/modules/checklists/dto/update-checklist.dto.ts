import { IntersectionType, PartialType } from '@nestjs/mapped-types';
import { EditGuardDto } from '../../../shared/dto/edit-guard.dto';
import { CreateChecklistDto } from './create-checklist.dto';

export class UpdateChecklistDto extends IntersectionType(
  PartialType(CreateChecklistDto),
  EditGuardDto,
) {}
