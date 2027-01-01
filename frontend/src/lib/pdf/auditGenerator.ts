import type { Audit } from "@/services/auditsService";
import { pdfDocToBase64, type PdfOutputDoc } from "./pdfBase64";
import { resolveCompanyLogoDataUrl } from "./companyLogo";
import { resolveValidationContext } from "./validationContext";
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  buildDocumentCode,
  buildPdfFilename,
  buildValidationUrl,
  createPdfContext,
  drawAuditBlueprint,
  formatDate,
  formatDateTime,
  resolveCompanyNameWithoutCnpj,
  sanitize,
} from "@/lib/pdf-system";

type PdfOptions = {
  save?: boolean;
  output?: "base64";
  draftWatermark?: boolean;
};

export async function generateAuditPdf(
  audit: Audit,
  options?: PdfOptions,
): Promise<void | { base64: string; filename: string }> {
  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
    compress: true,
  });
  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, "compliance");
  ctx.isDraft = Boolean(options?.draftWatermark);

  const validationContext = ctx.isDraft
    ? { documentCode: null, token: null }
    : await resolveValidationContext("audits", audit.id);
  const code =
    validationContext.documentCode ||
    buildDocumentCode("AUD", audit.id || audit.titulo);
  const statusLabel = options?.draftWatermark ? "Rascunho" : "Emitido";

  const logoUrl = await resolveCompanyLogoDataUrl(audit.company);

  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: "RELATÓRIO DE AUDITORIA",
    subtitle: "",
    code,
    codeLabel: "Código",
    date: formatDate(audit.data_auditoria),
    dateLabel: "Data",
    status: statusLabel,
    version: "1",
    company: resolveCompanyNameWithoutCnpj(
      audit.company?.razao_social,
      audit.company?.cnpj,
    ),
    site: sanitize(audit.site?.nome),
    logoUrl,
  });
  await drawAuditBlueprint(
    ctx,
    autoTable,
    audit,
    code,
    ctx.isDraft ? "" : buildValidationUrl(code, validationContext.token),
    { statusLabel },
  );

  applyFooterGovernance(ctx, {
    code,
    generatedAt: formatDateTime(new Date().toISOString()),
    draft: options?.draftWatermark ?? false,
  });

  const filename = buildPdfFilename("AUDITORIA", audit.titulo, audit.data_auditoria);
  if (options?.save === false && options?.output === "base64") {
    const output = doc as unknown as PdfOutputDoc;
    return { base64: pdfDocToBase64(output), filename };
  }
  doc.save(filename);
}
