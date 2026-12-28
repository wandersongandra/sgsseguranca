import { scrubSentryEvent } from './sentry-scrub.util';

describe('scrubSentryEvent', () => {
  it('redacts identifiers and sensitive values throughout an event', () => {
    const event = {
      message: 'Falha no cadastro de maria@example.com, CPF 123.456.789-09',
      user: { id: 'user-123', email: 'maria@example.com' },
      request: {
        url: 'https://api.example.test/v1/users/123?access_token=secret#section',
        headers: { authorization: 'Bearer secret' },
        data: { observacoes: 'informação médica', companyId: 'tenant-123' },
      },
      breadcrumbs: [
        {
          message: 'Ação por maria@example.com',
          data: { documentId: 'doc-123', operation: 'upload' },
        },
      ],
      extra: {
        userId: 'user-123',
        companyId: 'tenant-123',
        ip: '192.0.2.1',
        jobName: 'document-retention',
        detail: 'Contato: (11) 99999-9999',
      },
    };

    const sanitized = scrubSentryEvent(event) as {
      message: string;
      user?: unknown;
      request: {
        url: string;
        headers?: unknown;
        data?: unknown;
      };
      breadcrumbs: Array<{
        message: string;
        data: { documentId?: unknown; operation: string };
      }>;
      extra: Record<string, unknown>;
    };

    expect(sanitized.message).toContain('[EMAIL]');
    expect(sanitized.message).toContain('[CPF]');
    expect(sanitized.user).toBeUndefined();
    expect(sanitized.request.url).toBe('https://api.example.test');
    expect(sanitized.request.headers).toBeUndefined();
    expect(sanitized.request.data).toBeUndefined();
    expect(sanitized.breadcrumbs[0].message).toContain('[EMAIL]');
    expect(sanitized.breadcrumbs[0].data.documentId).toBeUndefined();
    expect(sanitized.breadcrumbs[0].data.operation).toBe('upload');
    expect(sanitized.extra.userId).toBeUndefined();
    expect(sanitized.extra.companyId).toBeUndefined();
    expect(sanitized.extra.ip).toBeUndefined();
    expect(sanitized.extra.jobName).toBe('document-retention');
    expect(sanitized.extra.detail).toContain('[TELEFONE]');
  });

  it('handles cyclic and binary event values without throwing', () => {
    const context: Record<string, unknown> = { safe: 'value' };
    context.self = context;
    context.attachment = new Uint8Array([1, 2, 3]);

    expect(scrubSentryEvent({ extra: context })).toEqual({
      extra: {
        safe: 'value',
        self: '[REDACTED]',
        attachment: '[REDACTED]',
      },
    });
  });

  it('removes MFA challenge tokens from Sentry context and request URLs', () => {
    const tokens = {
      challenge: 'synthetic-challenge-token',
      bootstrap: 'synthetic-bootstrap-token',
      document: 'synthetic-download-token',
      onboarding: 'synthetic-onboarding-token',
      reset: 'synthetic-reset-token',
    };
    const sanitized = scrubSentryEvent({
      request: {
        url: `https://api.example.test/tenant-lifecycle/onboarding/${tokens.onboarding}/complete?token=${tokens.reset}`,
        data: {
          challengeToken: tokens.challenge,
          bootstrapToken: tokens.bootstrap,
          documentDownloadToken: tokens.document,
          onboardingToken: tokens.onboarding,
          resetToken: tokens.reset,
        },
      },
      extra: {
        challengeToken: tokens.challenge,
        bootstrapToken: tokens.bootstrap,
        documentDownloadToken: tokens.document,
        onboardingToken: tokens.onboarding,
        resetToken: tokens.reset,
      },
    });

    const serialized = JSON.stringify(sanitized);
    for (const token of Object.values(tokens)) {
      expect(serialized).not.toContain(token);
    }
    expect(sanitized).toEqual({
      request: { url: 'https://api.example.test' },
      extra: {},
    });
  });

  it('does not mutate the event supplied by the caller', () => {
    const event = { extra: { userId: 'user-123' } };

    scrubSentryEvent(event);

    expect(event.extra.userId).toBe('user-123');
  });

  it('preserves valid Sentry protocol identifiers while scrubbing free text', () => {
    const eventId = 'abcdef12345678901abcdef123456789';
    const traceId = '12345678901abcdef123456789abcdef';
    const spanId = '98765432109abcde';
    const event = {
      event_id: eventId,
      contexts: { trace: { trace_id: traceId, span_id: spanId } },
      extra: { detail: 'Contato 123.456.789-01' },
    };

    const sanitized = scrubSentryEvent(event);

    expect(sanitized.event_id).toBe(eventId);
    expect(sanitized.contexts).toMatchObject({
      trace: { trace_id: traceId, span_id: spanId },
    });
    expect(sanitized.extra).toMatchObject({ detail: 'Contato [CPF]' });
  });

  it('remove query strings de validação e assinatura no Sentry e configura New Relic sem query params', () => {
    const sanitized = scrubSentryEvent({
      transaction: 'GET /public/documents/validate?code=PT-1&token=sec-123',
      request: {
        url: '/validar/PT-1?token=sec-123',
        headers: {
          referer: 'https://app.sgs.invalid/validar/PT-1?token=sec-123',
        },
      },
      breadcrumbs: [
        {
          message: 'GET /verify?code=APR-1&token=sec-123',
          data: { url: '/assinar/dds/tok?token=sec-123' },
        },
      ],
    });
    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain('sec-123');
    expect(serialized).not.toContain('?code=');
    expect(serialized).not.toContain('?token=');

    // Verifica que New Relic exclui parâmetros de query string e referer.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nrConfig = require('../../../newrelic') as {
      config: {
        capture_params?: boolean;
        attributes?: { exclude?: string[] };
      };
    };
    expect(nrConfig.config.capture_params).toBe(false);
    expect(nrConfig.config.attributes?.exclude).toEqual(
      expect.arrayContaining([
        'request.parameters.*',
        'request.headers.referer',
        'request.uri',
      ]),
    );
  });

  it('redacts token-like and JWT path segments across URL fields, navigation breadcrumbs and free text', () => {
    const opaqueToken = `tok_sign_${'a1b2'.repeat(5)}`;
    const jwtToken = [
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
      `sig_${'0123'.repeat(4)}`,
    ].join('.');

    const sanitized = scrubSentryEvent({
      message: `Erro em /proxy/public/dds/signature/${opaqueToken} e https://app.example.com/onboarding/${jwtToken}`,
      request: {
        url: `/proxy/storage/download/${opaqueToken}?download=1`,
      },
      breadcrumbs: [
        {
          category: 'fetch',
          data: {
            url: `/proxy/public/dds/signature/${jwtToken}`,
          },
        },
        {
          category: 'navigation',
          data: {
            from: `/assinar/dds/${opaqueToken}`,
            to: `/assinar/dds/${jwtToken}`,
          },
        },
        {
          category: 'console',
          message: `Link /assinar/dds/${opaqueToken} e https://app.example.com/onboarding/${opaqueToken}`,
        },
      ],
    }) as Record<string, unknown>;

    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain(opaqueToken);
    expect(serialized).not.toContain(jwtToken);
    expect(serialized).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(sanitized).toMatchObject({
      message:
        'Erro em /proxy/public/dds/signature/[REDACTED] e https://app.example.com/onboarding/[REDACTED]',
      request: {
        url: '/proxy/storage/download/[REDACTED]',
      },
      breadcrumbs: [
        {
          category: 'fetch',
          data: {
            url: '/proxy/public/dds/signature/[REDACTED]',
          },
        },
        {
          category: 'navigation',
          data: {
            from: '/assinar/dds/[REDACTED]',
            to: '/assinar/dds/[REDACTED]',
          },
        },
        {
          category: 'console',
          message:
            'Link /assinar/dds/[REDACTED] e https://app.example.com/onboarding/[REDACTED]',
        },
      ],
    });
  });
});
