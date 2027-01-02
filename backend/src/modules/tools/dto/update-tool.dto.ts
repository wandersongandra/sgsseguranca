import { CreateToolDto } from './create-tool.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateToolDto extends EditOf(CreateToolDto) {}
