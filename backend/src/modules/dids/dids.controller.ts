import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  GoneException,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';
import { Authorize } from '../auth/authorize.decorator';
import { Role } from '../auth/enums/roles.enum';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { TenantThrottle } from '../../shared/decorators/tenant-throttle.decorator';
import { TenantGuard } from '../../shared/guards/tenant.guard';
import { TenantInterceptor } from '../../shared/tenant/tenant.interceptor';
import { CreateDidDto } from './dto/create-did.dto';
import { FindDidsQueryDto } from './dto/find-dids-query.dto';
import { ListDidPeopleQueryDto } from './dto/list-did-people-query.dto';
import { UpdateDidDto } from './dto/update-did.dto';
import { DidsService } from './dids.service';
import { DidStatus } from './entities/did.entity';

const parseTenantThrottle = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const resolveHourlyTenantThrottle = (
  hourlyValue: string | undefined,
  perMinuteValue: number,
) => {
  const parsed = Number(hourlyValue);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return perMinuteValue * 60;
};

const DID_CREATE_TENANT_THROTTLE_LIMIT = parseTenantThrottle(
  process.env.DID_CREATE_TENANT_THROTTLE_LIMIT,
  120,
);
const DID_CREATE_TENANT_THROTTLE_HOUR_LIMIT = resolveHourlyTenantThrottle(
  process.env.DID_CREATE_TENANT_THROTTLE_HOUR_LIMIT,
  DID_CREATE_TENANT_THROTTLE_LIMIT,
);

const DID_STATUS_TENANT_THROTTLE_LIMIT = parseTenantThrottle(
  process.env.DID_STATUS_TENANT_THROTTLE_LIMIT,
  120,
);
const DID_STATUS_TENANT_THROTTLE_HOUR_LIMIT = resolveHourlyTenantThrottle(
  process.env.DID_STATUS_TENANT_THROTTLE_HOUR_LIMIT,
  DID_STATUS_TENANT_THROTTLE_LIMIT,
);

const DID_UPLOAD_TENANT_THROTTLE_LIMIT = parseTenantThrottle(
  process.env.DID_UPLOAD_TENANT_THROTTLE_LIMIT,
  60,
);
const DID_UPLOAD_TENANT_THROTTLE_HOUR_LIMIT = resolveHourlyTenantThrottle(
  process.env.DID_UPLOAD_TENANT_THROTTLE_HOUR_LIMIT,
  DID_UPLOAD_TENANT_THROTTLE_LIMIT,
);

const DID_UPDATE_TENANT_THROTTLE_LIMIT = parseTenantThrottle(
  process.env.DID_UPDATE_TENANT_THROTTLE_LIMIT,
  120,
);
const DID_UPDATE_TENANT_THROTTLE_HOUR_LIMIT = resolveHourlyTenantThrottle(
  process.env.DID_UPDATE_TENANT_THROTTLE_HOUR_LIMIT,
  DID_UPDATE_TENANT_THROTTLE_LIMIT,
);

@Controller('dids')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@UseInterceptors(TenantInterceptor)
@Roles(
  Role.ADMIN_GERAL,
  Role.ADMIN_EMPRESA,
  Role.TST,
  Role.SUPERVISOR,
  Role.COLABORADOR,
  Role.TRABALHADOR,
)
export class DidsController {
  constructor(private readonly didsService: DidsService) {}

  private getRequestUserId(
    req: Request & {
      user?: { id?: string; userId?: string; sub?: string };
    },
  ): string | undefined {
    return req.user?.userId ?? req.user?.id ?? req.user?.sub;
  }

  @Post()
  @Roles(
    Role.ADMIN_GERAL,
    Role.ADMIN_EMPRESA,
    Role.TST,
    Role.SUPERVISOR,
    Role.COLABORADOR,
  )
  @Authorize('can_manage_dids')
  @TenantThrottle({
    requestsPerMinute: DID_CREATE_TENANT_THROTTLE_LIMIT,
    requestsPerHour: DID_CREATE_TENANT_THROTTLE_HOUR_LIMIT,
  })
  create(@Body() createDidDto: CreateDidDto) {
    return this.didsService.create(createDidDto);
  }

  @Get()
  @Authorize('can_view_dids')
  findAll(@Query() query: FindDidsQueryDto) {
    return this.didsService.findPaginated(query);
  }

  @Get('people')
  @Authorize('can_view_dids')
  listPeople(@Query() query: ListDidPeopleQueryDto) {
    return this.didsService.listPeople({
      page: query.page ?? 1,
      limit: query.limit ?? 20,
      siteId: query.site_id,
    });
  }

  @Get(':id')
  @Authorize('can_view_dids')
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.didsService.findOne(id);
  }

  @Get(':id/pdf')
  @Authorize('can_view_dids')
  getPdfAccess(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.didsService.getPdfAccess(id);
  }

  /** Prévia em rascunho gerada pelo servidor (sem gravação nem QR oficial). */
  @Get(':id/draft-pdf')
  @Authorize('can_view_dids')
  @Header('Cache-Control', 'no-store')
  async getDraftPdf(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<StreamableFile> {
    const { buffer, filename } = await this.didsService.generateDraftPdf(id);
    const safeFilename = filename.replace(/["\\\r\n]/g, '_');
    return new StreamableFile(buffer, {
      disposition: `inline; filename="${safeFilename}"`,
      type: 'application/pdf',
    });
  }

  @Get(':id/validation-context')
  @Authorize('can_view_dids')
  getValidationContext(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.didsService.getValidationContext(id);
  }

  @Post(':id/generate-final-pdf')
  @Roles(
    Role.ADMIN_GERAL,
    Role.ADMIN_EMPRESA,
    Role.TST,
    Role.SUPERVISOR,
    Role.COLABORADOR,
  )
  @Authorize('can_manage_dids')
  @TenantThrottle({
    requestsPerMinute: DID_UPLOAD_TENANT_THROTTLE_LIMIT,
    requestsPerHour: DID_UPLOAD_TENANT_THROTTLE_HOUR_LIMIT,
  })
  generateFinalPdf(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req()
    req: Request & {
      user?: { id?: string; userId?: string; sub?: string };
    },
  ) {
    return this.didsService.generateFinalPdf(id, {
      userId: this.getRequestUserId(req),
    });
  }

  @Post(':id/file')
  @Roles(
    Role.ADMIN_GERAL,
    Role.ADMIN_EMPRESA,
    Role.TST,
    Role.SUPERVISOR,
    Role.COLABORADOR,
  )
  @Authorize('can_manage_dids')
  attachFile(): never {
    throw new GoneException(
      'O upload de PDF final pelo navegador foi descontinuado. Use POST /dids/:id/generate-final-pdf para emitir o PDF oficial do DID no servidor.',
    );
  }

  @Patch(':id/status')
  @Roles(
    Role.ADMIN_GERAL,
    Role.ADMIN_EMPRESA,
    Role.TST,
    Role.SUPERVISOR,
    Role.COLABORADOR,
  )
  @Authorize('can_manage_dids')
  @TenantThrottle({
    requestsPerMinute: DID_STATUS_TENANT_THROTTLE_LIMIT,
    requestsPerHour: DID_STATUS_TENANT_THROTTLE_HOUR_LIMIT,
  })
  updateStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body('status') status: DidStatus,
  ) {
    if (!Object.values(DidStatus).includes(status)) {
      throw new BadRequestException(`Status inválido: ${status}`);
    }

    return this.didsService.updateStatus(id, status);
  }

  @Patch(':id')
  @Roles(
    Role.ADMIN_GERAL,
    Role.ADMIN_EMPRESA,
    Role.TST,
    Role.SUPERVISOR,
    Role.COLABORADOR,
  )
  @Authorize('can_manage_dids')
  @TenantThrottle({
    requestsPerMinute: DID_UPDATE_TENANT_THROTTLE_LIMIT,
    requestsPerHour: DID_UPDATE_TENANT_THROTTLE_HOUR_LIMIT,
  })
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() updateDidDto: UpdateDidDto,
  ) {
    return this.didsService.update(id, updateDidDto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN_GERAL, Role.ADMIN_EMPRESA, Role.TST, Role.SUPERVISOR)
  @Authorize('can_manage_dids')
  remove(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.didsService.remove(id);
  }
}
