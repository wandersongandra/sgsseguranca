import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Request,
  Query,
  UnauthorizedException,
  ParseUUIDPipe,
  StreamableFile,
  Header,
  GoneException,
} from '@nestjs/common';
import type { Request as ExpressRequest } from 'express';
import { AuditsService } from './audits.service';
import { AuditFilesQueryDto } from './dto/audit-files-query.dto';
import { CreateAuditDto, UpdateAuditDto } from './dto/create-audit.dto';
import { FindAuditsQueryDto } from './dto/find-audits-query.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../../shared/guards/tenant.guard';
import { TenantService } from '../../shared/tenant/tenant.service';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { Role } from '../auth/enums/roles.enum';
import { Authorize } from '../auth/authorize.decorator';
import { AuditAction as ForensicAuditAction } from '../../shared/decorators/audit-action.decorator';
import { PdfRequestTimeout } from '../../shared/decorators/pdf-request-timeout.decorator';

@Controller('audits')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class AuditsController {
  private getRequestUserId(
    req: ExpressRequest & {
      user?: { id?: string; userId?: string; sub?: string };
    },
  ): string | undefined {
    return req.user?.userId ?? req.user?.id ?? req.user?.sub;
  }

  constructor(
    private readonly auditsService: AuditsService,
    private readonly tenantService: TenantService,
  ) {}

  private getTenantIdOrThrow(): string {
    const tenantId = this.tenantService.getTenantId();
    if (!tenantId) {
      throw new UnauthorizedException(
        'Contexto de empresa não identificado. Faça login novamente ou selecione uma empresa.',
      );
    }
    return tenantId;
  }

  @Post()
  @Roles(Role.ADMIN_GERAL, Role.ADMIN_EMPRESA, Role.TST, Role.SUPERVISOR)
  @Authorize('can_manage_audits')
  create(@Body() createAuditDto: CreateAuditDto) {
    return this.auditsService.create(createAuditDto, this.getTenantIdOrThrow());
  }

  @Get()
  @Authorize('can_view_audits')
  findAll(@Query() query: FindAuditsQueryDto) {
    return this.auditsService.findPaginated(query, this.getTenantIdOrThrow());
  }

  @Get('files/list')
  @Authorize('can_view_audits')
  listStoredFiles(@Query() query: AuditFilesQueryDto) {
    return this.auditsService.listStoredFiles({
      companyId: this.getTenantIdOrThrow(),
      year: query.year,
      week: query.week,
    });
  }

  @Get('files/weekly-bundle')
  @Authorize('can_view_audits')
  @PdfRequestTimeout()
  async getWeeklyBundle(
    @Query() query: AuditFilesQueryDto,
  ): Promise<StreamableFile> {
    const { buffer, fileName } = await this.auditsService.getWeeklyBundle({
      companyId: this.getTenantIdOrThrow(),
      year: query.year,
      week: query.week,
    });

    return new StreamableFile(buffer, {
      disposition: `attachment; filename="${fileName}"`,
      type: 'application/pdf',
    });
  }

  @Get(':id')
  @Authorize('can_view_audits')
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.auditsService.findOne(id, this.getTenantIdOrThrow());
  }

  @Get(':id/pdf')
  @Authorize('can_view_audits')
  getPdfAccess(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.auditsService.getPdfAccess(id, this.getTenantIdOrThrow());
  }

  @Get(':id/validation-context')
  @Authorize('can_view_audits')
  getValidationContext(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.auditsService.getValidationContext(
      id,
      this.getTenantIdOrThrow(),
    );
  }

  @Post(':id/generate-final-pdf')
  @Roles(Role.ADMIN_GERAL, Role.ADMIN_EMPRESA, Role.TST, Role.SUPERVISOR)
  @Authorize('can_manage_audits')
  @PdfRequestTimeout()
  generateFinalPdf(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Request()
    req: ExpressRequest & {
      user?: { id?: string; userId?: string; sub?: string };
    },
  ) {
    return this.auditsService.generateFinalPdf(
      id,
      this.getTenantIdOrThrow(),
      this.getRequestUserId(req),
    );
  }

  @Get(':id/draft-pdf')
  @Authorize('can_view_audits')
  @PdfRequestTimeout()
  @Header('Cache-Control', 'no-store')
  async getDraftPdf(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<StreamableFile> {
    const { buffer, filename } = await this.auditsService.generateDraftPdf(
      id,
      this.getTenantIdOrThrow(),
    );
    return new StreamableFile(buffer, {
      disposition: `inline; filename="${filename}"`,
      type: 'application/pdf',
    });
  }

  @Post(':id/file')
  @Roles(Role.ADMIN_GERAL, Role.ADMIN_EMPRESA, Role.TST, Role.SUPERVISOR)
  @Authorize('can_manage_audits')
  attachFile(): never {
    throw new GoneException(
      'O upload de PDF final da auditoria pelo navegador foi desativado. Utilize POST /audits/:id/generate-final-pdf para emitir o documento oficial no servidor.',
    );
  }

  @Patch(':id')
  @Roles(Role.ADMIN_GERAL, Role.ADMIN_EMPRESA, Role.TST, Role.SUPERVISOR)
  @Authorize('can_manage_audits')
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() updateAuditDto: UpdateAuditDto,
  ) {
    return this.auditsService.update(
      id,
      updateAuditDto,
      this.getTenantIdOrThrow(),
    );
  }

  @Delete(':id')
  @Roles(Role.ADMIN_GERAL, Role.ADMIN_EMPRESA, Role.TST)
  @Authorize('can_manage_audits')
  @ForensicAuditAction('delete', 'audit')
  remove(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.auditsService.remove(id, this.getTenantIdOrThrow());
  }
}
