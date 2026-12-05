import { resolveGovernedPdfConsumption } from './governedPdfFallback';

describe('resolveGovernedPdfConsumption', () => {
  it('prioriza a URL governada quando o PDF final está pronto', () => {
    expect(
      resolveGovernedPdfConsumption(
        {
          hasFinalPdf: true,
          availability: 'ready',
          url: 'https://example.com/final.pdf',
          message: null,
        },
        {
          action: 'download',
          documentLabel: 'auditoria',
        },
      ),
    ).toEqual({
      mode: 'governed_url',
      url: 'https://example.com/final.pdf',
    });
  });

  it.each(['download', 'print'] as const)(
    'usa o PDF armazenado para %s quando o acesso está pronto',
    (action) => {
      expect(
        resolveGovernedPdfConsumption(
          {
            hasFinalPdf: true,
            availability: 'ready',
            url: '/storage/download/token',
            message: null,
          },
          { action, documentLabel: 'checklist' },
        ),
      ).toEqual({ mode: 'governed_url', url: '/storage/download/token' });
    },
  );

  it.each(['download', 'print'] as const)(
    'falha fechada em %s quando o PDF final não tem URL assinada',
    (action) => {
      expect(
        resolveGovernedPdfConsumption(
          {
            hasFinalPdf: true,
            availability: 'registered_without_signed_url',
            url: null,
            message: null,
          },
          { action, documentLabel: 'inspeção' },
        ),
      ).toEqual({
        mode: 'blocked',
        message:
          `PDF final da inspeção indisponível para ${action === 'print' ? 'impressão' : 'download'}. A cópia oficial não será recriada localmente.`,
      });
    },
  );

  it('gera somente uma prévia local quando o documento ainda não é final', () => {
    expect(
      resolveGovernedPdfConsumption(
        {
          hasFinalPdf: false,
          availability: 'not_emitted',
          url: null,
          message: null,
        },
        {
          action: 'download',
          documentLabel: 'checklist',
        },
      ),
    ).toEqual({
      mode: 'draft_preview',
      message:
        'PDF final da checklist ainda não foi emitido. Gerando prévia local com marca d’água para download.',
    });
  });

  it('falha fechada quando a disponibilidade contradiz o estado não final', () => {
    expect(
      resolveGovernedPdfConsumption(
        {
          hasFinalPdf: false,
          availability: 'ready',
          url: '/storage/download/unexpected-token',
          message: null,
        },
        { action: 'print', documentLabel: 'checklist' },
      ),
    ).toEqual({
      mode: 'blocked',
      message:
        'O acesso ao PDF da checklist está inconsistente; nenhuma cópia local será gerada.',
    });
  });

  it('gera mensagem explícita quando o PDF final ainda não foi emitido', () => {
    expect(
      resolveGovernedPdfConsumption(
        {
          hasFinalPdf: false,
          availability: 'not_emitted',
          url: null,
          message: null,
        },
        {
          action: 'download',
          documentLabel: 'checklist',
        },
      ),
    ).toEqual({
      mode: 'draft_preview',
      message:
        'PDF final da checklist ainda não foi emitido. Gerando prévia local com marca d’água para download.',
    });
  });
});
