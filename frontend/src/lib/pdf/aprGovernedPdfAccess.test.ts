import type { AprPdfAccessResponse } from '@/services/aprsService';
import {
  canIssueAprFinalPdf,
  resolveAprPdfAccess,
} from './aprGovernedPdfAccess';

const access = (
  overrides: Partial<AprPdfAccessResponse> = {},
): AprPdfAccessResponse => ({
  entityId: 'apr-1',
  hasFinalPdf: false,
  availability: 'not_emitted',
  message: 'PDF final não emitido.',
  fileKey: null,
  folderPath: null,
  originalName: null,
  url: null,
  ...overrides,
});

describe('aprGovernedPdfAccess', () => {
  it('usa somente o artefato final registrado e pronto', () => {
    expect(
      resolveAprPdfAccess(
        access({
          hasFinalPdf: true,
          availability: 'ready',
          fileKey: 'apr/final.pdf',
          url: 'https://storage.example.invalid/signed',
        }),
        true,
      ),
    ).toEqual({
      kind: 'stored',
      url: 'https://storage.example.invalid/signed',
    });
  });

  it('falha fechado para PDF final sem URL assinada', () => {
    expect(
      resolveAprPdfAccess(
        access({
          hasFinalPdf: true,
          availability: 'registered_without_signed_url',
          fileKey: 'apr/final.pdf',
          url: null,
        }),
        true,
      ),
    ).toMatchObject({ kind: 'unavailable' });
  });

  it('não reemite quando a APR já indica PDF final mas o acesso diz não emitido', () => {
    const currentAccess = access();

    expect(resolveAprPdfAccess(currentAccess, true)).toMatchObject({
      kind: 'unavailable',
    });
    expect(canIssueAprFinalPdf(currentAccess, true, 'Aprovada')).toBe(false);
  });

  it('não aceita URL pronta sem final registrado e chave de storage', () => {
    const inconsistent = access({
      availability: 'ready',
      url: 'https://storage.example.invalid/signed',
    });

    expect(resolveAprPdfAccess(inconsistent, false)).toMatchObject({
      kind: 'unavailable',
    });
    expect(canIssueAprFinalPdf(inconsistent, false, 'Aprovada')).toBe(false);
  });

  it('permite primeira emissão somente para APR aprovada sem artefato', () => {
    const unissued = access();

    expect(resolveAprPdfAccess(unissued, false)).toEqual({
      kind: 'not_emitted',
    });
    expect(canIssueAprFinalPdf(unissued, false, 'Aprovada')).toBe(true);
    expect(canIssueAprFinalPdf(unissued, false, 'Pendente')).toBe(false);
  });

  it('não permite emissão quando a resposta marca artefato sem chave', () => {
    expect(
      canIssueAprFinalPdf(
        access({ hasFinalPdf: true, availability: 'ready' }),
        false,
        'Aprovada',
      ),
    ).toBe(false);
  });
});
