import { CreateSiteDto } from './create-site.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateSiteDto extends EditOf(CreateSiteDto) {}
