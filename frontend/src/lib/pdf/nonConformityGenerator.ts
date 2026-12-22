import type { NonConformity } from "@/services/nonConformitiesService";
import { NC_STATUS_LABEL, NcStatus } from "@/services/nonConformitiesService";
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
  drawNcBlueprint,
  extractCompanyCnpj,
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

export async function generateNonConformityPdf(
  nc: NonConformity,
  options?: PdfOptions,
): Promise<void | { base64: string; filename: string }> {
  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, "compliance");
  ctx.isDraft = Boolean(options?.draftWatermark);
  ctx.standardLayout = true;

  const validationContext = await resolveValidationContext(
    "nonconformities",
    nc.id,
  );
  const code =
    validationContext.documentCode ||
    buildDocumentCode("NC", nc.id || nc.codigo_nc);

  const company = (
    nc as NonConformity & {
      company?: { razao_social?: string; cnpj?: string; logo_url?: string };
    }
  ).company;
  const logoUrl = await resolveCompanyLogoDataUrl(company);
  const companyCnpj = extractCompanyCnpj(company?.razao_social, company?.cnpj);
  const companyName =
    resolveCompanyNameWithoutCnpj(company?.razao_social, companyCnpj) ||
    sanitize(nc.company_id);
  const statusLabel = NC_STATUS_LABEL[nc.status as NcStatus] ?? sanitize(nc.status);

  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: "RELATÓRIO DE NÃO CONFORMIDADE",
    subtitle: "",
    code,
    codeLabel: "Código",
    date: formatDate(nc.data_identificacao),
    dateLabel: "Data",
    status: statusLabel,
    version: "1",
    company: companyName,
    site: sanitize(nc.site?.nome || nc.local_setor_area),
    logoUrl,
    compactOnRepeat: false,
  });
  await drawNcBlueprint(
    ctx,
    autoTable,
    nc,
    code,
    buildValidationUrl(code, validationContext.token),
  );

  applyFooterGovernance(ctx, {
    code,
    generatedAt: formatDateTime(new Date().toISOString()),
    draft: options?.draftWatermark ?? false,
  });

  const filename = buildPdfFilename(
    "NC",
    sanitize(nc.codigo_nc || code),
    nc.data_identificacao,
  );
  if (options?.save === false && options?.output === "base64") {
    return { base64: pdfDocToBase64(doc as PdfOutputDoc), filename };
  }
  doc.save(filename);
}
