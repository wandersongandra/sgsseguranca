import { CreateMachineDto } from './create-machine.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateMachineDto extends EditOf(CreateMachineDto) {}
