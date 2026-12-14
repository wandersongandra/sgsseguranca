import {
  createSafeDrNestBootstrapFailure,
  formatSafeDrNestBootstrapFailure,
  reportSafeDrNestBootstrapFailure,
} from './dr-bootstrap-diagnostics';

describe('DR Nest bootstrap diagnostics', () => {
  it('reports the safe category and variable names without exception values', () => {
    const secretValue = 'synthetic-bootstrap-value-do-not-log';
    const error = Object.assign(
      new Error(`JWT_ISSUER: REQUIRED; received=${secretValue}`),
      {
        name: 'EnvironmentContractError',
        code: 'ENVIRONMENT_CONTRACT_INVALID',
      },
    );
    const errorSpy = jest.spyOn(console, 'error').mockImplementation();

    try {
      const failure = reportSafeDrNestBootstrapFailure(error, {
        DATABASE_PASSWORD: secretValue,
        DATABASE_URL: `postgresql://synthetic:${secretValue}@db.invalid/test`,
        JWT_SECRET: secretValue,
      });

      expect(errorSpy).toHaveBeenCalledWith(
        '[DR][NEST] status=failed DR_NEST_FAILURE_CATEGORY=configuration_validation DR_NEST_ENV_VARS=DATABASE_PASSWORD,DATABASE_URL,JWT_AUDIENCE,JWT_ISSUER,JWT_REFRESH_SECRET,JWT_SECRET,MFA_JWT_SECRET',
      );
      expect(failure.message).toBe('dr_nest_context_bootstrap_failed');
      expect(failure.safeFailureClass).toBe('configuration_validation');
      expect(failure.environmentVariableNames).toEqual([
        'DATABASE_PASSWORD',
        'DATABASE_URL',
        'JWT_AUDIENCE',
        'JWT_ISSUER',
        'JWT_REFRESH_SECRET',
        'JWT_SECRET',
        'MFA_JWT_SECRET',
      ]);
      expect(
        `${failure.message}${JSON.stringify(failure)}${errorSpy.mock.calls.flat().join(' ')}`,
      ).not.toContain(secretValue);
      expect(errorSpy.mock.calls.flat().join(' ')).not.toContain(error.message);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('maps a runtime type error to a closed category', () => {
    const failure = createSafeDrNestBootstrapFailure(
      new TypeError('private type details'),
      { DATABASE_URL: 'synthetic-database-url' },
    );

    expect(failure.safeFailureClass).toBe('runtime_type_error');
    expect(formatSafeDrNestBootstrapFailure(failure)).toBe(
      '[DR][NEST] status=failed DR_NEST_FAILURE_CATEGORY=runtime_type_error DR_NEST_ENV_VARS=DATABASE_URL,JWT_AUDIENCE,JWT_ISSUER,JWT_REFRESH_SECRET,JWT_SECRET,MFA_JWT_SECRET',
    );
    expect(failure.message).not.toContain('private type details');
  });
});
