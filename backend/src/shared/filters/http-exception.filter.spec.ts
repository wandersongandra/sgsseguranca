import { ArgumentsHost, HttpStatus, NotFoundException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { AllExceptionsFilter } from './http-exception.filter';
import { captureException } from '../monitoring/sentry';

jest.mock('../monitoring/sentry', () => ({
  captureException: jest.fn(),
}));

interface TestErrorResponsePayload {
  success: boolean;
  statusCode: number;
  message: string | string[];
  errorCode: string;
  error: {
    message: string | string[];
    requestId?: string;
    path: string;
    code?: string;
  };
}

interface TestLogPayload {
  type: string;
  statusCode: number;
  method: string;
  path: string;
  requestId?: string;
  message?: string | string[];
  responseTimeMs?: number;
  context?: { userId?: string; companyId?: string; role?: string };
  diagnostic?: { stack?: string };
}

const getFirstMockArg = <T>(mockFn: jest.Mock): T => {
  const firstCall = mockFn.mock.calls[0] as [T] | undefined;

  if (!firstCall) {
    throw new Error('Mock não foi chamado.');
  }

  return firstCall[0];
};

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let mockLogger: { warn: jest.Mock; error: jest.Mock };

  beforeEach(() => {
    filter = new AllExceptionsFilter();
    mockLogger = {
      warn: jest.fn(),
      error: jest.fn(),
    };

    (filter as unknown as { logger: typeof mockLogger }).logger = mockLogger;
    jest.clearAllMocks();
  });

  it('registra 404 como warning estruturado sem stack', () => {
    const status = jest.fn().mockReturnThis();
    const json = jest.fn();
    const request = {
      url: '/documents/123/pdf',
      method: 'GET',
      requestId: 'req-1',
      requestStartAt: Date.now() - 125,
      user: {
        userId: 'user-1',
        company_id: 'company-1',
        profile: { nome: 'TST' },
      },
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ status, json }),
      }),
    } as ArgumentsHost;

    filter.catch(
      new NotFoundException('Documento 123 não possui PDF final armazenado'),
      host,
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    const jsonPayload = getFirstMockArg<TestErrorResponsePayload>(json);
    expect(jsonPayload.success).toBe(false);
    expect(jsonPayload.statusCode).toBe(HttpStatus.NOT_FOUND);
    expect(jsonPayload.message).toBe(
      'Documento 123 não possui PDF final armazenado',
    );
    expect(jsonPayload.errorCode).toBe('NOT_FOUND');
    expect(jsonPayload.error.message).toBe(
      'Documento 123 não possui PDF final armazenado',
    );
    expect(jsonPayload.error.requestId).toBe('req-1');
    expect(jsonPayload.error.path).toBe('/documents/123/pdf');
    expect(mockLogger.warn).toHaveBeenCalledTimes(1);

    const logPayload = getFirstMockArg<TestLogPayload>(mockLogger.warn);
    expect(logPayload.type).toBe('HTTP_EXCEPTION');
    expect(logPayload.statusCode).toBe(HttpStatus.NOT_FOUND);
    expect(logPayload.method).toBe('GET');
    expect(logPayload.path).toBe('/documents/123/pdf');
    expect(logPayload.requestId).toBe('req-1');
    expect(typeof logPayload.responseTimeMs).toBe('number');
    expect(logPayload.context?.userId).toBe('user-1');
    expect(logPayload.context?.companyId).toBe('company-1');
    expect(logPayload.context?.role).toBe('TST');
    expect(logPayload.diagnostic).toBeUndefined();
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it('registra 500 como error estruturado e envia para monitoring', () => {
    const status = jest.fn().mockReturnThis();
    const json = jest.fn();
    const request = {
      url: '/documents/123/pdf',
      method: 'GET',
      requestId: 'req-2',
      requestStartAt: Date.now() - 80,
      user: {
        id: 'user-2',
      },
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ status, json }),
      }),
    } as ArgumentsHost;

    filter.catch(new Error('boom'), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(mockLogger.error).toHaveBeenCalledTimes(1);

    const logPayload = getFirstMockArg<TestLogPayload>(mockLogger.error);
    expect(logPayload.type).toBe('HTTP_EXCEPTION');
    expect(logPayload.statusCode).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(logPayload.method).toBe('GET');
    expect(logPayload.path).toBe('/documents/123/pdf');
    expect(logPayload.requestId).toBe('req-2');
    expect(typeof logPayload.responseTimeMs).toBe('number');
    expect(logPayload.context?.userId).toBe('user-2');
    expect(logPayload.diagnostic?.stack).toContain('Error: boom');
    expect(captureException).toHaveBeenCalledTimes(1);
  });

  it('sanitiza path e mensagens antes de responder e logar', () => {
    const status = jest.fn().mockReturnThis();
    const json = jest.fn();
    const request = {
      url: '/public/validate?token=abc123&email=titular@example.com&companyId=tenant-alpha&tenantId=tenant-beta',
      method: 'GET',
      requestId: 'req-sensitive',
      user: {
        userId: 'user-1',
      },
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ status, json }),
      }),
    } as ArgumentsHost;

    filter.catch(
      new NotFoundException('CPF 123.456.789-00 não encontrado'),
      host,
    );

    const jsonPayload = getFirstMockArg<TestErrorResponsePayload>(json);
    expect(jsonPayload.error.path).toBe(
      '/public/validate?token=***REDACTED***&email=t***%40example.com&companyId=***REDACTED***&tenantId=***REDACTED***',
    );
    expect(jsonPayload.error.message).toBe('CPF 123.***.***-** não encontrado');

    const logPayload = getFirstMockArg<TestLogPayload>(mockLogger.warn);
    expect(logPayload.path).toBe(
      '/public/validate?token=***REDACTED***&email=t***%40example.com&companyId=***REDACTED***&tenantId=***REDACTED***',
    );
    expect(String(logPayload.message)).not.toContain('123.456.789-00');
  });

  it('mapeia violação de unicidade como 409 Conflict', () => {
    const status = jest.fn().mockReturnThis();
    const json = jest.fn();
    const request = {
      url: '/companies',
      method: 'POST',
      requestId: 'req-dup',
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ status, json }),
      }),
    } as ArgumentsHost;

    filter.catch(
      new QueryFailedError('INSERT INTO companies', [], {
        code: '23505',
      } as never),
      host,
    );

    const jsonPayload = getFirstMockArg<TestErrorResponsePayload>(json);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(jsonPayload.errorCode).toBe('CONFLICT');
    expect(jsonPayload.error.code).toBe('DUPLICATE_ENTRY');
  });

  it('mapeia violação de CHECK como 422 Unprocessable Entity', () => {
    const status = jest.fn().mockReturnThis();
    const json = jest.fn();
    const request = {
      url: '/users',
      method: 'POST',
      requestId: 'req-check',
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ status, json }),
      }),
    } as ArgumentsHost;

    filter.catch(
      new QueryFailedError('INSERT INTO users', [], {
        code: '23514',
      } as never),
      host,
    );

    const jsonPayload = getFirstMockArg<TestErrorResponsePayload>(json);
    expect(status).toHaveBeenCalledWith(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(jsonPayload.errorCode).toBe('UNPROCESSABLE_ENTITY');
    expect(jsonPayload.error.code).toBe('CHECK_CONSTRAINT_VIOLATION');
  });

  it('explica quando o banco recusa gravar fora das obras da pessoa', () => {
    const status = jest.fn().mockReturnThis();
    const json = jest.fn();
    const request = {
      url: '/checklists',
      method: 'POST',
      requestId: 'req-check',
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ status, json }),
      }),
    } as ArgumentsHost;

    filter.catch(
      new QueryFailedError('INSERT INTO checklists', [], {
        code: '42501',
        message:
          'new row violates row-level security policy "site_scope" for table "checklists"',
      } as never),
      host,
    );

    const jsonPayload = getFirstMockArg<TestErrorResponsePayload>(json);
    expect(status).toHaveBeenCalledWith(HttpStatus.FORBIDDEN);
    expect(jsonPayload.errorCode).toBe('FORBIDDEN');
    expect(jsonPayload.error.code).toBe('SITE_OUT_OF_SCOPE');
    expect(jsonPayload.message).toBe(
      'Escolha uma obra à qual você tem acesso e salve de novo.',
    );
  });
});
