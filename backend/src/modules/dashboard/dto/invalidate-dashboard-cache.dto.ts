import { IsIn, IsOptional } from 'class-validator';
import {
  DASHBOARD_QUERY_TYPES,
  type DashboardQueryType,
} from '../dashboard-query.types';

export class InvalidateDashboardCacheDto {
  @IsIn(DASHBOARD_QUERY_TYPES)
  @IsOptional()
  queryType?: DashboardQueryType;
}
