import {
  ExecutionContext,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AppController } from './app.controller';
import { RbacService } from './modules/rbac/rbac.service';
import { Role } from './modules/auth/enums/roles.enum';
import { ROLES_KEY } from './modules/auth/roles.decorator';
import { RolesGuard } from './modules/auth/roles.guard';
import { IS_PUBLIC_KEY } from './shared/decorators/public.decorator';
import { TENANT_OPTIONAL_KEY } from './shared/decorators/tenant-optional.decorator';
import { RedisService } from './shared/redis/redis.service';

type RedisClientMock = {
  ping: jest.Mock<Promise<string>, []>;
};

type DataSourceMock = {
  isInitialized: boolean;
  query: jest.Mock<Promise<Array<Record<string, unknown>>>, [string]>;
  showMigrations: jest.Mock<Promise<boolean>, []>;
};

describe('AppController', () => {
  let appController: AppController;
  let dataSource: DataSourceMock;
  let redisClient: RedisClientMock;
  let configService: { get: jest.Mock<string, [string, string?]> };

  beforeEach(async () => {
    dataSource = {
      isInitialized: true,
      query: jest
        .fn<Promise<Array<Record<string, unknown>>>, [string]>()
        .mockResolvedValue([{ '?column?': 1 }]),
      showMigrations: jest.fn<Promise<boolean>, []>().mockResolvedValue(false),
    };

    redisClient = {
      ping: jest.fn<Promise<string>, []>().mockResolvedValue('PONG'),
    };

    configService = {
      get: jest.fn((key: string, defaultValue?: string) => {
        if (key === 'NODE_ENV') return 'production';
        if (key === 'REDIS_DISABLED') return 'true';
        if (key === 'REQUIRE_NO_PENDING_MIGRATIONS') return 'false';
        return defaultValue ?? '';
      }),
    };

    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        { provide: ConfigService, useValue: configService },
        { provide: DataSource, useValue: dataSource },
        {
          provide: RbacService,
          useValue: {
            getUserAccess: jest
              .fn()
              .mockResolvedValue({ roles: [], permissions: [] }),
          },
        },
        {
          provide: RedisService,
          useValue: {
            getClient: () =>
              redisClient as unknown as ReturnType<RedisService['getClient']>,
          } satisfies Pick<RedisService, 'getClient'>,
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  it('deve retornar health/public simples sem depender de infraestrutura', () => {
    const result = appController.publicHealthCheck();

    expect(result.status).toBe('ok');
  });

  it('deve expor apenas metadata de build allowlisted no health de versão', () => {
    configService.get.mockImplementation(
      (key: string, defaultValue?: string) => {
        if (key === 'APP_COMMIT_SHA') return 'release-sha';
        if (key === 'APP_VERSION') return '2026.09.01';
        if (key === 'BUILD_ID') return 'build-42';
        return defaultValue ?? '';
      },
    );

    expect(appController.runtimeVersion()).toEqual({
      runtime: 'backend',
      commit: 'release-sha',
      version: '2026.09.01',
      buildId: 'build-42',
    });
  });

  it('restringe health/version a SUPER_ADMIN autenticado', async () => {
    const reflector = new Reflector();
    const handler = Object.getOwnPropertyDescriptor(
      AppController.prototype,
      'runtimeVersion',
    )?.value as () => unknown;
    if (!handler) {
      throw new Error('health/version não está declarado no controller');
    }
    const targets = [handler, AppController];
    const guard = new RolesGuard(reflector, {
      getUserAccess: jest
        .fn()
        .mockResolvedValue({ roles: [], permissions: [] }),
    } as unknown as RbacService);
    const createContext = (user: Record<string, unknown>) =>
      ({
        getHandler: () => handler,
        getClass: () => AppController,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      }) as unknown as ExecutionContext;

    expect(reflector.getAllAndOverride(IS_PUBLIC_KEY, targets)).toBeUndefined();
    expect(reflector.getAllAndOverride(ROLES_KEY, targets)).toEqual([
      Role.SUPER_ADMIN,
    ]);
    expect(reflector.getAllAndOverride(TENANT_OPTIONAL_KEY, targets)).toBe(
      true,
    );
    expect(reflector.getAllAndMerge(GUARDS_METADATA, targets)).toContain(
      RolesGuard,
    );
    await expect(
      guard.canActivate(
        createContext({
          userId: 'user-1',
          profile: { nome: Role.SUPER_ADMIN },
        }),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        createContext({
          userId: 'user-2',
          profile: { nome: Role.ADMIN_GERAL },
        }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('deve retornar readiness ok quando banco estiver de pé e redis estiver desabilitado', async () => {
    const result = await appController.healthCheck();

    expect(result.status).toBe('ok');
  });

  it('deve retornar degraded quando o banco não estiver inicializado', async () => {
    dataSource.isInitialized = false;

    await expect(appController.healthCheck()).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('deve retornar readiness ok mesmo sem dependência de worker', async () => {
    configService.get.mockImplementation(
      (key: string, defaultValue?: string) => {
        if (key === 'NODE_ENV') return 'production';
        if (key === 'REDIS_DISABLED') return 'false';
        if (key === 'REQUIRE_NO_PENDING_MIGRATIONS') return 'false';
        return defaultValue ?? '';
      },
    );
    redisClient.ping.mockResolvedValue('PONG');

    await expect(appController.healthCheck()).resolves.toMatchObject({
      status: 'ok',
    });
  });
});
