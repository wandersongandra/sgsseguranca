import { buildWorkerBootstrapDiagnostic } from './worker-bootstrap-diagnostics';

describe('buildWorkerBootstrapDiagnostic', () => {
  it('reports only the category and known environment variable names', () => {
    const secretLikeValue = 'synthetic-value-that-must-not-be-logged';
    const error = Object.assign(
      new Error(`JWT_SECRET: PLACEHOLDER ${secretLikeValue}`),
      {
        name: 'EnvironmentContractError',
        code: 'ENVIRONMENT_CONTRACT_INVALID',
      },
    );

    const diagnostic = buildWorkerBootstrapDiagnostic(error);
    const serialized = JSON.stringify(diagnostic);

    expect(diagnostic).toEqual({
      event: 'worker_bootstrap_failed',
      category: 'environment_contract',
      errorName: 'EnvironmentContractError',
      errorCode: 'ENVIRONMENT_CONTRACT_INVALID',
      environmentVariables: ['JWT_SECRET'],
    });
    expect(serialized).not.toContain(secretLikeValue);
    expect(serialized).not.toContain(error.message);
  });

  it(
    'classifies a nested PostgreSQL authentication error without exposing its message',
    () => {
      const diagnostic = buildWorkerBootstrapDiagnostic({
        name: 'NestApplicationContextError',
        message: 'bootstrap failed',
        cause: Object.assign(
          new Error('database rejected synthetic credentials'),
          {
            code: '28P01',
          },
        ),
      });

      expect(diagnostic.category).toBe('database_auth_or_permission');
      expect(diagnostic.errorCode).toBe('28P01');
      expect(JSON.stringify(diagnostic)).not.toContain(
        'synthetic credentials',
      );
    },
  );

  it('falls back to a safe error name for untrusted names', () => {
    const diagnostic = buildWorkerBootstrapDiagnostic(
      Object.assign(new Error('failure'), {
        name: 'Error with private detail',
      }),
    );

    expect(diagnostic.errorName).toBe('WorkerBootstrapError');
    expect(JSON.stringify(diagnostic)).not.toContain('private detail');
  });

  it('classifies missing JWT issuer and audience as environment configuration', () => {
    const diagnostic = buildWorkerBootstrapDiagnostic(
      new Error('JWT_ISSUER and JWT_AUDIENCE are required'),
    );

    expect(diagnostic.category).toBe('environment_contract');
    expect(diagnostic.environmentVariables).toEqual([
      'JWT_AUDIENCE',
      'JWT_ISSUER',
    ]);
  });
});
