import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmailList } from '../../../shared/validators/email-list.validator';

export class DispatchAlertsDto {
  @ApiPropertyOptional({
    description: 'E-mails para envio (separados por vírgula)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  @IsEmailList()
  to?: string;

  @ApiPropertyOptional({ description: 'Incluir envio via WhatsApp' })
  @IsOptional()
  @IsBoolean()
  includeWhatsapp?: boolean;
}
