import type { Did } from '@/services/didsService';
import { getDidStatusLabel } from '../../../app/dashboard/dids/didMeta';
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
  drawDidBlueprint,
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

export async function generateDidPdf(
  did: Did,
  options?: PdfOptions,
): Promise<string | void> {
  const { jsPDF } = await import('jspdf');
  const { default: autoTable } = await import('jspdf-autotable');

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  applyWinAnsiFallbackToDoc(doc);
  const ctx = createPdfContext(doc, 'operational');
  ctx.isDraft = Boolean(options?.draftWatermark);

  const validationContext = ctx.isDraft
    ? { documentCode: null, token: null }
    : await resolveValidationContext('dids', did.id);
  const code =
    validationContext.documentCode ||
    buildDocumentCode('DID', did.id || did.titulo, did.data);

  // Fetch company logo if available
  const logoUrl = await resolveCompanyLogoDataUrl(did.company);
  const companyWithCnpj = did.company as
    | (Did['company'] & { cnpj?: string })
    | undefined;
  const companyName = resolveCompanyNameWithoutCnpj(
    did.company?.razao_social,
    companyWithCnpj?.cnpj,
  );

  ctx.y = applyInstitutionalDocumentHeader(ctx, {
    title: 'DIÁLOGO DO INÍCIO DO DIA',
    subtitle: '',
    code,
    codeLabel: 'Código',
    date: formatDate(did.data),
    dateLabel: 'Data',
    status: sanitize(getDidStatusLabel(did.status)),
    version: '1',
    company: sanitize(companyName),
    site: sanitize(did.site?.nome || did.site_id),
    logoUrl,
  });

  await drawDidBlueprint(
    ctx,
    autoTable,
    did,
    code,
    ctx.isDraft
      ? ''
      : buildValidationUrl(code, validationContext.token, {
          module: 'did',
        }),
  );

  applyFooterGovernance(ctx, {
    code,
    generatedAt: formatDateTime(new Date().toISOString()),
    draft: options?.draftWatermark ?? false,
  });

  const filename = buildPdfFilename('DID', sanitize(did.titulo), did.data);
  if (options?.save === false && options?.output === 'base64') {
    const docOutput = doc as unknown as PdfOutputDoc;
    return pdfDocToBase64(docOutput);
  }

  doc.save(filename);
}
