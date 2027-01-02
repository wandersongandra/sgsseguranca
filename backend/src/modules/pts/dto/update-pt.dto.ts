import { IntersectionType, PartialType } from '@nestjs/mapped-types';
import { EditGuardDto } from '../../../shared/dto/edit-guard.dto';
import { CreatePtDto } from './create-pt.dto';

export class UpdatePtDto extends IntersectionType(
  PartialType(CreatePtDto),
  EditGuardDto,
) {}
