import { CreateRiskDto } from './create-risk.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateRiskDto extends EditOf(CreateRiskDto) {}
