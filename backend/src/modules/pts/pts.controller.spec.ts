import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Observable } from 'rxjs';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PERMISSIONS_KEY } from '../auth/permissions.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RolesGuard } from '../auth/roles.guard';
import { TenantGuard } from '../../shared/guards/tenant.guard';
import { REQUEST_TIMEOUT_KEY } from '../../shared/interceptors/timeout.interceptor';
import { TenantThrottle } from '../../shared/decorators/tenant-throttle.decorator';
import { TENANT_THROTTLE_KEY } from '../../shared/decorators/tenant-throttle.decorator';
import { USER_THROTTLE_KEY } from '../../shared/decorators/user-throttle.decorator';
import { TenantInterceptor } from '../../shared/tenant/tenant.interceptor';
import { PdfRateLimitService } from '../auth/services/pdf-rate-limit.service';
import { FileInspectionService } from '../../shared/security/file-inspection.service';
import { PtsController } from './pts.controller';
import { PtsService } from './pts.service';

jest.setTimeout(15000);

describe('PtsController (http)', () => {
  const ptId = '11111111-1111-4111-8111-111111111111';
  let currentUser: { userId?: string; id?: string } = { userId: 'user-1' };
  let app: INestApplication;

  const ptsService = {
    attachPdf: jest.fn(),
    generateFinalPdf: jest.fn(),
    generateDraftPdf: jest.fn(),
    listStoredFiles: jest.fn(),
    getWeeklyBundle: jest.fn(),
    findOne: jest.fn(),
    getPdfAccess: jest.fn(),
    replaceSignatures: jest.fn(),
    createSignature: jest.fn(),
  };
  const pdfRateLimitService = {
    checkDownloadLimit: jest.fn(),
  };

  beforeEach(() => {
    currentUser = { userId: 'user-1' };
    ptsService.attachPdf.mockReset();
    ptsService.generateFinalPdf.mockReset();
    ptsService.generateDraftPdf.mockReset();
    ptsService.listStoredFiles.mockReset();
    ptsService.getWeeklyBundle.mockReset();
    ptsService.findOne.mockReset();
    ptsService.getPdfAccess.mockReset();
    ptsService.replaceSignatures.mockReset();
    ptsService.createSignature.mockReset();
    pdfRateLimitService.checkDownloadLimit.mockReset();
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PtsController],
      providers: [
        {
          provide: PtsService,
          useValue: ptsService,
        },
        {
          provide: PdfRateLimitService,
          useValue: pdfRateLimitService,
        },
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

  it('retorna 410 Gone no endpoint legado de upload /pts/:id/file', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    await request(httpServer)
      .post(`/pts/${ptId}/file`)
      .attach('file', Buffer.from('%PDF-1.4 test'), {
        filename: 'pt-final.pdf',
        contentType: 'application/pdf',
      })
      .expect(410)
      .expect(({ body }) => {
        const payload = body as { message?: string };
        expect(payload.message).toBe(
          'O anexo manual de PDF final da PT foi descontinuado. Gere o PDF final oficial pelo endpoint /pts/:id/generate-final-pdf.',
        );
      });

    expect(ptsService.attachPdf).not.toHaveBeenCalled();
  });

  it('encaminha userId explícito para gerar o PDF final oficial da PT', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    ptsService.generateFinalPdf.mockResolvedValue({
      entityId: ptId,
      generated: true,
      hasFinalPdf: true,
      availability: 'ready',
      message: 'PDF final disponível.',
      fileKey: 'documents/company-1/pts/sites/site-1/pt-1/pt-final.pdf',
      folderPath: 'documents/company-1/pts/sites/site-1/pt-1',
      originalName: 'pt-final.pdf',
      url: 'https://storage.example/pt-final.pdf',
    });

    await request(httpServer)
      .post(`/pts/${ptId}/generate-final-pdf`)
      .expect(201)
      .expect(({ body }) => {
        const payload = body as { generated?: boolean; hasFinalPdf?: boolean };
        expect(payload.generated).toBe(true);
        expect(payload.hasFinalPdf).toBe(true);
      });

    expect(ptsService.generateFinalPdf).toHaveBeenCalledWith(ptId, 'user-1');
  });

  it('usa req.user.id como fallback explícito em /pts/:id/generate-final-pdf', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    currentUser = { id: 'legacy-user-1' };
    ptsService.generateFinalPdf.mockResolvedValue({
      entityId: ptId,
      generated: false,
      hasFinalPdf: true,
      availability: 'ready',
      message: 'PDF final disponível.',
      fileKey: 'documents/company-1/pts/sites/site-1/pt-1/pt-final.pdf',
      folderPath: 'documents/company-1/pts/sites/site-1/pt-1',
      originalName: 'pt-final.pdf',
      url: 'https://storage.example/pt-final.pdf',
    });

    await request(httpServer)
      .post(`/pts/${ptId}/generate-final-pdf`)
      .expect(201);

    expect(ptsService.generateFinalPdf).toHaveBeenCalledWith(
      ptId,
      'legacy-user-1',
    );
  });

  it('retorna 400 quando a PT ainda nao esta aprovada para geracao do PDF final', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    ptsService.generateFinalPdf.mockRejectedValue(
      new BadRequestException(
        'A PT precisa estar aprovada, encerrada ou expirada antes da emissão do PDF final.',
      ),
    );

    await request(httpServer)
      .post(`/pts/${ptId}/generate-final-pdf`)
      .expect(400)
      .expect(({ body }) => {
        const payload = body as { message?: string };
        expect(payload.message).toBe(
          'A PT precisa estar aprovada, encerrada ou expirada antes da emissão do PDF final.',
        );
      });

    expect(ptsService.generateFinalPdf).toHaveBeenCalledWith(ptId, 'user-1');
  });

  it('configura timeout, throttle e permissões em generate-final-pdf e draft-pdf', () => {
    const generateHandler = Object.getOwnPropertyDescriptor(
      PtsController.prototype,
      'generateFinalPdf',
    )?.value as object;
    const draftHandler = Object.getOwnPropertyDescriptor(
      PtsController.prototype,
      'getDraftPdf',
    )?.value as object;

    const getThrottleRpm = (target: object, key: string) =>
      (
        Reflect.getMetadata(key, target) as
          { requestsPerMinute?: unknown } | undefined
      )?.requestsPerMinute;

    expect(Reflect.getMetadata(REQUEST_TIMEOUT_KEY, generateHandler)).toBe(
      180000,
    );
    expect(Reflect.getMetadata(PERMISSIONS_KEY, generateHandler)).toEqual([
      'can_manage_pt',
    ]);
    expect(typeof getThrottleRpm(generateHandler, USER_THROTTLE_KEY)).toBe(
      'number',
    );
    expect(typeof getThrottleRpm(generateHandler, TENANT_THROTTLE_KEY)).toBe(
      'number',
    );

    expect(Reflect.getMetadata(REQUEST_TIMEOUT_KEY, draftHandler)).toBe(180000);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, draftHandler)).toEqual([
      'can_view_pt',
    ]);
    expect(typeof getThrottleRpm(draftHandler, USER_THROTTLE_KEY)).toBe(
      'number',
    );
    expect(typeof getThrottleRpm(draftHandler, TENANT_THROTTLE_KEY)).toBe(
      'number',
    );
    void TenantThrottle;
  });

  it('retorna a prévia de rascunho da PT como application/pdf e consome rate limit de leitura', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    ptsService.generateDraftPdf.mockResolvedValue({
      buffer: Buffer.from('%PDF-1.4 draft preview'),
      filename: 'PT_PT-001_10-07-2026.pdf',
    });

    const response = await request(httpServer)
      .get(`/pts/${ptId}/draft-pdf`)
      .expect(200);

    expect(response.headers['content-type']).toContain('application/pdf');
    expect(response.headers['content-disposition']).toContain(
      'PT_PT-001_10-07-2026.pdf',
    );
    expect(Buffer.from(response.body as Buffer).toString('latin1')).toContain(
      '%PDF-1.4 draft preview',
    );
    expect(pdfRateLimitService.checkDownloadLimit).toHaveBeenCalledWith(
      'user-1',
      expect.any(String),
    );
    expect(ptsService.generateDraftPdf).toHaveBeenCalledWith(ptId);
  });

  it('nao consome o rate limit ao abrir os dados da PT', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    ptsService.findOne.mockResolvedValue({
      id: ptId,
      numero: 'PT-001',
    });

    await request(httpServer).get(`/pts/${ptId}`).expect(200);

    expect(pdfRateLimitService.checkDownloadLimit).not.toHaveBeenCalled();
    expect(ptsService.findOne).toHaveBeenCalledWith(ptId);
  });

  it('consome o rate limit ao solicitar o acesso ao PDF final', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    ptsService.getPdfAccess.mockResolvedValue({
      entityId: ptId,
      fileKey: 'documents/company-1/pts/pt-1/pt-final.pdf',
      folderPath: 'pts/company-1',
      originalName: 'pt-final.pdf',
      url: 'https://storage.example/pt-final.pdf',
    });

    await request(httpServer)
      .get(`/pts/${ptId}/pdf`)
      .expect(200)
      .expect(({ body }) => {
        const payload = body as { url?: string };
        expect(payload.url).toBe('https://storage.example/pt-final.pdf');
      });

    expect(pdfRateLimitService.checkDownloadLimit).toHaveBeenCalledWith(
      'user-1',
      expect.any(String),
    );
    expect(ptsService.getPdfAccess).toHaveBeenCalledWith(ptId);
  });

  it('ignora company_id do client na listagem de arquivos da PT', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    ptsService.listStoredFiles.mockResolvedValue([]);

    await request(httpServer)
      .get('/pts/files/list')
      .query({
        company_id: 'tenant-forjado',
        year: '2026',
        week: '17',
      })
      .expect(200);

    expect(ptsService.listStoredFiles).toHaveBeenCalledWith({
      year: 2026,
      week: 17,
    });
  });

  it('rejeita filtros de ano e semana inválidos nas rotas de arquivos', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    await request(httpServer)
      .get('/pts/files/list')
      .query({ year: 'abc', week: '99' })
      .expect(400);

    expect(ptsService.listStoredFiles).not.toHaveBeenCalled();
  });

  it('rejeita semana ISO fora do intervalo permitido', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];

    await request(httpServer)
      .get('/pts/files/list')
      .query({ year: '2026', week: '99' })
      .expect(400);

    expect(ptsService.listStoredFiles).not.toHaveBeenCalled();
  });

  it('ignora company_id do client no bundle semanal da PT', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    ptsService.getWeeklyBundle.mockResolvedValue({
      buffer: Buffer.from('pt bundle'),
      fileName: 'pt-bundle.pdf',
    });

    await request(httpServer)
      .get('/pts/files/weekly-bundle')
      .query({
        company_id: 'tenant-forjado',
        year: '2026',
        week: '17',
      })
      .expect(200);

    expect(ptsService.getWeeklyBundle).toHaveBeenCalledWith({
      year: 2026,
      week: 17,
    });
  });

  it('encaminha a substituição atômica de assinaturas com o usuário autenticado', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    ptsService.replaceSignatures.mockResolvedValue({
      entityId: ptId,
      replaced: 1,
    });

    await request(httpServer)
      .put(`/pts/${ptId}/signatures`)
      .send({
        signatures: [
          {
            user_id: '22222222-2222-4222-8222-222222222222',
            signature_data: 'data:image/png;base64,signature',
            type: 'drawn',
          },
        ],
      })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual({ entityId: ptId, replaced: 1 });
      });

    expect(ptsService.replaceSignatures).toHaveBeenCalledWith(
      ptId,
      expect.objectContaining({ signatures: expect.any(Array) as unknown }),
      'user-1',
    );
  });

  it('encaminha assinatura avulsa pela rota PT com o usuário autenticado', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    ptsService.createSignature.mockResolvedValue({
      entityId: ptId,
      created: true,
    });

    await request(httpServer)
      .post(`/pts/${ptId}/signatures`)
      .send({
        signature_data: 'data:image/png;base64,signature',
        type: 'drawn',
      })
      .expect(201)
      .expect(({ body }) => {
        expect(body).toEqual({ entityId: ptId, created: true });
      });

    expect(ptsService.createSignature).toHaveBeenCalledWith(
      ptId,
      expect.objectContaining({
        signature_data: 'data:image/png;base64,signature',
        type: 'drawn',
      }),
      'user-1',
    );
  });
});
