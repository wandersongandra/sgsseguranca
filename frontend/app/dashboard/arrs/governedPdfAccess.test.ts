import { canPreviewArrPdf, resolveArrPdfAccess } from './governedPdfAccess';

describe('resolveArrPdfAccess', () => {
  it('blocks a final ARR when its signed URL is unavailable', () => {
    expect(
      resolveArrPdfAccess(
        {
          hasFinalPdf: true,
          availability: 'registered_without_signed_url',
          url: null,
          message: null,
        },
        true,
      ),
    ).toEqual({
      kind: 'unavailable',
      message:
        'O PDF final governado está indisponível; nenhuma cópia local foi gerada.',
    });
  });

  it('returns the stored artifact when the final access is ready', () => {
    expect(
      resolveArrPdfAccess(
        {
          hasFinalPdf: true,
          availability: 'ready',
          url: '/storage/download/one-time-token',
          message: null,
        },
        true,
      ),
    ).toEqual({ kind: 'stored', url: '/storage/download/one-time-token' });
  });

  it('blocks an inconsistent stored key without a final PDF access record', () => {
    expect(
      resolveArrPdfAccess(
        {
          hasFinalPdf: false,
          availability: 'not_emitted',
          url: null,
          message: null,
        },
        true,
      ),
    ).toMatchObject({ kind: 'unavailable' });
  });

  it('allows a watermarked preview only when no final artifact is recorded', () => {
    expect(
      resolveArrPdfAccess(
        {
          hasFinalPdf: false,
          availability: 'not_emitted',
          url: null,
          message: null,
        },
        false,
        true,
      ),
    ).toEqual({ kind: 'not_emitted' });
  });

  it('does not allow a local preview for treated or archived ARR records', () => {
    expect(canPreviewArrPdf('rascunho')).toBe(true);
    expect(canPreviewArrPdf('analisada')).toBe(true);
    expect(canPreviewArrPdf('tratada')).toBe(false);
    expect(canPreviewArrPdf('arquivada')).toBe(false);
    expect(
      resolveArrPdfAccess(
        {
          hasFinalPdf: false,
          availability: 'not_emitted',
          url: null,
          message: null,
        },
        false,
        canPreviewArrPdf('arquivada'),
      ),
    ).toMatchObject({ kind: 'unavailable' });
  });
});
