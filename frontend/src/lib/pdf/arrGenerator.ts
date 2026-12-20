import type { Arr } from '@/services/arrsService';
import { pdfDocToBase64, type PdfOutputDoc } from './pdfBase64';
import { resolveCompanyLogoDataUrl } from './companyLogo';
import { resolveValidationContext } from './validationContext';
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  buildDocumentCode,
  buildPdfFilename,
  buildValidationUrl,
  createPdfContext,
  ARR_STATUS_LABEL,
  drawArrBlueprint,
  formatDate,
  formatDateTime,
  resolveCompanyNameWithoutCnpj,
  sanitize,
} from '@/lib/pdf-system';

type PdfOptions = {
  save?: boolean;
  output?: 'base64';
  draftWatermark?: boolean;
};

export async function generateArrPdf(
  arr: Arr,
  options?: PdfOptions,
): Promise<string | void> {
  const { jsPDF } = await import('jspdf');
  const { default: autoTable } = await import('jspdf-autotable');

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, 'operational');
  ctx.standardLayout = true;
  ctx.isDraft = Boolean(options?.draftWatermark);

  const validationContext = await resolveValidationContext('arrs', arr.id);
  const code =
    validationContext.documentCode ||
    arr.document_code ||
    buildDocumentCode('ARR', arr.id || arr.titulo, arr.data);

  const logoUrl = await resolveCompanyLogoDataUrl(arr.company);
  const companyWithCnpj = arr.company as
    | (Arr['company'] & { cnpj?: string })
    | undefined;
  const companyName = resolveCompanyNameWithoutCnpj(
    arr.company?.razao_social || arr.company_id,
    companyWithCnpj?.cnpj,
  );

  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: 'ANÁLISE DE RISCO RÁPIDA',
    subtitle: '',
    code,
    codeLabel: 'Código',
    date: formatDate(arr.data),
    dateLabel: 'Data',
    status: ARR_STATUS_LABEL[arr.status] ?? sanitize(arr.status),
    version: '1',
    company: sanitize(companyName),
    site: sanitize(arr.site?.nome || arr.site_id),
    logoUrl,
    compactOnRepeat: false,
  });

  await drawArrBlueprint(
    ctx,
    autoTable,
    arr,
    code,
    buildValidationUrl(code, validationContext.token, {
      module: 'arr',
    }),
  );

  applyFooterGovernance(ctx, {
    code,
    generatedAt: formatDateTime(arr.pdf_generated_at || new Date().toISOString()),
    issuer: arr.emitted_by?.nome,
    draft: options?.draftWatermark ?? false,
  });

  const filename = buildPdfFilename('ARR', sanitize(arr.titulo), arr.data);
  if (options?.save === false && options?.output === 'base64') {
    const docOutput = doc as unknown as PdfOutputDoc;
    return pdfDocToBase64(docOutput);
  }

  doc.save(filename);
}
