import { CreateUserDto } from './create-user.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateUserDto extends EditOf(CreateUserDto) {}
