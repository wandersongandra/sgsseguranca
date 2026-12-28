import { scrubSentryEvent, scrubSentrySpan, scrubbedText } from './scrub';

describe('scrubbedText', () => {
  it('redacts known personal and medical patterns and bounds text', () => {
    const result = scrubbedText(
      'CPF 123.456.789-01 contato ana@example.com diagnostico: condição reservada',
    );

    expect(result).toContain('[CPF]');
    expect(result).toContain('[EMAIL]');
    expect(result).toContain('diagnostico: [REDACTED]');
    expect(scrubbedText('123456789')).toBe('[RG]');
    expect(scrubbedText('x'.repeat(5000))).toHaveLength(4000);
  });
});

describe('scrubSentryEvent', () => {
  it('removes sensitive event context and sanitizes retained request metadata', () => {
    const event = {
      event_id: 'sentry-event-id',
      message: 'Falha no registro de Ana ana@example.com',
      user: { id: 'user-123', email: 'ana@example.com', username: 'Ana' },
      request: {
        url: 'https://sgs.example.test/dashboard?cpf=12345678901',
        method: 'POST',
        headers: { Authorization: 'Bearer secret' },
        data: { companyId: 'company-123' },
      },
      contexts: {
        tenant: { companyId: 'company-123' },
        boundary: { name: 'Dashboard', componentStack: 'at Ana (file.js)' },
      },
      extra: { documentId: 'document-123', details: 'CPF 12345678901' },
      breadcrumbs: [
        {
          message: 'Ação executada por Ana ana@example.com',
          data: { sessionId: 'session-123', route: '/dashboard?token=secret' },
        },
      ],
      exception: {
        values: [{ type: 'Error', value: 'Falha com CPF 12345678901' }],
      },
    };

    const sanitized = scrubSentryEvent(event);

    expect(sanitized).not.toBeNull();
    expect(sanitized).toMatchObject({
      event_id: 'sentry-event-id',
      request: { url: 'https://sgs.example.test', method: 'POST' },
      contexts: { boundary: { name: 'Dashboard' } },
      extra: { details: 'CPF [CPF]' },
      breadcrumbs: [{ message: 'Ação executada por Ana [EMAIL]' }],
    });
    expect(sanitized).not.toHaveProperty('user');
    expect(sanitized).not.toHaveProperty('request.headers');
    expect(sanitized).not.toHaveProperty('request.data');
    expect(sanitized).not.toHaveProperty('contexts.tenant');
    expect(sanitized).not.toHaveProperty('extra.documentId');
    expect(sanitized).not.toHaveProperty('breadcrumbs.0.data.sessionId');
    expect(event.user.email).toBe('ana@example.com');
    expect(event.request.url).toContain('?cpf=');
  });

  it('scrubs replay URL lists and recorded event payloads', () => {
    const replayEvent = {
      type: 'replay_event',
      urls: ['https://sgs.example.test/dashboard?token=secret'],
      user: { email: 'ana@example.com' },
    };
    const recordingEvent = {
      tag: 'console',
      data: { message: 'Falha para ana@example.com' },
    };

    expect(scrubSentryEvent(replayEvent)).toEqual({
      type: 'replay_event',
      urls: ['https://sgs.example.test'],
    });
    expect(scrubSentryEvent(recordingEvent)).toEqual({
      tag: 'console',
      data: { message: 'Falha para [EMAIL]' },
    });
  });

  it('scrubs log attributes and metric labels', () => {
    expect(
      scrubSentryEvent({
        body: 'payload text',
        attributes: { companyId: 'company-123', summary: 'CPF 12345678901' },
      }),
    ).toEqual({
      attributes: { summary: 'CPF [CPF]' },
    });
    expect(
      scrubSentryEvent({
        name: 'requests',
        attributes: { tenant: 'Acme', region: 'south' },
      }),
    ).toEqual({
      name: 'requests',
      attributes: { region: 'south' },
    });
  });

  it('scrubs span attributes while preserving safe trace metadata', () => {
    const span = {
      trace_id: '123456789abcdef0123456789abcdef0',
      span_id: '123456789abcdef0',
      data: {
        requestId: 'request-123',
        'url.full': 'https://sgs.example.test/documents/123?token=secret',
      },
    };

    expect(scrubSentrySpan(span)).toEqual({
      trace_id: '123456789abcdef0123456789abcdef0',
      span_id: '123456789abcdef0',
      data: { 'url.full': 'https://sgs.example.test' },
    });
  });

  it('preserves valid Sentry event identifiers while scrubbing free text', () => {
    const event = {
      event_id: '12345678abcd4abc8abc123456789abc',
      message: 'Código pessoal 123456789',
    };

    expect(scrubSentryEvent(event)).toEqual({
      event_id: '12345678abcd4abc8abc123456789abc',
      message: 'Código pessoal [RG]',
    });
    expect(scrubSentryEvent({ event_id: '123456789' })).toEqual({
      event_id: '[RG]',
    });
  });

  it('redacts cycles and binary values without mutating input', () => {
    const cyclic: Record<string, unknown> = { details: 'retained' };
    cyclic.self = cyclic;
    const event = { extra: cyclic, attachment: new Uint8Array([1, 2, 3]) };

    const sanitized = scrubSentryEvent(event);

    expect(sanitized).toMatchObject({
      extra: { details: 'retained', self: '[REDACTED]' },
    });
    expect(sanitized?.attachment).toBe('[REDACTED]');
    expect(cyclic.self).toBe(cyclic);
  });

  it('bounds recursive event depth', () => {
    let nested: unknown = 'deep value';
    for (let depth = 0; depth < 14; depth += 1) {
      nested = { child: nested };
    }

    expect(JSON.stringify(scrubSentryEvent({ extra: nested }))).toContain('[REDACTED]');
  });

  it('skips accessors without invoking them', () => {
    let getterInvoked = false;
    const event = Object.defineProperty({}, 'extra', {
      enumerable: true,
      get() {
        getterInvoked = true;
        throw new Error('unsafe getter');
      },
    });

    expect(scrubSentryEvent(event)).toEqual({});
    expect(getterInvoked).toBe(false);
  });

  it('copies prototype-like keys as inert data', () => {
    const event = JSON.parse('{"extra":{"__proto__":{"polluted":true},"constructor":"value"}}') as {
      extra: Record<string, unknown>;
    };

    const sanitized = scrubSentryEvent(event);
    const extra = sanitized?.extra;

    expect(extra).toBeDefined();
    if (!extra) {
      return;
    }
    expect(extra).toHaveProperty('__proto__.polluted', true);
    expect(Object.getPrototypeOf(extra)).toBe(Object.prototype);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('drops a span to safe structural metadata when traversal itself fails', () => {
    const span = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('unsafe span proxy');
        },
      },
    );

    expect(scrubSentrySpan(span)).toMatchObject({
      trace_id: '00000000000000000000000000000000',
      span_id: '0000000000000000',
      op: 'unknown',
      description: '[REDACTED]',
      data: {},
    });
  });

  it('remove query strings de /validar, /verify e /assinar em breadcrumbs, spans e transações', () => {
    const event = {
      transaction: 'GET /validar/APR-2026-014?token=secret-tok',
      breadcrumbs: [
        {
          category: 'navigation',
          message: 'Navigated to /verify?code=PT-2026-1&token=tok-xyz',
          data: {
            from: '/assinar/dds/tok-1?token=abc',
            to: '/validar/PT-2026-1?token=tok-xyz',
          },
        },
      ],
    };

    const sanitizedEvent = scrubSentryEvent(event);
    const serializedEvent = JSON.stringify(sanitizedEvent);
    expect(serializedEvent).not.toContain('secret-tok');
    expect(serializedEvent).not.toContain('tok-xyz');
    expect(serializedEvent).not.toContain('?code=');
    expect(serializedEvent).not.toContain('?token=');

    const span = {
      trace_id: '123456789abcdef0123456789abcdef0',
      span_id: '123456789abcdef0',
      description: 'GET /validar/APR-2026-014?token=span-secret',
      data: {
        'http.target': '/verify?code=PT-1&token=span-secret',
        route: '/assinar/dds/tok?token=span-secret',
      },
    };
    const serializedSpan = JSON.stringify(scrubSentrySpan(span));
    expect(serializedSpan).not.toContain('span-secret');
    expect(serializedSpan).not.toContain('?code=');
    expect(serializedSpan).not.toContain('?token=');
  });

  it('redacts token-like and JWT path segments across URL fields, navigation breadcrumbs and free text', () => {
    const opaqueToken = `tok_sign_${'a1b2'.repeat(5)}`;
    const jwtToken = [
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
      `sig_${'0123'.repeat(4)}`,
    ].join('.');

    const sanitized = scrubSentryEvent({
      message: `Falha ao abrir /proxy/public/dds/signature/${opaqueToken} ou https://app.example.com/onboarding/${jwtToken}?foo=bar`,
      request: {
        url: `/proxy/public/dds/signature/${opaqueToken}?dl=1`,
      },
      breadcrumbs: [
        {
          category: 'fetch',
          data: {
            url: `/proxy/storage/download/${jwtToken}`,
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
          message: `Redirecionado para /proxy/storage/download/${opaqueToken} e https://app.example.com/onboarding/${opaqueToken}`,
        },
      ],
    });

    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain(opaqueToken);
    expect(serialized).not.toContain(jwtToken);
    expect(serialized).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(sanitized).toMatchObject({
      message:
        'Falha ao abrir /proxy/public/dds/signature/[REDACTED] ou https://app.example.com/onboarding/[REDACTED]',
      request: {
        url: '/proxy/public/dds/signature/[REDACTED]',
      },
      breadcrumbs: [
        {
          category: 'fetch',
          data: {
            url: '/proxy/storage/download/[REDACTED]',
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
            'Redirecionado para /proxy/storage/download/[REDACTED] e https://app.example.com/onboarding/[REDACTED]',
        },
      ],
    });
  });
});
