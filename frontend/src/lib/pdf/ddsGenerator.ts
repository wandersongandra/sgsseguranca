import { DDS_STATUS_LABEL, type Dds } from "@/services/ddsService";
import type { Signature } from "@/services/signaturesService";
import type { GovernedDocumentVideoAttachment } from "@/lib/videos/documentVideos";
import { pdfDocToBase64, type PdfOutputDoc } from "./pdfBase64";
import { resolveCompanyLogoDataUrl } from "./companyLogo";
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  buildDocumentCode,
  buildPdfFilename,
  buildValidationUrl,
  createPdfContext,
  drawDdsBlueprint,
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

export async function generateDdsPdf(
  dds: Dds,
  signatures: Signature[],
  videoAttachments: GovernedDocumentVideoAttachment[],
  options?: PdfOptions,
): Promise<string | void> {
  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, "operational");
  ctx.standardLayout = true;
  ctx.isDraft = Boolean(options?.draftWatermark);

  const code =
    dds.document_code || buildDocumentCode("DDS", dds.id || dds.tema, dds.data);
  const validationUrl = buildValidationUrl(code, dds.validation_token, {
    module: "dds",
    mode: "code",
  });

  // Fetch company logo if available
  const logoUrl = await resolveCompanyLogoDataUrl(dds.company);
  const companyWithCnpj = dds.company as
    | (Dds["company"] & { cnpj?: string })
    | undefined;
  const companyName = resolveCompanyNameWithoutCnpj(
    dds.company?.razao_social || dds.company_id,
    companyWithCnpj?.cnpj,
  );

  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: "DIÁLOGO DIÁRIO DE SEGURANÇA",
    subtitle: "",
    code,
    codeLabel: "Código",
    date: formatDate(dds.data),
    dateLabel: "Data",
    status: DDS_STATUS_LABEL[dds.status] ?? sanitize(dds.status),
    version: dds.version != null ? String(dds.version) : "1",
    company: sanitize(companyName),
    site: sanitize(dds.site?.nome || dds.site_id),
    logoUrl,
    compactOnRepeat: false,
  });

  await drawDdsBlueprint(
    ctx,
    autoTable,
    dds,
    signatures,
    videoAttachments,
    code,
    validationUrl,
  );

  applyFooterGovernance(ctx, {
    code,
    generatedAt: formatDateTime(
      dds.pdf_generated_at || new Date().toISOString(),
    ),
    issuer: dds.emitted_by?.nome,
    draft: options?.draftWatermark ?? false,
  });

  const filename = buildPdfFilename("DDS", sanitize(dds.tema), dds.data);
  if (options?.save === false && options?.output === "base64") {
    const docOutput = doc as unknown as PdfOutputDoc;
    return pdfDocToBase64(docOutput);
  }
  doc.save(filename);
}
