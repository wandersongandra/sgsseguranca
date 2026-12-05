import {
  openPdfBlobInNewTab,
  openPdfForPrint,
  openUrlInNewTab,
  resolveSafeBrowserUrl,
} from './print-utils';

const originalStorageOrigins = process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES;

beforeAll(() => {
  process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES =
    'https://bucket.r2.cloudflarestorage.com/,https://s3.us-east-005.backblazeb2.com/Sgs-Seguranca';
});

afterAll(() => {
  process.env.NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES = originalStorageOrigins;
});

describe('resolveSafeBrowserUrl', () => {
  const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.sgsseguranca.com.br';
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
  });

  it('aceita URLs https e blob para documentos', () => {
    expect(resolveSafeBrowserUrl('https://bucket.r2.cloudflarestorage.com/document.pdf')).toBe(
      'https://bucket.r2.cloudflarestorage.com/document.pdf',
    );
    expect(
      resolveSafeBrowserUrl('https://s3.us-east-005.backblazeb2.com/Sgs-Seguranca/document.pdf'),
    ).toBe('https://s3.us-east-005.backblazeb2.com/Sgs-Seguranca/document.pdf');
    expect(resolveSafeBrowserUrl('blob:https://app.sgsseguranca.com.br/123')).toBe(
      'blob:https://app.sgsseguranca.com.br/123',
    );
  });

  it('rejeita protocolos inseguros para abertura de documentos', () => {
    expect(() => resolveSafeBrowserUrl('javascript:alert(1)')).toThrow(/URL bloqueada/i);
    expect(() => resolveSafeBrowserUrl('data:text/html,evil')).toThrow(/URL bloqueada/i);
  });
});

describe('openPdfForPrint', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('não substitui a tela atual quando o pop-up é bloqueado', () => {
    const onPopupBlocked = jest.fn();
    jest.spyOn(window, 'open').mockReturnValue(null);

    expect(
      openPdfForPrint('https://bucket.r2.cloudflarestorage.com/document.pdf', onPopupBlocked),
    ).toBe(false);
    expect(onPopupBlocked).toHaveBeenCalledTimes(1);
  });

  it('navega uma janela preparada sem depender de novo pop-up após chamada assíncrona', () => {
    const openSpy = jest.spyOn(window, 'open');
    const fakeWindow = {
      opener: {},
      location: { href: '' },
      focus: jest.fn(),
      print: jest.fn(),
      addEventListener: jest.fn(),
    } as unknown as Window & { location: { href: string } };

    expect(
      openPdfForPrint(
        'https://bucket.r2.cloudflarestorage.com/document.pdf',
        undefined,
        fakeWindow,
      ),
    ).toBe(true);
    expect(openSpy).not.toHaveBeenCalled();
    expect(fakeWindow.location.href).toBe('https://bucket.r2.cloudflarestorage.com/document.pdf');
  });

  it('revoga blob URL depois que a janela de impressão teve tempo de consumi-la', () => {
    jest.useFakeTimers();
    const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.test';
    const revokeObjectURL = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const fakeWindow = {
      opener: {},
      location: { href: '' },
      focus: jest.fn(),
      print: jest.fn(),
      addEventListener: jest.fn(),
    } as unknown as Window & { location: { href: string } };

    try {
      openPdfForPrint('blob:https://app.example.test/temporary-pdf', undefined, fakeWindow);

      jest.advanceTimersByTime(60_000);

      expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://app.example.test/temporary-pdf');
    } finally {
      process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
    }
  });
});

describe('openPdfBlobInNewTab', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('opens through a detached blank window and delays blob cleanup', () => {
    jest.useFakeTimers();
    const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.test';
    const blobUrl = 'blob:https://app.example.test/final-pdf';
    const onPopupBlocked = jest.fn();
    const revokeObjectURL = jest
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => undefined);
    const fakeWindow = {
      opener: {},
      location: { href: '' },
    } as unknown as Window & { location: { href: string } };
    const openSpy = jest.spyOn(window, 'open').mockReturnValue(fakeWindow);

    try {
      expect(openPdfBlobInNewTab(blobUrl, onPopupBlocked)).toBe(true);
      expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
      expect(fakeWindow.opener).toBeNull();
      expect(fakeWindow.location.href).toBe(blobUrl);
      expect(onPopupBlocked).not.toHaveBeenCalled();
      expect(revokeObjectURL).not.toHaveBeenCalled();

      jest.advanceTimersByTime(60_000);

      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith(blobUrl);
    } finally {
      process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
    }
  });

  it('revokes the blob immediately and reports a blocked popup', () => {
    const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.test';
    const blobUrl = 'blob:https://app.example.test/final-pdf';
    const onPopupBlocked = jest.fn();
    const revokeObjectURL = jest
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => undefined);
    jest.spyOn(window, 'open').mockReturnValue(null);

    try {
      expect(openPdfBlobInNewTab(blobUrl, onPopupBlocked)).toBe(false);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith(blobUrl);
      expect(onPopupBlocked).toHaveBeenCalledTimes(1);
    } finally {
      process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
    }
  });
});

describe('openUrlInNewTab', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('não navega a aba atual quando o pop-up é bloqueado', () => {
    const onPopupBlocked = jest.fn();
    const openSpy = jest.spyOn(window, 'open').mockReturnValue(null);

    expect(
      openUrlInNewTab('https://bucket.r2.cloudflarestorage.com/document.pdf', onPopupBlocked),
    ).toBe(false);
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(onPopupBlocked).toHaveBeenCalledTimes(1);
  });
});
