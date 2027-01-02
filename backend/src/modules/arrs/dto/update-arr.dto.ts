import { CreateArrDto } from './create-arr.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateArrDto extends EditOf(CreateArrDto) {}
