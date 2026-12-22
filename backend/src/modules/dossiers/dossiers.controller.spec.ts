import {
  CallHandler,
  ExecutionContext,
  INestApplication,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Observable } from 'rxjs';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PERMISSIONS_KEY } from '../auth/permissions.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RolesGuard } from '../auth/roles.guard';
import { TenantGuard } from '../../shared/guards/tenant.guard';
import { FileInspectionService } from '../../shared/security/file-inspection.service';
import { TenantInterceptor } from '../../shared/tenant/tenant.interceptor';
import { DossiersController } from './dossiers.controller';
import { DossiersService } from './dossiers.service';

describe('DossiersController (http)', () => {
  const employeeId = '11111111-1111-4111-8111-111111111111';
  const contractId = '22222222-2222-4222-8222-222222222222';
  let currentUser: { userId?: string; id?: string } = { userId: 'user-1' };
  let app: INestApplication;

  const dossiersService = {
    getEmployeeContext: jest.fn(),
    getSiteContext: jest.fn(),
    getEmployeePdfAccess: jest.fn(),
    attachEmployeePdf: jest.fn(),
    getSitePdfAccess: jest.fn(),
    attachSitePdf: jest.fn(),
    getEmployeeValidationContext: jest.fn(),
    getSiteValidationContext: jest.fn(),
  };

  beforeEach(() => {
    currentUser = { userId: 'user-1' };
    Object.values(dossiersService).forEach((mockFn) => mockFn.mockReset());
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [DossiersController],
      providers: [
        { provide: DossiersService, useValue: dossiersService },
        { provide: FileInspectionService, useValue: { inspect: jest.fn() } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest<{
            user?: typeof currentUser;
          }>();
          req.user = currentUser;
          return true;
        },
      })
      .overrideGuard(TenantGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .overrideInterceptor(TenantInterceptor)
      .useValue({
        intercept: (
          _context: ExecutionContext,
          next: CallHandler,
        ): Observable<unknown> => next.handle(),
      })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('retorna 410 para o endpoint legado de PDF do dossiê por colaborador', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    await request(httpServer)
      .get(`/dossiers/employee/${employeeId}/pdf`)
      .expect(410)
      .expect(({ body }) => {
        expect((body as { message?: string }).message).toContain(
          'O endpoint legado de PDF do dossiê por colaborador',
        );
      });

    expect(dossiersService.getEmployeePdfAccess).not.toHaveBeenCalled();
    expect(dossiersService.attachEmployeePdf).not.toHaveBeenCalled();
  });

  it('entrega código e token de validação do dossiê do colaborador e da obra', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const siteId = '33333333-3333-4333-8333-333333333333';
    const employeeContext = { documentCode: 'DOS-EMP-1', token: 'token-1' };
    const siteContext = { documentCode: 'DOS-SIT-1', token: 'token-2' };
    dossiersService.getEmployeeValidationContext.mockResolvedValue(
      employeeContext,
    );
    dossiersService.getSiteValidationContext.mockResolvedValue(siteContext);

    await request(httpServer)
      .get(`/dossiers/employee/${employeeId}/validation-context`)
      .expect(200, employeeContext);
    await request(httpServer)
      .get(`/dossiers/site/${siteId}/validation-context`)
      .expect(200, siteContext);

    expect(dossiersService.getEmployeeValidationContext).toHaveBeenCalledWith(
      employeeId,
    );
    expect(dossiersService.getSiteValidationContext).toHaveBeenCalledWith(
      siteId,
    );
  });

  it('exige a permissão de dossiês nas rotas de validação', () => {
    const reflector = new Reflector();
    const handlers = DossiersController.prototype as unknown as Record<
      string,
      () => unknown
    >;
    for (const name of [
      'getEmployeeValidationContext',
      'getSiteValidationContext',
    ]) {
      expect(reflector.get<string[]>(PERMISSIONS_KEY, handlers[name])).toEqual([
        'can_view_dossiers',
      ]);
    }
  });

  it('mantém o legado de contrato bloqueado com 410 e mensagem explícita', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    await request(httpServer)
      .get(`/dossiers/contract/${contractId}/pdf`)
      .expect(410)
      .expect(({ body }) => {
        expect((body as { message?: string }).message).toContain(
          'foi descontinuado',
        );
      });
  });
});
