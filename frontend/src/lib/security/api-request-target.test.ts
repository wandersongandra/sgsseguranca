import { classifyApiRequestTarget } from './api-request-target';

const API = 'https://api.sgs.test';
const classify = (url: string, base = API) => classifyApiRequestTarget(url, base);

const originalStorageOrigins = process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES;

describe('destino das requisições do cliente da API', () => {
  beforeAll(() => {
    process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES =
      'https://bucket.s3.us-east-005.backblazeb2.com/,https://conta.r2.cloudflarestorage.com/';
  });

  afterAll(() => {
    process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES = originalStorageOrigins;
  });

  it.each([
    `${API}/users`,
    `${API}/storage/download/token`,
    `${window.location.origin}/proxy/users`,
    '/proxy/users',
  ])('trata como próprio do SGS: %s', (url) => {
    expect(classify(url)).toBe('first-party');
  });

  it('aceita uma base relativa à página', () => {
    expect(classify('/proxy/users', '/proxy')).toBe('first-party');
  });

  it.each([
    'https://bucket.s3.us-east-005.backblazeb2.com/arquivo.pdf?X-Amz-Signature=a',
    'https://conta.r2.cloudflarestorage.com/arquivo.pdf',
    `blob:${window.location.origin}/9f1c`,
  ])('trata como armazenamento, sem sessão: %s', (url) => {
    expect(classify(url)).toBe('storage');
  });

  it.each([
    'https://externo.example/coletar',
    'https://api.sgs.test.externo.example/users',
    'https://backblazeb2.com.externo.example/a',
    'http://bucket.s3.us-east-005.backblazeb2.com/arquivo.pdf',
    'javascript:alert(1)',
    'data:text/plain,a',
    'blob:https://externo.example/9f1c',
  ])('bloqueia: %s', (url) => {
    expect(classify(url)).toBe('blocked');
  });

  it('rejeita subdomínio não configurado de um provedor permitido', () => {
    expect(classify('https://evil.r2.cloudflarestorage.com/arquivo.pdf')).toBe('blocked');
  });

  it('bloqueia credenciais embutidas na URL, mesmo no endereço da API', () => {
    const firstPartyApi = 'https://api.sgs.invalid';
    const url = new URL(`${firstPartyApi}/users`);
    url.username = 'synthetic-user';
    url.password = 'test-only-password';

    expect(classifyApiRequestTarget(url.href, firstPartyApi)).toBe('blocked');
  });
});
