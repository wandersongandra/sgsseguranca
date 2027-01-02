import { CreateDidDto } from './create-did.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateDidDto extends EditOf(CreateDidDto) {}
