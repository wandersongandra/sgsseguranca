import { CreateRdoDto } from './create-rdo.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateRdoDto extends EditOf(CreateRdoDto) {}
