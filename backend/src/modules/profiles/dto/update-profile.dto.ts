import { CreateProfileDto } from './create-profile.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateProfileDto extends EditOf(CreateProfileDto) {}
