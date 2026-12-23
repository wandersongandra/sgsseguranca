import type { PdfContext } from "../core/types";
import { ensureSpace, getRemainingHeight, moveY } from "../core/grid";
import { sanitize } from "../core/format";

type NarrativeSectionOptions = {
  title: string;
  content?: string | null;
};

export function drawNarrativeSection(
  ctx: PdfContext,
  options: NarrativeSectionOptions,
) {
  if (!options.content) return;
  const { doc, margin, contentWidth, theme } = ctx;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(theme.typography.body);
  const lines = (
    doc.splitTextToSize(sanitize(options.content), contentWidth - 7) as unknown[]
  ).map((line) => String(line));
  const titleBarHeight = 8.8;
  const firstBaselineOffset = 13.8;
  const lineHeight = 3.81;
  const bottomAfterLastBaseline = 3.6;
  const computeBoxHeight = (lineCount: number) =>
    firstBaselineOffset + Math.max(0, lineCount - 1) * lineHeight + bottomAfterLastBaseline;
  const minHeight = computeBoxHeight(1);

  if (lines.length <= 6) {
    const fullHeight = computeBoxHeight(lines.length);
    ensureSpace(ctx, fullHeight + 2);
  }
  let cursor = 0;
  let isContinuation = false;

  while (cursor < lines.length) {
    ensureSpace(ctx, minHeight + 2);
    const availableHeight = getRemainingHeight(ctx);
    const maxLines = Math.max(
      1,
      Math.floor((availableHeight - minHeight) / lineHeight) + 1,
    );
    const chunk = lines.slice(cursor, cursor + maxLines);
    const height = computeBoxHeight(chunk.length);
    const title = isContinuation
      ? `${options.title} (continuação)`
      : options.title;

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.18);
    doc.rect(margin, ctx.y, contentWidth, height, "FD");
    // Variante B ("SGS forte"): faixa industrialBlue (#1F4E79) com texto branco (#FFFFFF)
    doc.setFillColor(31, 78, 121);
    doc.rect(margin, ctx.y, contentWidth, titleBarHeight, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text(title.toUpperCase(), margin + 3.5, ctx.y + 6);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(theme.typography.body);
    doc.setTextColor(...theme.tone.textPrimary);
    doc.text(chunk, margin + 3.5, ctx.y + firstBaselineOffset);

    moveY(ctx, height + theme.spacing.sectionGap);
    cursor += chunk.length;
    isContinuation = true;
  }
}
