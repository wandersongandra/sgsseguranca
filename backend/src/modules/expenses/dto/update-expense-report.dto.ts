import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { IsOmittable } from '../../../shared/dto/is-omittable.decorator';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateExpenseReportDto {
  @IsDateString()
  @IsOmittable()
  period_start?: string;

  @IsDateString()
  @IsOmittable()
  period_end?: string;

  @IsUUID()
  @IsOmittable()
  site_id?: string;

  @IsUUID()
  @IsOmittable()
  responsible_id?: string;

  @Transform(trimString)
  @IsString()
  @IsOptional()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsEmpty({
    message:
      'company_id não é permitido no payload. O tenant autenticado define a empresa.',
  })
  company_id?: never;
}
