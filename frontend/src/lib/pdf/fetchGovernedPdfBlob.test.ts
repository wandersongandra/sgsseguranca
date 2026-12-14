const apiGetMock = jest.fn();
jest.mock('@/lib/api', () => ({
  __esModule: true,
  default: { get: (...args: unknown[]) => apiGetMock(...args) },
  getApiBaseUrl: () => 'https://api.sgsseguranca.com.br',
}));

import { fetchGovernedPdfBlob } from './fetchGovernedPdfBlob';
import { tokenStore } from '@/lib/tokenStore';

describe('fetchGovernedPdfBlob', () => {
  const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
  const originalStorageOrigins = process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES;

  beforeEach(() => {
    jest.clearAllMocks();
    tokenStore.clear();
    process.env.NEXT_PUBLIC_API_URL = 'https://api.sgsseguranca.com.br';
    process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES =
      'https://bucket.s3.us-east-005.backblazeb2.com/';
  });

  afterAll(() => {
    process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
    process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES = originalStorageOrigins;
  });

  afterEach(() => {
    Reflect.deleteProperty(global, 'fetch');
  });

  it('busca o PDF com o client autenticado (não window.open cru) para não perder o Bearer token', async () => {
    // Achado real da auditoria v2, confirmado ao vivo em produção: o backend
    // (document-download-grant.service.ts::consumeToken) exige o Bearer
    // token na própria requisição que consome o link assinado de download,
    // amarrando o consumo ao usuário emissor. window.open() numa URL crua
    // nunca envia esse header — o token era sempre rejeitado ("Token de
    // download inválido, expirado ou já consumido."), mesmo na primeira
    // tentativa. Buscar com `api` (que injeta o Bearer automaticamente)
    // resolve isso.
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    apiGetMock.mockResolvedValueOnce({
      data: blob,
      headers: { 'content-disposition': 'attachment; filename="apr.pdf"' },
    });

    const result = await fetchGovernedPdfBlob(
      'https://api.sgsseguranca.com.br/storage/download/token123',
    );

    expect(apiGetMock).toHaveBeenCalledWith(
      'https://api.sgsseguranca.com.br/storage/download/token123',
      { responseType: 'blob' },
    );
    expect(result.blob).toBe(blob);
    expect(result.filename).toBe('apr.pdf');
  });

  it('retorna filename null quando o header content-disposition não está presente', async () => {
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    apiGetMock.mockResolvedValueOnce({ data: blob, headers: {} });

    const result = await fetchGovernedPdfBlob(
      'https://api.sgsseguranca.com.br/storage/download/token123',
    );

    expect(result.filename).toBeNull();
  });

  it('baixa URL de storage sem headers ou credenciais do SGS', async () => {
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      blob: jest.fn().mockResolvedValue(blob),
      headers: {
        get: jest.fn().mockReturnValue('attachment; filename="bucket.pdf"'),
      },
    });
    Object.defineProperty(global, 'fetch', {
      configurable: true,
      writable: true,
      value: fetchMock,
    });

    const result = await fetchGovernedPdfBlob(
      'https://bucket.s3.us-east-005.backblazeb2.com/document.pdf?signature=signed',
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'https://bucket.s3.us-east-005.backblazeb2.com/document.pdf?signature=signed',
      expect.objectContaining({
        credentials: 'omit',
        redirect: 'error',
        method: 'GET',
      }),
    );
    expect(apiGetMock).not.toHaveBeenCalled();
    expect(result.blob).toBeInstanceOf(Blob);
    expect(result.filename).toBe('bucket.pdf');
  });

  it('401 de storage não chama o cliente API nem limpa a sessão', async () => {
    tokenStore.set('keep-access-token');
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: false,
      status: 401,
      headers: { get: jest.fn().mockReturnValue(null) },
    });
    Object.defineProperty(global, 'fetch', {
      configurable: true,
      writable: true,
      value: fetchMock,
    });

    await expect(
      fetchGovernedPdfBlob(
        'https://bucket.s3.us-east-005.backblazeb2.com/document.pdf?signature=signed',
      ),
    ).rejects.toThrow('401');

    expect(apiGetMock).not.toHaveBeenCalled();
    expect(tokenStore.get()).toBe('keep-access-token');
  });
});
