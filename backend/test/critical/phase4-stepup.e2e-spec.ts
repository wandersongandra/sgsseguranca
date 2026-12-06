/* eslint-disable @typescript-eslint/no-unsafe-argument */
import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { NextFunction, Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import {
  SensitiveAction,
  SensitiveActionGuard,
} from '../../src/shared/security/sensitive-action.guard';
import { MFA_STEP_UP_TOKEN_TYPE } from '../../src/modules/auth/mfa.config';
import { SecurityAuditService } from '../../src/shared/security/security-audit.service';
import { REDIS_CLIENT_AUTH } from '../../src/shared/redis/redis.constants';

const MFA_TEST_SECRET = 'm'.repeat(64);
const APPLICATION_TEST_SECRET = 'a'.repeat(64);

@Controller('phase4-test')
class Phase4TestController {
  @Get('export')
  @UseGuards(SensitiveActionGuard)
  @SensitiveAction('user_data_export')
  export() {
    return { ok: true };
  }
}

describe('E2E Fase 4 - step-up MFA', () => {
  let app: INestApplication;
  let redis: { eval: jest.Mock };
  let jwtService: JwtService;

  beforeAll(async () => {
    redis = { eval: jest.fn() };
    jwtService = new JwtService({});

    const moduleRef = await Test.createTestingModule({
      controllers: [Phase4TestController],
      providers: [
        SensitiveActionGuard,
        Reflector,
        {
          provide: REDIS_CLIENT_AUTH,
          useValue: redis,
        },
        {
          provide: JwtService,
          useValue: jwtService,
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'MFA_JWT_SECRET') return MFA_TEST_SECRET;
              if (key === 'JWT_SECRET') return APPLICATION_TEST_SECRET;
              return undefined;
            }),
          },
        },
        {
          provide: SecurityAuditService,
          useValue: {
            stepUpFailed: jest.fn(),
            stepUpVerified: jest.fn(),
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      const requestWithUser = req as Request & {
        user?: { userId: string; jti: string };
      };
      requestWithUser.user = {
        userId: 'user-1',
        jti: 'access-jti-1',
      };
      next();
    });
    await app.init();
  });

  beforeEach(() => {
    redis.eval.mockReset();
  });

  afterAll(async () => {
    await app.close();
  });

  it('retorna 403 quando step-up está ausente', async () => {
    const response = await request(app.getHttpServer()).get(
      '/phase4-test/export',
    );
    expect(response.status).toBe(403);
  });

  it.each([
    ['access token', 'access'],
    ['refresh token', 'refresh'],
    ['MFA challenge token', 'mfa_challenge'],
    ['token sem tipo', undefined],
  ])('rejeita %s em ação sensível', async (_label, tokenType) => {
    const token = await jwtService.signAsync(
      {
        sub: 'user-1',
        ...(tokenType ? { token_type: tokenType } : {}),
        purpose: 'step_up',
        reason: 'user_data_export',
        jti: 'stepup-jti-invalid',
      },
      { secret: MFA_TEST_SECRET, expiresIn: '5m' },
    );

    const response = await request(app.getHttpServer())
      .get('/phase4-test/export')
      .set('X-Step-Up-Token', token);

    expect(response.status).toBe(403);
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it('rejeita token step-up assinado com o segredo da aplicação', async () => {
    const token = await jwtService.signAsync(
      {
        sub: 'user-1',
        token_type: MFA_STEP_UP_TOKEN_TYPE,
        purpose: 'step_up',
        reason: 'user_data_export',
        jti: 'stepup-jti-wrong-secret',
      },
      { secret: APPLICATION_TEST_SECRET, expiresIn: '5m' },
    );

    const response = await request(app.getHttpServer())
      .get('/phase4-test/export')
      .set('X-Step-Up-Token', token);

    expect(response.status).toBe(403);
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it('rejeita token step-up expirado', async () => {
    const token = await jwtService.signAsync(
      {
        sub: 'user-1',
        token_type: MFA_STEP_UP_TOKEN_TYPE,
        purpose: 'step_up',
        reason: 'user_data_export',
        jti: 'stepup-jti-expired',
      },
      { secret: MFA_TEST_SECRET, expiresIn: -1 },
    );

    const response = await request(app.getHttpServer())
      .get('/phase4-test/export')
      .set('X-Step-Up-Token', token);

    expect(response.status).toBe(403);
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it('libera ação quando token é válido e single-use', async () => {
    const token = await jwtService.signAsync(
      {
        sub: 'user-1',
        token_type: MFA_STEP_UP_TOKEN_TYPE,
        purpose: 'step_up',
        reason: 'user_data_export',
        jti: 'stepup-jti-1',
      },
      { secret: MFA_TEST_SECRET, expiresIn: '5m' },
    );
    redis.eval.mockResolvedValue(
      JSON.stringify({
        userId: 'user-1',
        reason: 'user_data_export',
        accessJti: 'access-jti-1',
        method: 'totp',
      }),
    );

    const response = await request(app.getHttpServer())
      .get('/phase4-test/export')
      .set('X-Step-Up-Token', token);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });
});
