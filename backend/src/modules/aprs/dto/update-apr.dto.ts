import { IntersectionType, PartialType } from '@nestjs/mapped-types';
import { EditGuardDto } from '../../../shared/dto/edit-guard.dto';
import { CreateAprDto } from './create-apr.dto';

export class UpdateAprDto extends IntersectionType(
  PartialType(CreateAprDto),
  EditGuardDto,
) {}
