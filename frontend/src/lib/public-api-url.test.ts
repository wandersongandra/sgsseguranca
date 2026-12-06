import {
  buildDirectApiUrl,
  normalizePublicApiBaseUrl,
} from './public-api-url';

describe('normalizePublicApiBaseUrl', () => {
  const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.sgsseguranca.com.br';
    process.env.NEXT_PUBLIC_SITE_URL = '';
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
    process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
  });

  it('redirects the canonical production API origin to the same-origin proxy path', () => {
    expect(
      normalizePublicApiBaseUrl('https://api.sgsseguranca.com.br'),
    ).toBe('https://app.sgsseguranca.com.br/proxy');
  });

  it('keeps local API URLs intact for development', () => {
    expect(normalizePublicApiBaseUrl('http://localhost:3011')).toBe(
      'http://localhost:3011',
    );
  });
});

describe('buildDirectApiUrl', () => {
  const originalDirectUploadOrigins =
    process.env.NEXT_PUBLIC_DIRECT_UPLOAD_API_ORIGINS;

  afterEach(() => {
    if (originalDirectUploadOrigins === undefined) {
      delete process.env.NEXT_PUBLIC_DIRECT_UPLOAD_API_ORIGINS;
    } else {
      process.env.NEXT_PUBLIC_DIRECT_UPLOAD_API_ORIGINS =
        originalDirectUploadOrigins;
    }
  });

  it('preserves the configured backend origin for large direct uploads', () => {
    expect(
      buildDirectApiUrl(
        '/dds/123/videos',
        'https://api.sgsseguranca.com.br',
      ),
    ).toBe('https://api.sgsseguranca.com.br/dds/123/videos');
  });

  it('preserves a configured API path prefix', () => {
    process.env.NEXT_PUBLIC_DIRECT_UPLOAD_API_ORIGINS =
      'https://api.example.test';
    expect(
      buildDirectApiUrl('/dds/123/videos', 'https://api.example.test/v1/'),
    ).toBe('https://api.example.test/v1/dds/123/videos');
  });

  it('allows loopback HTTP only outside production', () => {
    expect(buildDirectApiUrl('/upload', 'http://localhost:3011')).toBe(
      'http://localhost:3011/upload',
    );
  });

  it('requires the explicit HTTPS allowlist for production loopback uploads', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalDirectUploadOrigins = process.env.NEXT_PUBLIC_DIRECT_UPLOAD_API_ORIGINS;
    Reflect.set(process.env, 'NODE_ENV', 'production');
    process.env.NEXT_PUBLIC_DIRECT_UPLOAD_API_ORIGINS = 'https://127.0.0.1:8089';

    try {
      expect(buildDirectApiUrl('/dds/123/videos', 'https://127.0.0.1:8089')).toBe(
        'https://127.0.0.1:8089/dds/123/videos',
      );
      expect(buildDirectApiUrl('/dds/123/videos', 'http://127.0.0.1:8089')).toBeNull();
    } finally {
      if (originalNodeEnv === undefined) {
        Reflect.deleteProperty(process.env, 'NODE_ENV');
      } else {
        Reflect.set(process.env, 'NODE_ENV', originalNodeEnv);
      }
      if (originalDirectUploadOrigins === undefined) {
        delete process.env.NEXT_PUBLIC_DIRECT_UPLOAD_API_ORIGINS;
      } else {
        process.env.NEXT_PUBLIC_DIRECT_UPLOAD_API_ORIGINS = originalDirectUploadOrigins;
      }
    }
  });

  it('rejects unsafe or incomplete direct API targets', () => {
    expect(
      buildDirectApiUrl('//evil.example/upload', 'https://api.sgsseguranca.com.br'),
    ).toBeNull();
    expect(buildDirectApiUrl('/upload', 'javascript:alert(1)')).toBeNull();
    expect(
      buildDirectApiUrl('/upload', 'https://test-user@api.sgsseguranca.com.br'),
    ).toBeNull();
    expect(buildDirectApiUrl('/upload', 'http://api.sgsseguranca.com.br')).toBeNull();
    expect(buildDirectApiUrl('/upload', 'https://api.example.test')).toBeNull();
    expect(
      buildDirectApiUrl('/upload', 'https://api-loadtest.sgsseguranca.com.br'),
    ).toBeNull();
    expect(buildDirectApiUrl('/upload', 'https://api.sgsseguranca.com.br.evil.test')).toBeNull();
    expect(
      buildDirectApiUrl('/../upload', 'https://api.sgsseguranca.com.br'),
    ).toBeNull();
    expect(
      buildDirectApiUrl('/%2e%2e/upload', 'https://api.sgsseguranca.com.br'),
    ).toBeNull();
  });
});
