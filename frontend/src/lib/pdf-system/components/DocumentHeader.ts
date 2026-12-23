import type { PdfContext } from "../core/types";
import {
  resolveCompanyNameWithoutCnpj,
  resolveSafeDisplayName,
  sanitize,
} from "../core/format";
import { logger } from "../../logger";

export type DocumentHeaderOptions = {
  title: string;
  subtitle: string;
  code: string;
  codeLabel?: string;
  date?: string;
  dateLabel?: string;
  version?: string;
  status?: string;
  company?: string;
  site?: string;
  logoUrl?: string | null;
  documentKindLabel?: string;
};

export function drawDocumentHeader(
  ctx: PdfContext,
  options: DocumentHeaderOptions,
) {
  const { doc, margin, contentWidth } = ctx;
  const headerBottomY = 26;
  const logoMaxW = 45;
  const logoMaxH = 14;
  const logoX = margin;
  const logoY = 8;

  // Variante B ("SGS forte"): faixa sólida industrialBlue (#1F4E79), texto branco, logo em placa branca
  doc.setFillColor(31, 78, 121);
  doc.rect(0, 0, ctx.pageWidth, headerBottomY, "F");

  let leftBlockEndX = margin;
  let logoRendered = false;

  if (options.logoUrl) {
    try {
      const imgProps = doc.getImageProperties(options.logoUrl);
      const ratio = Math.min(
        logoMaxW / Math.max(1, imgProps.width),
        logoMaxH / Math.max(1, imgProps.height),
      );
      const w = imgProps.width * ratio;
      const h = imgProps.height * ratio;
      const platePadX = 2;
      const platePadY = 1.4;
      const plateW = w + platePadX * 2;
      const plateH = h + platePadY * 2;
      const plateY = logoY + (logoMaxH - plateH) / 2;
      doc.setFillColor(255, 255, 255);
      doc.rect(logoX, plateY, plateW, plateH, "F");
      doc.addImage(
        options.logoUrl,
        imgProps.fileType,
        logoX + platePadX,
        plateY + platePadY,
        w,
        h,
      );
      leftBlockEndX = logoX + Math.max(plateW, 26) + 5;
      logoRendered = true;
    } catch {
      logger.warn("[PDF] Failed to add logo to header.");
    }
  }

  if (!logoRendered) {
    const cleanedCompany = resolveCompanyNameWithoutCnpj(options.company);
    const fallbackName = sanitize(
      resolveSafeDisplayName(cleanedCompany, "Empresa"),
    );
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(255, 255, 255);
    // Razão social sem reticências: reduz o corpo até caber em 3 linhas.
    let nameLines: string[] = [];
    for (const size of [9.5, 8.5, 7.5, 7]) {
      doc.setFontSize(size);
      nameLines = doc.splitTextToSize(fallbackName, logoMaxW) as string[];
      if (nameLines.length <= 3) break;
    }
    const lineH = 3.6;
    const startY = logoY + 5 - ((nameLines.length - 1) * lineH) / 2 + 1;
    doc.text(nameLines, logoX, startY);
    leftBlockEndX = logoX + logoMaxW + 5;
  }

  const statusBlockW = 36;
  const titleX = leftBlockEndX;
  const titleW = Math.max(50, margin + contentWidth - statusBlockW - titleX - 4);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(255, 255, 255);
  const titleLines = (doc.splitTextToSize(sanitize(options.title), titleW) as string[]).slice(0, 2);
  doc.text(titleLines, titleX, logoY + 5.5);

  const normalizedLabel = String(options.codeLabel || "").trim();
  const isDocNumber = /^(n[úu]mero|n[º°])/i.test(normalizedLabel);
  const identifierText = isDocNumber
    ? `Nº ${sanitize(options.code)}`
    : `Código: ${sanitize(options.code)}`;
  const metaLine = [
    identifierText,
    `Rev. ${sanitize(options.version || "1")}`,
    options.date ? `${sanitize(options.dateLabel || "Emissão")}: ${sanitize(options.date)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(226, 232, 240);
  // Quebra de linha em vez de reticências (R8): nenhum dado do cabeçalho é truncado.
  const metaLines = (doc.splitTextToSize(metaLine, titleW) as string[]).slice(0, 2);
  // Título em 2 linhas (ex.: CAT "COMUNICAÇÃO DE ACIDENTE DE TRABALHO"): a linha
  // de número/revisão/data desce para não sobrepor a 2ª linha do título.
  const titleLineStep = 5.5;
  const metaY = logoY + 10.5 + Math.max(0, titleLines.length - 1) * titleLineStep;
  doc.text(metaLines, titleX, metaY);

  const rightX = margin + contentWidth;
  const statusText = sanitize(options.status);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  doc.text(statusText, rightX, logoY + 6, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(226, 232, 240);
  const secondaryStatus = ctx.isDraft
    ? statusText.trim().toLowerCase() === "rascunho"
      ? "Sem validade oficial"
      : "Rascunho"
    : sanitize(options.documentKindLabel || "Documento oficial");
  doc.text(secondaryStatus, rightX, logoY + 10.5, {
    align: "right",
  });

  ctx.y = Math.max(ctx.y, headerBottomY + 4);
}
