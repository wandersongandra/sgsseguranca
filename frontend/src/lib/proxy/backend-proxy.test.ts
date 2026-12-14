/**
 * @jest-environment node
 */
import {
  buildBackendTarget,
  inspectPathSegment,
  resolveBackendOrigin,
  toProxyResponse,
} from './backend-proxy';

const ORIGIN = 'https://api.exemplo.test';

describe('inspectPathSegment', () => {
  it.each(['login', 'a.b-c_d~e', '100%', 'relatório final', 'user@exemplo.test', '..a', 'a%20b'])(
    'aceita %p',
    (segment) => {
      expect(inspectPathSegment(segment)).toBeNull();
    },
  );

  it.each<[string, string]>([
    ['', 'empty'],
    ['.', 'dot'],
    ['..', 'dot'],
    ['%2e%2E', 'dot'],
    ['\uFF0E\uFF0E', 'dot'],
    ['a/b', 'separator'],
    ['a\\b', 'separator'],
    ['%2F', 'separator'],
    ['%252f', 'separator'],
    ['%5C', 'separator'],
    ['a\u2044b', 'separator'],
    ['a\u2215b', 'separator'],
    ['a\u29F5b', 'separator'],
    ['a\uFE68b', 'separator'],
    ['a\uFF0Fb', 'separator'],
    ['a\uFF3Cb', 'separator'],
    ['a\u0000', 'control'],
    ['a\tb', 'control'],
    ['%7F', 'control'],
    ['%C0%AF', 'encoding'],
    ['%2525252525252F', 'encoding'],
  ])('recusa %p (%s)', (segment, reason) => {
    expect(inspectPathSegment(segment)).toBe(reason);
  });
});

describe('buildBackendTarget', () => {
  it('monta o destino a partir da origem configurada', () => {
    const result = buildBackendTarget(ORIGIN, ['aprs', 'a b', 'x:y', '?z#'], '?q=1');

    expect(result.ok && result.url.href).toBe(`${ORIGIN}/aprs/a%20b/x%3Ay/%3Fz%23?q=1`);
  });

  it('preserva a origem do backend quando os segmentos parecem outra autoridade', () => {
    const result = buildBackendTarget(
      ORIGIN,
      ['aprs', 'outro.exemplo.test:8443'],
      '?next=https://outro.exemplo.test',
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error('Esperava um destino válido para o backend configurado.');
    }

    expect(result.url.origin).toBe(new URL(ORIGIN).origin);
  });

  it.each([
    [['https:', '', 'outro.test']],
    [['https://outro.test']],
    [['', 'outro.test']],
    [['aprs', '\uD800']],
  ])('recusa %p com 400', (segments) => {
    expect(buildBackendTarget(ORIGIN, segments, '')).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it.each([[[]], [['outro.test', 'x']], [['admin']]])('responde 404 para %p', (segments) => {
    expect(buildBackendTarget(ORIGIN, segments, '')).toMatchObject({
      ok: false,
      status: 404,
    });
  });
});

describe('resolveBackendOrigin', () => {
  it('reduz a configuração à origem', () => {
    // Montada em código para o varredor de segredos não ver credencial em URL.
    const configured = new URL('https://api.exemplo.test:8443/v/');
    configured.username = 'u';
    configured.password = 'p';

    expect(
      resolveBackendOrigin({
        NODE_ENV: 'production',
        BACKEND_PROXY_URL: ` ${configured.href} `,
      }),
    ).toBe('https://api.exemplo.test:8443');
  });

  it.each(['', 'api.exemplo.test', 'ftp://api.exemplo.test', 'nada'])(
    'em produção não aceita %p nem usa outra variável',
    (value) => {
      expect(
        resolveBackendOrigin({
          NODE_ENV: 'production',
          BACKEND_PROXY_URL: value,
          NEXT_PUBLIC_API_URL: ORIGIN,
        }),
      ).toBeNull();
    },
  );

  it('fora de produção usa a URL pública ou o padrão local', () => {
    expect(
      resolveBackendOrigin({
        NODE_ENV: 'development',
        NEXT_PUBLIC_API_URL: ORIGIN,
      }),
    ).toBe(ORIGIN);
    expect(resolveBackendOrigin({ NODE_ENV: 'development' })).toBe('http://localhost:3011');
  });
});

describe('toProxyResponse', () => {
  it('repassa o corpo como stream sem materializá-lo em memória', async () => {
    const upstream = new Response('conteúdo grande', {
      headers: { 'content-type': 'application/octet-stream' },
    });
    const arrayBuffer = jest.spyOn(upstream, 'arrayBuffer');

    const response = await toProxyResponse(upstream, 'GET');

    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(response.body).not.toBeNull();
    expect(await response.text()).toBe('conteúdo grande');
  });

  it('mantém a resposta HEAD sem corpo', async () => {
    const upstream = new Response('não deve ser enviado', {
      headers: { 'content-type': 'application/octet-stream' },
    });
    const arrayBuffer = jest.spyOn(upstream, 'arrayBuffer');

    const response = await toProxyResponse(upstream, 'HEAD');

    expect(response.body).toBeNull();
    expect(arrayBuffer).not.toHaveBeenCalled();
  });
});
