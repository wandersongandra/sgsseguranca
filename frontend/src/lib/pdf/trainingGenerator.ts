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
  if (!training.data_vencimento) return "Válido";

  const expiryDate = new Date(training.data_vencimento);
  if (Number.isNaN(expiryDate.getTime())) return "Válido";

  const remainingDays = Math.ceil(
    (expiryDate.getTime() - Date.now()) / 86400000,
  );

  if (remainingDays < 0) return "Vencido";
  if (remainingDays <= 30) return `Vence em ${remainingDays} dias`;
  return "Válido";
}

export async function generateTrainingPdf(
  training: Training,
  signatures: Signature[],
  options?: PdfOptions,
): Promise<void | { base64: string; filename: string }> {
  const { jsPDF } = await import('jspdf');
  const { default: autoTable } = await import('jspdf-autotable');

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, 'training');
  ctx.isDraft = Boolean(options?.draftWatermark);
  ctx.standardLayout = true;

  const validationContext = await resolveValidationContext(
    'trainings',
    training.id,
  );
  const code =
    validationContext.documentCode ||
    buildDocumentCode('TRN', training.id || training.nr_codigo || training.nome);

  // Fetch company logo if available
  const logoUrl = await resolveCompanyLogoDataUrl(training.company);

  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: "COMPROVANTE DE TREINAMENTO",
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
    compactOnRepeat: false,
  });
  await drawTrainingBlueprint(
    ctx,
    autoTable,
    training,
    signatures,
    code,
    buildValidationUrl(code, validationContext.token),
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
