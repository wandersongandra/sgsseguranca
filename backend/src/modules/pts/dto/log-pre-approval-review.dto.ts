import { IsBoolean, IsIn, IsOptional, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

class PtPreApprovalChecklistDto {
  @IsBoolean()
  reviewedReadiness: boolean;

  @IsBoolean()
  reviewedWorkers: boolean;

  @IsBoolean()
  confirmedRelease: boolean;
}

export class LogPreApprovalReviewDto {
  @IsIn(['preview', 'approval_requested'])
  stage: 'preview' | 'approval_requested';

  @ValidateNested()
  @Type(() => PtPreApprovalChecklistDto)
  @IsOptional()
  checklist?: PtPreApprovalChecklistDto;
}
