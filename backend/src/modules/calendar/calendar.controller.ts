import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Authorize } from '../auth/authorize.decorator';
import { Role } from '../auth/enums/roles.enum';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { TenantGuard } from '../../shared/guards/tenant.guard';
import { CalendarService } from './calendar.service';
import { CalendarEventsQueryDto } from './dto/calendar-events-query.dto';
import { getBrazilDateKey } from '../../shared/utils/document-calendar.util';

@Controller('calendar')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class CalendarController {
  constructor(private readonly calendarService: CalendarService) {}

  @Get('events')
  @Roles(Role.ADMIN_GERAL, Role.ADMIN_EMPRESA, Role.TST)
  @Authorize('can_view_calendar')
  async getEvents(
    @Query() query: CalendarEventsQueryDto,
    @Req()
    req: Request & {
      user?: {
        permissions?: string[];
      };
    },
  ) {
    const [currentYear, currentMonth] = getBrazilDateKey()
      .split('-')
      .map(Number);
    const y = query.year ?? currentYear;
    const m = query.month ?? currentMonth;
    const events = await this.calendarService.getEvents(
      y,
      m,
      req.user?.permissions ?? [],
    );
    return { data: events, year: y, month: m };
  }
}
