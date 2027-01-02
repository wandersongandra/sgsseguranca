import { CreateMedicalExamDto } from './create-medical-exam.dto';
import { EditOf } from '../../../shared/dto/edit-of';

export class UpdateMedicalExamDto extends EditOf(CreateMedicalExamDto) {}
