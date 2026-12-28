import { InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  buildPublicValidationUrl,
  resolvePublicAppOrigin,
  tryResolvePublicAppOrigin,
} from './public-app-origin.util';

describe('resolvePublicAppOrigin', () => {
  const originalEnv = {
    NODE_ENV: process.env.NODE_ENV,
    FRONTEND_URL: process.env.FRONTEND_URL,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    APP_URL: process.env.APP_URL,
  };

  const restoreEnv = () => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  };

  beforeEach(() => {
    delete process.env.FRONTEND_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    restoreEnv();
  });

  it('prioriza FRONTEND_URL, depois NEXT_PUBLIC_APP_URL e por fim APP_URL, normalizando para origin', () => {
    process.env.APP_URL = 'https://app-fallback.example/sub';
    process.env.NEXT_PUBLIC_APP_URL = 'https://next-public.example/path';
    process.env.FRONTEND_URL = 'https://frontend.example/portal?x=1';

    expect(resolvePublicAppOrigin()).toBe('https://frontend.example');

    delete process.env.FRONTEND_URL;
    expect(resolvePublicAppOrigin()).toBe('https://next-public.example');

    delete process.env.NEXT_PUBLIC_APP_URL;
    expect(resolvePublicAppOrigin()).toBe('https://app-fallback.example');
  });

  it('aceita ConfigService quando fornecido', () => {
    const configService = {
      get: jest.fn((key: string) =>
        key === 'FRONTEND_URL' ? 'https://config.example/app' : undefined,
      ),
    } as unknown as ConfigService;

    expect(resolvePublicAppOrigin(configService)).toBe(
      'https://config.example',
    );
  });

  it('falha com erro claro quando nenhuma origem pública está configurada', () => {
    expect(() => resolvePublicAppOrigin()).toThrow(
      InternalServerErrorException,
    );
    expect(tryResolvePublicAppOrigin()).toBeNull();
  });

  it('rejeita URLs relativas ou protocolos que não sejam http(s)', () => {
    process.env.FRONTEND_URL = '/relativo';
    expect(() => resolvePublicAppOrigin()).toThrow(
      InternalServerErrorException,
    );

    process.env.FRONTEND_URL = 'javascript:alert(1)';
    expect(() => resolvePublicAppOrigin()).toThrow(
      InternalServerErrorException,
    );
  });

  it('permite http em test/development e exige https fora de dev/test', () => {
    process.env.FRONTEND_URL = 'http://localhost:3000';
    process.env.NODE_ENV = 'test';
    expect(resolvePublicAppOrigin()).toBe('http://localhost:3000');

    process.env.NODE_ENV = 'development';
    expect(resolvePublicAppOrigin()).toBe('http://localhost:3000');

    process.env.NODE_ENV = 'production';
    expect(() => resolvePublicAppOrigin()).toThrow(
      InternalServerErrorException,
    );

    process.env.FRONTEND_URL = 'https://app.sgs.invalid';
    expect(resolvePublicAppOrigin()).toBe('https://app.sgs.invalid');
  });

  it('monta <origin>/validar/<code>?token=<token> sem &module nem &mode', () => {
    process.env.FRONTEND_URL = 'https://app.sgs.invalid/subdir';

    expect(buildPublicValidationUrl('PT-2026-0001', 'tok-123')).toBe(
      'https://app.sgs.invalid/validar/PT-2026-0001?token=tok-123',
    );
  });
});
