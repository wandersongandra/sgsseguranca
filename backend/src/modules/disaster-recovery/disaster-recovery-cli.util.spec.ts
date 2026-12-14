import {
  formatCommandFailure,
  redactCliArg,
  redactCliArgs,
  sanitizeCommandDetails,
} from './disaster-recovery-cli.util';

describe('disaster recovery CLI redaction', () => {
  it('redige flags sensíveis sem alterar argumentos seguros', () => {
    const args = [
      '--target-db-url=postgresql://user:secret@host/db',
      '--database-url=postgresql://user:secret@host/db',
      '--storage-secret=hidden',
      '--admin-password=hidden',
      '--api-token=hidden',
      '--environment=test',
    ];

    const redacted = redactCliArgs(args);

    expect(redacted).toEqual([
      '--target-db-url=[REDACTED]',
      '--database-url=[REDACTED]',
      '--storage-secret=[REDACTED]',
      '--admin-password=[REDACTED]',
      '--api-token=[REDACTED]',
      '--environment=test',
    ]);
    expect(redacted.join(' ')).not.toContain('postgresql://');
    expect(redacted.join(' ')).not.toContain('hidden');
  });

  it('redige forma separada de flags sensíveis', () => {
    expect(
      redactCliArgs(['--target-db-url', 'postgresql://user:secret@host/db']),
    ).toEqual(['--target-db-url=[REDACTED]', '[REDACTED]']);
    expect(redactCliArg('--target-db-url')).toBe('--target-db-url=[REDACTED]');
    expect(redactCliArg('--foo-secret')).toBe('--foo-secret=[REDACTED]');
    expect(redactCliArg('--verbose')).toBe('--verbose');
  });

  it('formata falha de comando sem expor target-db-url', () => {
    const message = formatCommandFailure({
      command: 'pg_restore',
      args: [
        '--target-db-url=postgresql://user:secret@host/db',
        '--exit-on-error',
      ],
      code: 1,
      details: 'restore failed',
    });

    expect(message).toContain('--target-db-url=[REDACTED]');
    expect(message).toContain('restore failed');
    expect(message).not.toContain('postgresql://');
    expect(message).not.toContain('secret@host');
  });

  it('redige database name connection arguments and credential-like diagnostics', () => {
    const message = formatCommandFailure({
      command: 'pg_dump',
      args: ['--dbname=synthetic-database-target', '--format=custom'],
      code: 1,
      details:
        'password=synthetic-test-sentinel; access_key=synthetic-access-sentinel',
    });

    expect(message).toContain('--dbname=[REDACTED]');
    expect(message).toContain('password=[REDACTED]');
    expect(message).toContain('access_key=[REDACTED]');
    expect(message).not.toContain('synthetic-database-target');
    expect(message).not.toContain('synthetic-test-sentinel');
    expect(message).not.toContain('synthetic-access-sentinel');
  });

  it('redige tokens e assinaturas de storage em diagnósticos', () => {
    const diagnostic = sanitizeCommandDetails(
      'token=synthetic-test-token download?X-Amz-Signature=synthetic-signature',
    );

    expect(diagnostic).toBe(
      'token=[REDACTED] download?X-Amz-Signature=[REDACTED]',
    );
  });

  it('redige o host e o nome do banco em connection strings de diagnóstico', () => {
    const diagnostic = sanitizeCommandDetails(
      'connection failed: postgresql://db.invalid/sgs_test?sslmode=require',
    );

    expect(diagnostic).toBe('connection failed: [REDACTED CONNECTION STRING]');
    expect(diagnostic).not.toContain('db.invalid');
    expect(diagnostic).not.toContain('sgs_test');
  });

  it('redige nomes completos de credenciais AWS, Authorization e cookies', () => {
    const diagnostic = sanitizeCommandDetails(
      'AWS_SECRET_ACCESS_KEY=synthetic-aws-secret Authorization: Bearer synthetic-bearer cookie=session=synthetic-cookie',
    );

    expect(diagnostic).toContain('AWS_SECRET_ACCESS_KEY=[REDACTED]');
    expect(diagnostic).toContain('Authorization=[REDACTED]');
    expect(diagnostic).toContain('cookie=[REDACTED]');
    expect(diagnostic).not.toContain('synthetic-aws-secret');
    expect(diagnostic).not.toContain('synthetic-bearer');
    expect(diagnostic).not.toContain('synthetic-cookie');
  });
});
