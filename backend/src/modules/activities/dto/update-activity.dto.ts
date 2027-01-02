import { CreateActivityDto } from './create-activity.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateActivityDto extends EditOf(CreateActivityDto) {}
