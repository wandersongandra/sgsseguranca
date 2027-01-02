import { CreateCatDto } from './create-cat.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateCatDto extends EditOf(CreateCatDto) {}
