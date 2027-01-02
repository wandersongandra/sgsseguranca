import { CreateEpiDto } from './create-epi.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateEpiDto extends EditOf(CreateEpiDto) {}
