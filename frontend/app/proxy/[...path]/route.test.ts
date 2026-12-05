/**
 * @jest-environment node
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { DELETE, GET, HEAD, PATCH, POST, PUT } from './route';

type Received = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
};

type Reply = {
  status: number;
  headers: Record<string, string | string[]>;
  body?: string;
};

const handlers = { DELETE, GET, HEAD, PATCH, POST, PUT } as const;
type Method = keyof typeof handlers;

const JSON_REPLY: Reply = {
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: '{"ok":true}',
};

function startServer(reply: () => Reply) {
  const received: Received[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      received.push({
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      const { status, headers, body } = reply();
      res.writeHead(status, headers);
      res.end(body);
    });
  });

  return new Promise<{
    port: number;
    received: Received[];
    close: () => Promise<void>;
  }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: (server.address() as AddressInfo).port,
        received,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

/** O Next decodifica cada segmento antes de entregar `params`. */
function decodeLikeNext(rawPath: string): string[] {
  return rawPath.split('/').map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
}

function call(
  rawPath: string,
  options: {
    method?: Method;
    search?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
) {
  const method = options.method ?? 'GET';
  const request = new Request(`http://app.test/proxy/x${options.search ?? ''}`, {
    method,
    headers: options.headers,
    body: options.body,
  });
  return handlers[method](request, {
    params: Promise.resolve({ path: decodeLikeNext(rawPath) }),
  });
}

describe('proxy do backend', () => {
  const env = process.env as Record<string, string | undefined>;
  const originalEnv = { ...env };
  let backend: Awaited<ReturnType<typeof startServer>>;
  let other: Awaited<ReturnType<typeof startServer>>;
  let backendReply: Reply;

  beforeAll(async () => {
    backend = await startServer(() => backendReply);
    other = await startServer(() => JSON_REPLY);
  });

  afterAll(async () => {
    await backend.close();
    await other.close();
  });

  function firstRequest(): Received {
    const [request] = backend.received;
    if (!request) throw new Error('o backend não recebeu requisição');
    return request;
  }

  beforeEach(() => {
    backendReply = JSON_REPLY;
    backend.received.length = 0;
    other.received.length = 0;
    env.BACKEND_PROXY_URL = `http://127.0.0.1:${backend.port}`;
    delete env.VERCEL;
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    for (const key of [
      'BACKEND_PROXY_URL',
      'TRUSTED_PROXY_AUTH_SECRET',
      'VERCEL',
      'NODE_ENV',
    ]) {
      if (originalEnv[key] === undefined) delete env[key];
      else env[key] = originalEnv[key];
    }
  });

  describe('destino fixo', () => {
    // `HOST` é substituído pelo endereço do segundo servidor.
    it.each([
      ['barra codificada dupla', '%2F%2FHOST/x'],
      ['barra codificada em minúsculas', '%2f%2fHOST/x'],
      ['uma barra codificada', '%2FHOST/x'],
      ['contrabarra codificada dupla', '%5C%5CHOST/x'],
      ['contrabarra em minúsculas', '%5cHOST/x'],
      ['contrabarra literal', '\\\\HOST/x'],
      ['codificação dupla', '%252F%252FHOST/x'],
      ['codificação tripla', '%25252F%25252FHOST/x'],
      ['codificação dupla de contrabarra', '%255C%255CHOST/x'],
      ['segmento vazio no início', '/HOST/x'],
      ['URL absoluta codificada', 'http%3A%2F%2FHOST/x'],
      ['URL absoluta crua', 'http://HOST/x'],
      ['barra de largura total', '%EF%BC%8F%EF%BC%8FHOST/x'],
      ['contrabarra de largura total', '%EF%BC%BC%EF%BC%BCHOST/x'],
      ['barra de divisão', '%E2%88%95%E2%88%95HOST/x'],
      ['barra de fração', '%E2%81%84%E2%81%84HOST/x'],
      ['barra após prefixo permitido', 'auth/%2F%2FHOST/x'],
      ['subida de diretório codificada', 'auth/..%2F..%2Fx'],
      ['segmento ..', 'auth/%2E%2E/x'],
      ['segmento .. com codificação dupla', 'auth/%252e%252e/x'],
      ['segmento .', 'auth/%2E/x'],
      ['segmento vazio no meio', 'auth//x'],
      ['caractere nulo', 'auth/%00'],
      ['quebra de linha', 'auth/a%0D%0Ab'],
      ['quebra de linha com codificação dupla', 'auth/a%250Ab'],
      ['sequência UTF-8 inválida aninhada', 'auth/%25C0%25AF'],
    ])('recusa %s sem fazer requisição', async (_label, template) => {
      const response = await call(template.replace('HOST', `127.0.0.1:${other.port}`), {
        headers: { cookie: 'refresh_csrf=x' },
      });

      expect(response.status).toBe(400);
      expect(other.received).toHaveLength(0);
      expect(backend.received).toHaveLength(0);
    });

    it.each([
      ['host no primeiro segmento', 'HOST/x'],
      ['rota que o cliente não usa', 'admin/queues'],
      ['prefixo parecido', 'authx/login'],
    ])('responde 404 para %s', async (_label, template) => {
      const response = await call(template.replace('HOST', `127.0.0.1:${other.port}`));

      expect(response.status).toBe(404);
      expect(other.received).toHaveLength(0);
      expect(backend.received).toHaveLength(0);
    });

    it('mantém query e recodifica cada segmento', async () => {
      await call('documents/rel%C3%A1tio%20final', { search: '?a=%2F%2Fx&b=1' });

      expect(firstRequest().url).toBe('/documents/rel%C3%A1tio%20final?a=%2F%2Fx&b=1');
    });

    it('ignora o caminho base configurado e usa só a origem', async () => {
      env.BACKEND_PROXY_URL = `http://127.0.0.1:${backend.port}/base/`;

      await call('aprs');

      expect(firstRequest().url).toBe('/aprs');
    });
  });

  describe('cabeçalhos da requisição', () => {
    const sent = {
      accept: 'application/json',
      authorization: 'Bearer token-de-teste',
      cookie: 'refresh_csrf=abc; refresh_token=def',
      origin: 'http://app.test',
      referer: 'http://app.test/dashboard',
      'user-agent': 'agente-de-teste',
      'x-company-id': 'empresa-1',
      'x-csrf-token': 'csrf',
      'x-refresh-csrf': 'refresh',
      'x-step-up-token': 'step',
      'idempotency-key': 'chave-1',
    };

    it('repassa os que o cliente usa', async () => {
      await call('aprs', { headers: sent });

      expect(firstRequest().headers).toMatchObject(sent);
    });

    it.each([
      'x-nonce',
      'x-sgs-proxy-auth',
      'x-forwarded-for',
      'x-forwarded-host',
      'x-real-ip',
      'x-middleware-subrequest',
      'x-qualquer',
    ])('não repassa %s', async (name) => {
      await call('aprs', { headers: { [name]: 'valor-do-cliente' } });

      expect(firstRequest().headers[name]).toBeUndefined();
    });

    it('usa o host do backend', async () => {
      await call('aprs', { headers: { host: 'app.test' } });

      expect(firstRequest().headers.host).toBe(`127.0.0.1:${backend.port}`);
    });

    it('na Vercel repassa o IP que a plataforma informa', async () => {
      env.VERCEL = '1';

      await call('aprs', { headers: { 'x-forwarded-for': '203.0.113.7' } });

      expect(firstRequest().headers['x-forwarded-for']).toBe('203.0.113.7');
    });

    it('na Vercel autentica o proxy com o segredo server-side', async () => {
      env.VERCEL = '1';
      env.TRUSTED_PROXY_AUTH_SECRET = `test-only-${'a'.repeat(40)}`;

      await call('aprs', {
        headers: {
          'x-forwarded-for': '203.0.113.7',
          'x-sgs-proxy-auth': 'client-supplied',
        },
      });

      expect(firstRequest().headers['x-sgs-proxy-auth']).toBe(
        env.TRUSTED_PROXY_AUTH_SECRET,
      );
      expect(firstRequest().headers['x-forwarded-for']).toBe('203.0.113.7');
    });

    it('não aceita o segredo de autenticação fornecido pelo cliente', async () => {
      env.VERCEL = '1';

      await call('aprs', { headers: { 'x-sgs-proxy-auth': 'client-supplied' } });

      expect(firstRequest().headers['x-sgs-proxy-auth']).toBeUndefined();
    });

    it('não injeta autenticação do proxy fora da Vercel', async () => {
      env.TRUSTED_PROXY_AUTH_SECRET = `test-only-${'a'.repeat(40)}`;

      await call('aprs');

      expect(firstRequest().headers['x-sgs-proxy-auth']).toBeUndefined();
    });
  });

  describe('resposta', () => {
    it('não segue redirecionamento do backend', async () => {
      backendReply = {
        status: 302,
        headers: { location: `http://127.0.0.1:${other.port}/fora` },
      };

      const response = await call('aprs');

      expect(response.status).toBe(502);
      expect(response.headers.get('location')).toBeNull();
      expect(other.received).toHaveLength(0);
    });

    it.each([
      ['text/html; charset=utf-8', 200, 502],
      ['TEXT/HTML', 522, 522],
      ['application/xhtml+xml', 200, 502],
    ])('bloqueia %s', async (contentType, upstreamStatus, expected) => {
      backendReply = {
        status: upstreamStatus,
        headers: { 'content-type': contentType, 'set-cookie': 'a=1; Path=/' },
        body: '<script>marcador()</script>',
      };

      const response = await call('aprs');

      expect(response.status).toBe(expected);
      expect(response.headers.get('content-type')).toContain('application/json');
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(await response.text()).not.toContain('marcador');
    });

    it('filtra cabeçalhos e isola o conteúdo', async () => {
      backendReply = {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'content-security-policy': "script-src 'unsafe-inline'",
          'access-control-allow-origin': '*',
          'x-powered-by': 'algo',
          'x-request-id': 'req-1',
          'retry-after': '5',
        },
        body: '{}',
      };

      const response = await call('aprs');

      expect(response.headers.get('x-request-id')).toBe('req-1');
      expect(response.headers.get('retry-after')).toBe('5');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('content-security-policy')).toBe(
        "default-src 'none'; frame-ancestors 'none'; sandbox",
      );
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      expect(response.headers.get('x-powered-by')).toBeNull();
    });

    it('mantém cada cookie do backend', async () => {
      backendReply = {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'set-cookie': ['refresh_token=r; Path=/; HttpOnly', 'refresh_csrf=c; Path=/'],
        },
        body: '{}',
      };

      const response = await call('auth/login', { method: 'POST', body: '{}' });

      expect(response.headers.getSetCookie()).toEqual([
        'refresh_token=r; Path=/; HttpOnly',
        'refresh_csrf=c; Path=/',
      ]);
    });

    it('entrega PDF sem sandbox para o leitor do navegador', async () => {
      backendReply = {
        status: 200,
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': 'attachment; filename="apr.pdf"',
        },
        body: '%PDF-1.7',
      };

      const response = await call('storage/download/token');

      expect(await response.text()).toBe('%PDF-1.7');
      expect(response.headers.get('content-disposition')).toContain('apr.pdf');
      expect(response.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    });

    it.each([204, 304])('repassa %i sem corpo', async (status) => {
      backendReply = { status, headers: {} };

      const response = await call('aprs', { method: 'DELETE' });

      expect(response.status).toBe(status);
    });

    it('responde 502 quando o backend está fora do ar', async () => {
      const closed = await startServer(() => JSON_REPLY);
      await closed.close();
      env.BACKEND_PROXY_URL = `http://127.0.0.1:${closed.port}`;

      const response = await call('aprs');

      expect(response.status).toBe(502);
    });

    it('responde 503 em produção sem destino configurado', async () => {
      env.NODE_ENV = 'production';
      delete env.BACKEND_PROXY_URL;

      const response = await call('aprs');

      expect(response.status).toBe(503);
      expect(backend.received).toHaveLength(0);
    });
  });

  describe('fluxos do cliente', () => {
    it('chamada autenticada com corpo chega intacta', async () => {
      const response = await call('aprs', {
        method: 'POST',
        headers: {
          authorization: 'Bearer t',
          'content-type': 'application/json',
        },
        body: '{"titulo":"APR"}',
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(firstRequest()).toMatchObject({
        method: 'POST',
        url: '/aprs',
        body: '{"titulo":"APR"}',
      });
    });

    it.each<[Method, string, string]>([
      ['GET', 'auth/csrf', ''],
      ['POST', 'auth/login', ''],
      ['POST', 'auth/login/mfa/verify', ''],
      ['POST', 'auth/forgot-password', ''],
      ['POST', 'auth/reset-password', ''],
      ['GET', 'public/dds/signature/abc.def-ghi_jkl', ''],
      ['POST', 'public/dds/signature/abc.def-ghi_jkl', ''],
      ['GET', 'public/dds/validate', '?code=DDS-1&token=t'],
      ['GET', 'public/signature/verify', '?hash=ab'],
      ['GET', 'tenant-lifecycle/onboarding/abc', ''],
      ['POST', 'tenant-lifecycle/onboarding/abc/complete', ''],
      ['GET', 'health', ''],
    ])('fluxo público %s %s', async (method, path, search) => {
      const response = await call(path, {
        method,
        search,
        body: method === 'POST' ? '{}' : undefined,
      });

      expect(response.status).toBe(200);
      expect(firstRequest().url).toBe(`/${path}${search}`);
    });
  });
});
