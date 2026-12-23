import { ptsService, type Pt } from "@/services/ptsService";
import type { Signature } from "@/services/signaturesService";
import { pdfDocToBase64, type PdfOutputDoc } from "./pdfBase64";
import { fetchImageAsDataUrl } from "./pdfFile";
import { resolveCompanyLogoDataUrl } from "./companyLogo";
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  buildDocumentCode,
  buildPdfFilename,
  buildValidationUrl,
  createPdfContext,
  drawPtBlueprint,
  formatDateTime,
  resolveCompanyNameWithoutCnpj,
  sanitize,
} from "@/lib/pdf-system";

type PdfOptions = {
  save?: boolean;
  output?: "base64";
  draftWatermark?: boolean;
};

async function resolvePtValidationData(
  pt: Pt,
  code: string,
  isDraft: boolean,
): Promise<{ validationUrl: string; finalPdfHash: string | null }> {
  if (isDraft) {
    return { validationUrl: "", finalPdfHash: null };
  }
  let validationToken: string | null = null;
  let finalPdfHash: string | null = pt.final_pdf_hash_sha256 ?? null;
  if (pt.id) {
    try {
      const context = await ptsService.getValidationContext(pt.id);
      validationToken = context.token ?? null;
      finalPdfHash = context.finalPdfHash ?? finalPdfHash;
    } catch {
      // silencioso: mantém geração resiliente
    }
  }
  return {
    validationUrl: buildValidationUrl(code, validationToken, {
      module: "pt",
      mode: "code",
    }),
    finalPdfHash,
  };
}

function createPtEvidencePhotoResolver(ptId?: string) {
  return async (photoIndex: number): Promise<string | null> => {
    if (!ptId) return null;
    try {
      const access = await ptsService.getEvidencePhotoAccess(ptId, photoIndex);
      if (!access.url) return null;
      return await fetchImageAsDataUrl(access.url);
    } catch {
      return null;
    }
  };
}

export async function generatePtPdf(
  pt: Pt,
  signatures: Signature[],
  options?: PdfOptions,
): Promise<void | { base64: string; filename: string }> {
  const { jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, "compliance");
  ctx.isDraft = options?.draftWatermark ?? false;

  const code =
    String(pt.numero || "").trim() ||
    buildDocumentCode("PT", pt.id || pt.titulo, pt.data_hora_inicio);

  const { validationUrl, finalPdfHash } = await resolvePtValidationData(
    pt,
    code,
    ctx.isDraft,
  );

  const company = (
    pt as Pt & {
      company?: { logo_url?: string; razao_social?: string; cnpj?: string };
    }
  ).company;
  const logoUrl = await resolveCompanyLogoDataUrl(company);

  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: "PERMISSÃO DE TRABALHO",
    subtitle: "",
    code,
    codeLabel: "Número da PT",
    date: formatDateTime(pt.data_hora_inicio),
    status: sanitize(pt.status),
    version: "1",
    company:
      resolveCompanyNameWithoutCnpj(company?.razao_social, company?.cnpj) ||
      "Empresa",
    site: sanitize(pt.site?.nome),
    logoUrl,
  });

  await drawPtBlueprint(ctx, autoTable, pt, signatures, code, validationUrl, {
    resolveEvidencePhotoDataUrl: createPtEvidencePhotoResolver(pt.id),
    finalPdfHash,
  });

  applyFooterGovernance(ctx, {
    code,
    generatedAt: formatDateTime(new Date().toISOString()),
    draft: ctx.isDraft,
  });

  const filename = buildPdfFilename("PT", sanitize(pt.numero || code), pt.data_hora_inicio);
  if (options?.save === false && options?.output === "base64") {
    const output = doc as unknown as PdfOutputDoc;
    return { base64: pdfDocToBase64(output), filename };
  }
  doc.save(filename);
}
