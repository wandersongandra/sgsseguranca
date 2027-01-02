import { OmitType } from '@nestjs/mapped-types';
import { CreateCorrectiveActionDto } from './create-corrective-action.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateCorrectiveActionDto extends EditOf(
  OmitType(CreateCorrectiveActionDto, ['site_id', 'status'] as const),
) {}
