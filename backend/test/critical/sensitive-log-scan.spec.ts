const { scanSensitiveLogText } =
  require('../../scripts/sensitive-log-scan.cjs') as {
    scanSensitiveLogText: (text: string) => Array<{
      category: string;
      count: number;
    }>;
  };

describe('sensitive log scan', () => {
  it('detects personal and sensitive synthetic values without returning them', () => {
    const findings = scanSensitiveLogText(
      JSON.stringify({
        cpf: '123.456.789-09',
        email: 'synthetic-user@example.test',
        access_token: 'eyJhbGciOiJIUzI1NiJ9.synthetic.signature',
        password: 'Password@123',
        result: 'synthetic-clinical-result-marker',
        user: 'Ausente Sintético',
      }),
    );

    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ category: 'cpf' }),
        expect.objectContaining({ category: 'e-mail' }),
        expect.objectContaining({ category: 'jwt' }),
        expect.objectContaining({ category: 'password' }),
        expect.objectContaining({ category: 'health data' }),
        expect.objectContaining({ category: 'synthetic full name' }),
      ]),
    );
    expect(JSON.stringify(findings)).not.toContain('123.456.789-09');
    expect(JSON.stringify(findings)).not.toContain(
      'synthetic-user@example.test',
    );
  });

  it('does not flag ordinary structured operational logs', () => {
    expect(
      scanSensitiveLogText(
        JSON.stringify({
          event: 'document_issued',
          route: 'POST /aprs/:id/finalize',
          statusCode: 201,
          requestId: 'request-123',
        }),
      ),
    ).toEqual([]);
  });
});
