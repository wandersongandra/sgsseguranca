import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SignatureModal } from './SignatureModal';
import { signaturesService } from '@/services/signaturesService';
import { processMobileImage } from '@/lib/images/process-mobile-image';

jest.mock('@/lib/images/process-mobile-image', () => {
  const actual = jest.requireActual<
    typeof import('@/lib/images/process-mobile-image')
  >('@/lib/images/process-mobile-image');
  return {
    ...actual,
    processMobileImage: jest.fn(actual.processMobileImage),
  };
});

jest.mock('@/services/signaturesService', () => ({
  signaturesService: {
    getSignaturePinStatus: jest.fn().mockResolvedValue({ has_pin: true }),
    setSignaturePin: jest.fn(),
  },
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { nome: 'Técnica Ana' } }),
}));

jest.mock('@/lib/theme/read-theme-var', () => ({
  readThemeVar: () => '#111827',
}));

jest.mock('next/image', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={String(props.src ?? '')} alt={String(props.alt ?? '')} />
  ),
}));

jest.mock('react-signature-canvas', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const MockSignatureCanvas = React.forwardRef(function MockSignatureCanvas(
    _props: Record<string, unknown>,
    ref: React.ForwardedRef<{
      isEmpty: () => boolean;
      clear: () => void;
      getTrimmedCanvas: () => { toDataURL: (mime: string) => string };
    }>,
  ) {
    React.useImperativeHandle(ref, () => ({
      isEmpty: () => false,
      clear: jest.fn(),
      getTrimmedCanvas: () => ({
        toDataURL: () => 'data:image/png;base64,DRAWNRAWDATA',
      }),
    }));
    return <canvas data-testid="signature-pad" />;
  });
  return { __esModule: true, default: MockSignatureCanvas };
});

jest.mock('sonner', () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}));

function makeLargePngFile(byteSize = 600_000): File {
  const bytes = new Uint8Array(byteSize);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 2400);
  view.setUint32(20, 1800);
  return new File([bytes], 'foto-grande.png', { type: 'image/png' });
}

function makeJpegBytes(
  width = 1280,
  height = 720,
  padding = 450_000,
): Uint8Array<ArrayBuffer> {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    0x03,
    1,
    0x11,
    0,
    2,
    0x11,
    0,
    3,
    0x11,
    0,
    0xff,
    0xd9,
    ...new Uint8Array(padding),
  ]);
}

describe('SignatureModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('passa foto grande de Upload por processMobileImage (<=1000px, JPEG, <=280KB) e entrega abaixo de 400.000 caracteres', async () => {
    const ops: string[] = [];
    const mockCtx = {
      fillStyle: '',
      fillRect: jest.fn((x: number, y: number, w: number, h: number) => {
        ops.push(`fillRect:${mockCtx.fillStyle}:${x},${y},${w}x${h}`);
      }),
      drawImage: jest.fn(() => {
        ops.push('drawImage');
      }),
    };
    const originalCreateElement = document.createElement.bind(document);
    jest.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => mockCtx,
          toBlob: (cb: (b: Blob | null) => void, mime?: string) =>
            cb(new Blob([new Uint8Array(40_000).fill(0x61)], { type: mime || 'image/jpeg' })),
        } as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const originalCreateImageBitmap = globalThis.createImageBitmap;
    Object.defineProperty(globalThis, 'createImageBitmap', {
      configurable: true,
      writable: true,
      value: jest.fn(async (_file: unknown, opts?: { resizeWidth?: number; resizeHeight?: number }) => ({
        width: opts?.resizeWidth ?? 1000,
        height: opts?.resizeHeight ?? 750,
        close: jest.fn(),
      })),
    });

    const onSave = jest.fn();
    const onClose = jest.fn();

    try {
      render(
        <SignatureModal
          isOpen
          onClose={onClose}
          onSave={onSave}
          userName="Pessoa Teste"
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /Upload/i }));
      const fileInput = screen.getByLabelText('Selecionar imagem de assinatura');
      const largeFile = makeLargePngFile(600_000);
      fireEvent.change(fileInput, { target: { files: [largeFile] } });

      await waitFor(() =>
        expect(screen.getByAltText('Preview')).toBeInTheDocument(),
      );

      fireEvent.click(
        screen.getByRole('button', { name: /Confirmar assinatura/i }),
      );

      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
      expect(processMobileImage).toHaveBeenCalledWith(
        largeFile,
        expect.objectContaining({
          maxWidth: 1000,
          maxHeight: 1000,
          mimeType: 'image/jpeg',
          maxOutputBytes: 280 * 1024,
        }),
      );
      expect(ops).toEqual(['fillRect:#ffffff:0,0,1000x750', 'drawImage']);

      const [savedData, savedType] = onSave.mock.calls[0] as [string, string];
      expect(savedType).toBe('upload');
      expect(savedData.startsWith('data:image/jpeg;base64,')).toBe(true);
      expect(savedData.length).toBeLessThan(400_000);
    } finally {
      Object.defineProperty(globalThis, 'createImageBitmap', {
        configurable: true,
        writable: true,
        value: originalCreateImageBitmap,
      });
    }
  });

  it('passa foto grande da aba Facial por processMobileImage e entrega abaixo de 400.000 caracteres', async () => {
    const compressedBytes = new Uint8Array(30_000).fill(0x62);
    const compressedFile = new File([compressedBytes], 'assinatura-facial.jpg', {
      type: 'image/jpeg',
    });
    jest.mocked(processMobileImage).mockResolvedValueOnce({
      file: compressedFile,
      sourceFile: compressedFile,
      width: 1000,
      height: 563,
      originalName: 'assinatura-facial.jpg',
      originalBytes: 450_023,
      outputBytes: compressedBytes.byteLength,
      mimeType: 'image/jpeg',
      processedAt: new Date().toISOString(),
    });

    const stop = jest.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: jest.fn().mockResolvedValue({
          getTracks: () => [{ stop }],
        }),
      },
    });

    const mockCtx = {
      fillStyle: '',
      fillRect: jest.fn(),
      drawImage: jest.fn(),
    };
    jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D);
    jest
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((cb) =>
        cb(new Blob([makeJpegBytes()], { type: 'image/jpeg' })),
      );

    const onSave = jest.fn();
    const onClose = jest.fn();

    render(
      <SignatureModal
        isOpen
        onClose={onClose}
        onSave={onSave}
        userName="Pessoa Teste"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Facial/i }));
    const captureBtn = await screen.findByTitle('Capturar Foto');
    fireEvent.click(captureBtn);

    await waitFor(() =>
      expect(screen.getByAltText('Foto Capturada')).toBeInTheDocument(),
    );

    fireEvent.click(
      screen.getByRole('button', { name: /Confirmar assinatura/i }),
    );

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(processMobileImage).toHaveBeenCalledWith(
      expect.any(File),
      expect.objectContaining({
        maxWidth: 1000,
        maxHeight: 1000,
        mimeType: 'image/jpeg',
        maxOutputBytes: 280 * 1024,
      }),
    );
    const [savedData, savedType] = onSave.mock.calls[0] as [string, string];
    expect(savedType).toBe('upload');
    expect(savedData.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(savedData.length).toBeLessThan(400_000);
  });

  it('mantém a assinatura desenhada sem reprocessar via processMobileImage', async () => {
    const onSave = jest.fn();
    const onClose = jest.fn();

    render(
      <SignatureModal
        isOpen
        onClose={onClose}
        onSave={onSave}
        userName="Pessoa Teste"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Digital/i }));
    fireEvent.click(
      screen.getByRole('button', { name: /Confirmar assinatura/i }),
    );

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(processMobileImage).not.toHaveBeenCalled();
    expect(onSave).toHaveBeenCalledWith(
      'data:image/png;base64,DRAWNRAWDATA',
      'drawn',
    );
  });

  it('pede o PIN de quem assina, sem criar um para quem entrou no sistema', async () => {
    jest
      .mocked(signaturesService.getSignaturePinStatus)
      .mockResolvedValue({ has_pin: false });
    const modal = (userName: string) => (
      <SignatureModal isOpen onClose={jest.fn()} onSave={jest.fn()} userName={userName} />
    );
    const { rerender } = render(modal('João Pintor'));
    fireEvent.click(screen.getByRole('button', { name: /PIN/ }));
    expect(screen.getByText('João Pintor, digite o seu PIN para assinar')).toBeVisible();
    expect(screen.queryByText('Salvar PIN')).not.toBeInTheDocument();

    rerender(modal('Técnica Ana'));
    expect(await screen.findByText('Salvar PIN')).toBeVisible();
  });
});
