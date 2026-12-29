import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  Max,
  Min,
} from 'class-validator';

export class UpdatePtApprovalRulesDto {
  @IsBoolean()
  @IsOptional()
  blockCriticalRiskWithoutEvidence?: boolean;

  // NOTE: blockWorkerWithoutValidMedicalExam is intentionally absent — the
  // service normalizes it to false for PTs comuns; PETs sempre exigem ASO apto.

  @IsBoolean()
  @IsOptional()
  blockWorkerWithExpiredBlockingTraining?: boolean;

  @IsBoolean()
  @IsOptional()
  requireAtLeastOneExecutante?: boolean;

  // SGS-PT-BR-003: NR-33 compliance rules — opt-in apenas para PTs sem Espaço Confinado
  // (em PETs são sempre obrigatórias e não desativáveis).
  @IsBoolean()
  @IsOptional()
  blockConfinedSpaceWithoutAtmosphericReadings?: boolean;

  @IsBoolean()
  @IsOptional()
  blockConfinedSpaceWithoutWatch?: boolean;

  @IsBoolean()
  @IsOptional()
  blockConfinedSpaceWithoutRescuePlan?: boolean;

  @IsBoolean()
  @IsOptional()
  blockWithoutBeforeEvidence?: boolean;

  @IsInt()
  @Min(1)
  @Max(24)
  @IsOptional()
  petJornadaHoras?: number;

  @IsInt()
  @Min(1)
  @Max(1440)
  @IsOptional()
  petValidadeMedicaoInicialMinutos?: number;

  @IsNumber()
  @IsOptional()
  petO2MinPercent?: number;

  @IsNumber()
  @IsOptional()
  petO2MaxPercent?: number;

  @IsNumber()
  @IsOptional()
  petMaxLelPercent?: number;

  @IsNumber()
  @IsOptional()
  petMaxCoPpm?: number;

  @IsNumber()
  @IsOptional()
  petMaxH2sPpm?: number;
}
