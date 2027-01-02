import { CreateServiceOrderDto } from './create-service-order.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateServiceOrderDto extends EditOf(CreateServiceOrderDto) {}
