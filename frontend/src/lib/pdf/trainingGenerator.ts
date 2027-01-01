import type { Training } from '@/services/trainingsService';
import type { Signature } from '@/services/signaturesService';
import { pdfDocToBase64, type PdfOutputDoc } from './pdfBase64';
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
  drawTrainingBlueprint,
  formatDate,
  formatDateTime,
  resolveCompanyNameWithoutCnpj,
} from '@/lib/pdf-system';

type PdfOptions = {
  save?: boolean;
  output?: 'base64';
  draftWatermark?: boolean;
};

export function resolveTrainingStatusLabel(training: Training): string {
  const formatted = formatDate(training.data_vencimento);
  if (!formatted || formatted === "-") return "Sem validade";
  return `Válido até ${formatted}`;
}

export function resolveTrainingDocumentTitle(training: Training): string {
  return training.certificate_readiness?.eligibleForCertificate
    ? "CERTIFICADO DE TREINAMENTO"
    : "COMPROVANTE DE TREINAMENTO";
}

export async function generateTrainingPdf(
  training: Training,
  signatures: Signature[],
  options?: PdfOptions,
): Promise<void | { base64: string; filename: string }> {
  const { jsPDF } = await import('jspdf');
  const { default: autoTable } = await import('jspdf-autotable');

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, 'training');
  ctx.isDraft = Boolean(options?.draftWatermark);

  const validationContext = ctx.isDraft
    ? { documentCode: null, token: null }
    : await resolveValidationContext('trainings', training.id);
  const code =
    validationContext.documentCode ||
    buildDocumentCode('TRN', training.id || training.nr_codigo || training.nome);

  // Fetch company logo if available
  const logoUrl = await resolveCompanyLogoDataUrl(training.company);

  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: resolveTrainingDocumentTitle(training),
    subtitle: "",
    code,
    codeLabel: "Código",
    date: formatDate(training.data_conclusao),
    dateLabel: "Data",
    status: resolveTrainingStatusLabel(training),
    version: "1",
    company: resolveCompanyNameWithoutCnpj(
      training.company?.razao_social,
      training.company?.cnpj,
    ),
    site: "-",
    logoUrl,
  });
  await drawTrainingBlueprint(
    ctx,
    autoTable,
    training,
    signatures,
    code,
    ctx.isDraft ? '' : buildValidationUrl(code, validationContext.token),
  );
  applyFooterGovernance(ctx, {
    code,
    generatedAt: formatDateTime(new Date().toISOString()),
    draft: options?.draftWatermark ?? false,
  });

  const filename = buildPdfFilename('TREINAMENTO', `${training.nome}_${training.user?.nome ?? 'colaborador'}`, training.data_conclusao);
  if (options?.save === false && options?.output === 'base64') {
    const docOutput = doc as unknown as PdfOutputDoc;
    return { base64: pdfDocToBase64(docOutput), filename };
  }
  doc.save(filename);
}
