import type { PdfContext } from './types';
import { formatDateTime } from './format';

interface JsPdfWithGState {
  GState?: new (opts: { opacity: number }) => { opacity: number };
}

const DRAFT_DISCLAIMER = 'RASCUNHO — NÃO É DOCUMENTO OFICIAL';

/**
 * Aplica marca d'água "RASCUNHO" diagonal e rodapé de aviso em todas as páginas.
 *
 * Deve ser chamado apenas em PDFs gerados pelo frontend (previews/rascunhos).
 * PDFs oficiais são gerados exclusivamente pelo backend e registrados no DocumentRegistry —
 * nunca passam por esta função.
 */
export function applyDraftWatermark(ctx: PdfContext) {
  const { doc } = ctx;
  const pages = doc.getNumberOfPages();
  const GStateClass = (doc as unknown as JsPdfWithGState).GState;
  const watermarkText = 'RASCUNHO';
  const capHeightMm = 90 * 0.3528 * 0.72;
  const cos45 = Math.SQRT1_2;

  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    const pageWidth =
      doc.internal?.pageSize?.getWidth?.() ?? ctx.pageWidth;
    const pageHeight =
      doc.internal?.pageSize?.getHeight?.() ?? ctx.pageHeight;

    // ── Marca d'água diagonal (ponto inicial compensando rotação de 45°) ─────
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(90);
    doc.setTextColor(150, 150, 150);
    const textWidth =
      typeof doc.getTextWidth === 'function'
        ? doc.getTextWidth(watermarkText)
        : 178;
    const startX =
      pageWidth / 2 - (textWidth / 2) * cos45 + (capHeightMm / 2) * cos45;
    const startY =
      pageHeight / 2 + (textWidth / 2) * cos45 + (capHeightMm / 2) * cos45;
    if (GStateClass) {
      doc.setGState(new GStateClass({ opacity: 0.15 }));
    }
    doc.text(watermarkText, startX, startY, { angle: 45 });
    if (GStateClass) {
      doc.setGState(new GStateClass({ opacity: 1 }));
    }

    // ── Aviso de rascunho alinhado à segunda linha do footer governado ────────
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7);
    doc.setTextColor(120, 120, 120);
    doc.text(DRAFT_DISCLAIMER, pageWidth / 2, pageHeight - 4.3, {
      align: 'center',
    });
  }
}

export function applyDocumentFooter(
  ctx: PdfContext,
  options: {
    code: string;
    generatedAt?: string;
    draft?: boolean;
  },
) {
  const pages = ctx.doc.getNumberOfPages();
  const generatedAt = options.generatedAt || formatDateTime(new Date().toISOString());
  for (let page = 1; page <= pages; page++) {
    ctx.doc.setPage(page);
    const pageWidth = ctx.doc.internal.pageSize.getWidth();
    const pageHeight = ctx.doc.internal.pageSize.getHeight();
    const footerRuleY = pageHeight - 13.5;
    const footerPrimaryTextY = pageHeight - 8.3;
    const footerSecondaryTextY = pageHeight - 4.3;

    ctx.doc.setDrawColor(203, 213, 225);
    ctx.doc.setLineWidth(0.18);
    ctx.doc.line(ctx.margin, footerRuleY, pageWidth - ctx.margin, footerRuleY);

    ctx.doc.setFont('helvetica', 'bold');
    ctx.doc.setFontSize(7);
    ctx.doc.setTextColor(15, 23, 42);
    ctx.doc.text('Emitido pelo SGS', ctx.margin, footerPrimaryTextY);

    ctx.doc.setFont('courier', 'normal');
    ctx.doc.setFontSize(Math.max(7, ctx.theme.typography.caption));
    ctx.doc.setTextColor(...ctx.theme.tone.textMuted);
    ctx.doc.text(`ID ${options.code}`, pageWidth / 2, footerPrimaryTextY, { align: 'center' });

    ctx.doc.setFont('helvetica', 'normal');
    ctx.doc.setFontSize(ctx.theme.typography.caption);
    ctx.doc.setTextColor(...ctx.theme.tone.textMuted);
    ctx.doc.text(`Página ${page} de ${pages}`, pageWidth - ctx.margin, footerPrimaryTextY, {
      align: 'right',
    });

    ctx.doc.text(`Gerado em ${generatedAt}`, ctx.margin, footerSecondaryTextY);
    ctx.doc.text(
      options.draft === true ? 'Prévia — documento não oficial' : 'Documento eletrônico SGS',
      pageWidth - ctx.margin,
      footerSecondaryTextY,
      { align: 'right' },
    );
  }

  // Aplica marca d'água e aviso de prévia apenas para PDFs explicitamente em
  // modo rascunho. Usar `=== true` (e não `!== false`) evita que um futuro
  // chamador que omita o flag marque um documento oficial como rascunho.
  if (options.draft === true) {
    applyDraftWatermark(ctx);
  }
}
