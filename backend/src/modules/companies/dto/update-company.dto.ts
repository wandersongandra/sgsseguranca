import { CreateCompanyDto } from './create-company.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateCompanyDto extends EditOf(CreateCompanyDto) {}
