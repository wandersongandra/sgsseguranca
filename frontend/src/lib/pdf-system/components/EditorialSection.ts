import type { PdfContext } from "../core/types";
import { ensureSpace, getRemainingHeight, moveY } from "../core/grid";
import { sanitize } from "../core/format";

type EditorialSectionOptions = {
  title: string;
  content?: string | null;
};

const BODY_LINE_HEIGHT = 4.5;
const SECTION_TOP_HEIGHT = 12;

export function drawEditorialSection(
  ctx: PdfContext,
  options: EditorialSectionOptions,
) {
  const rawContent = String(options.content ?? "").trim();
  if (!rawContent) return;
  const content = sanitize(rawContent);
  if (!content || content === "-") return;

  const { doc, margin, contentWidth, theme } = ctx;
  const lines = doc.splitTextToSize(content, contentWidth) as string[];
  let cursor = 0;
  let isContinuation = false;

  while (cursor < lines.length) {
    ensureSpace(ctx, SECTION_TOP_HEIGHT + BODY_LINE_HEIGHT + 4);
    const availableHeight = getRemainingHeight(ctx);
    const maxLines = Math.max(
      1,
      Math.floor(
        (availableHeight - SECTION_TOP_HEIGHT - 3) / BODY_LINE_HEIGHT,
      ),
    );
    const chunk = lines.slice(cursor, cursor + maxLines);
    const title = isContinuation
      ? `${options.title} (continuação)`
      : options.title;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(theme.typography.headingSm);
    doc.setTextColor(...theme.tone.textPrimary);
    doc.text(sanitize(title), margin, ctx.y + 5.2);

    doc.setDrawColor(...theme.tone.border);
    doc.setLineWidth(0.18);
    doc.line(margin, ctx.y + 8, margin + contentWidth, ctx.y + 8);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(theme.typography.body);
    doc.setTextColor(...theme.tone.textPrimary);
    doc.text(chunk, margin, ctx.y + 13);

    moveY(
      ctx,
      SECTION_TOP_HEIGHT + chunk.length * BODY_LINE_HEIGHT + 4,
    );
    cursor += chunk.length;
    isContinuation = true;
  }
}
