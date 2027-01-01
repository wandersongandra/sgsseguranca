import {
  CallHandler,
  ExecutionContext,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Observable } from 'rxjs';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RolesGuard } from '../auth/roles.guard';
import { TenantGuard } from '../../shared/guards/tenant.guard';
import { TenantInterceptor } from '../../shared/tenant/tenant.interceptor';
import { DidsController } from './dids.controller';
import { DidsService } from './dids.service';

describe('DidsController (http)', () => {
  let app: INestApplication;
  const didId = '11111111-1111-4111-8111-111111111111';

  const didsService = {
    generateFinalPdf: jest.fn(),
    generateDraftPdf: jest.fn(),
  };

  beforeEach(() => {
    didsService.generateFinalPdf.mockReset();
    didsService.generateDraftPdf.mockReset();
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [DidsController],
      providers: [{ provide: DidsService, useValue: didsService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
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
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('gera o PDF final oficial do DID via POST /dids/:id/generate-final-pdf', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    didsService.generateFinalPdf.mockResolvedValue({
      entityId: didId,
      hasFinalPdf: true,
      availability: 'ready',
      degraded: false,
      generated: true,
    });

    const response = await request(httpServer)
      .post(`/dids/${didId}/generate-final-pdf`)
      .expect(201);

    expect(didsService.generateFinalPdf).toHaveBeenCalledWith(didId, {
      userId: undefined,
    });
    expect((response.body as { generated: boolean }).generated).toBe(true);
  });

  it('retorna prévia em rascunho via GET /dids/:id/draft-pdf sem cache', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    didsService.generateDraftPdf.mockResolvedValue({
      buffer: Buffer.from('%PDF-draft'),
      filename: 'DID_RASCUNHO.pdf',
    });

    const response = await request(httpServer)
      .get(`/dids/${didId}/draft-pdf`)
      .expect(200);

    expect(didsService.generateDraftPdf).toHaveBeenCalledWith(didId);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-type']).toContain('application/pdf');
  });

  it('retorna 410 Gone em POST /dids/:id/file apontando para generate-final-pdf', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    const response = await request(httpServer)
      .post(`/dids/${didId}/file`)
      .expect(410);

    expect(
      String((response.body as { message?: string }).message ?? ''),
    ).toContain('generate-final-pdf');
  });
});
