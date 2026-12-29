import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

class PtPreApprovalRulesDto {
  @IsBoolean()
  blockCriticalRiskWithoutEvidence: boolean;

  @IsBoolean()
  blockWorkerWithoutValidMedicalExam: boolean;

  @IsBoolean()
  blockWorkerWithExpiredBlockingTraining: boolean;

  @IsBoolean()
  requireAtLeastOneExecutante: boolean;
}

class PtPreApprovalWorkerStatusDto {
  @IsUUID()
  userId: string;

  @IsString()
  @MaxLength(200)
  nome: string;

  @IsString()
  @MaxLength(100)
  roleLabel: string;

  @IsBoolean()
  blocked: boolean;

  @IsOptional()
  @IsBoolean()
  unavailable?: boolean;

  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  reasons: string[];
}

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

  @IsOptional()
  @IsBoolean()
  readyForRelease?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  blockers?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  unansweredChecklistItems?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  adverseChecklistItems?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  pendingSignatures?: number;

  @IsOptional()
  @IsBoolean()
  hasRapidRiskBlocker?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PtPreApprovalWorkerStatusDto)
  workerStatuses?: PtPreApprovalWorkerStatusDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  warnings?: string[];

  @ValidateNested()
  @Type(() => PtPreApprovalRulesDto)
  @IsOptional()
  rules?: PtPreApprovalRulesDto;

  @ValidateNested()
  @Type(() => PtPreApprovalChecklistDto)
  @IsOptional()
  checklist?: PtPreApprovalChecklistDto;
}
