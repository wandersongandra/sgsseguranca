import {
  escapeInstitutionalPdfHtml,
  formatHtmlUrlWithBreakOpportunities,
} from '../../shared/services/pdf-institutional-template';
import {
  extractSafeInlineSignatureImageDataUri,
  isLgpdErasedPersonName,
  resolveServerSignatureTypeLabel,
} from '../../shared/services/pdf-signature-labels';
import {
  extractCompanyCnpj,
  resolveCompanyNameWithoutCnpj,
  resolveSafeDisplayName,
} from '../../shared/services/pdf-standard-jspdf';

export interface EpiAssignmentPdfData {
  id: string;
  company_id: string;
  site_id?: string | null;
  quantidade: number;
  ca?: string | null;
  validade_ca?: Date | string | null;
  entregue_em: Date | string;
  observacoes?: string | null;
  nome_trabalhador?: string | null;
  company?: { razao_social?: string | null; cnpj?: string | null } | null;
  site?: { nome?: string | null } | null;
  user?: { nome?: string | null } | null;
  epi?: { nome?: string | null } | null;
  assinatura_entrega?: {
    signer_name?: string;
    signature_data?: string | null;
    signature_type?: string;
    signature_hash?: string;
    timestamp_issued_at?: string;
    timestamp_authority?: string;
    timestamp_token_version?: string;
  } | null;
}

export interface EpiAssignmentPdfRenderOptions {
  logoDataUri?: string | null;
  generatedAt?: Date | string;
  validationUrl?: string | null;
  qrDataUri?: string | null;
}

export function buildEpiDocumentCode(id: string): string {
  return `EPI-${id.replace(/-/g, '').slice(0, 16).toUpperCase()}`;
}

function formatCnpj(value?: string | null): string {
  if (!value) return '-';
  const digits = value.replace(/\D/g, '');
  if (digits.length !== 14) return value;
  return digits.replace(
    /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
    '$1.$2.$3/$4-$5',
  );
}

/**
 * Date-only calendar values (YYYY-MM-DD or Date from a SQL DATE column) must
 * never be shifted by timezone conversion.
 */
function formatCalendarDate(value: Date | string | null | undefined): string {
  if (!value) return '-';
  if (typeof value === 'string') {
    const isoDate = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoDate) {
      return `${isoDate[3]}/${isoDate[2]}/${isoDate[1]}`;
    }
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const year = date.getUTCFullYear();
  return `${day}/${month}/${year}`;
}

export function formatEpiInstantDateTime(
  value: Date | string | null | undefined,
): string {
  if (!value) return '-';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const byType = new Map(parts.map((part) => [part.type, part.value]));
  return `${byType.get('day')}/${byType.get('month')}/${byType.get('year')} ${byType.get('hour')}:${byType.get('minute')}`;
}

function renderKeyValueRows(
  fields: Array<{ label: string; value: unknown; mono?: boolean }>,
): string {
  const esc = escapeInstitutionalPdfHtml;
  const rows: string[] = [];
  for (let i = 0; i < fields.length; i += 2) {
    const left = fields[i];
    const right = fields[i + 1];
    rows.push(`<tr>
      <td>
        <span class="meta-label">${esc(left.label)}</span>
        <span class="meta-value${left.mono ? ' mono' : ''}">${esc(left.value)}</span>
      </td>
      <td>
        ${
          right
            ? `<span class="meta-label">${esc(right.label)}</span><span class="meta-value${right.mono ? ' mono' : ''}">${esc(right.value)}</span>`
            : ''
        }
      </td>
    </tr>`);
  }
  return rows.join('');
}

function isEpiPinSignature(
  signature?: EpiAssignmentPdfData['assinatura_entrega'],
): boolean {
  if (!signature) return false;
  if (
    String(signature.signature_type || '')
      .trim()
      .toLowerCase() === 'hmac'
  ) {
    return true;
  }
  const raw = String(signature.signature_data || '').trim();
  return !raw.startsWith('data:image/') && /^[a-f0-9]{64}$/i.test(raw);
}

function isAnonymisedWorker(assignment: EpiAssignmentPdfData): boolean {
  const signature = assignment.assinatura_entrega;
  return Boolean(
    assignment.nome_trabalhador ||
    isLgpdErasedPersonName(assignment.user?.nome) ||
    isLgpdErasedPersonName(signature?.signer_name) ||
    isLgpdErasedPersonName(signature?.signature_data),
  );
}

const EPI_VARIANT_B_CSS = `
  @page {
    size: A4 portrait;
    margin: 12mm 14mm 18mm;
  }
  :root {
    color-scheme: light;
    --ink: #0F172A;
    --brand: #1F4E79;
    --text-secondary: #334155;
    --muted: #64748B;
    --border: #CBD5E1;
    --surface: #F8FAFC;
    --white: #FFFFFF;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--white);
    color: var(--ink);
    font-family: "Liberation Sans", "DejaVu Sans", sans-serif;
    font-size: 9pt;
    line-height: 1.4;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .doc-shell {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  .doc-shell > thead { display: table-header-group; }
  .doc-shell > thead > tr > td,
  .doc-shell > tbody > tr > td { padding: 0; }
  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 5mm;
    background: var(--brand);
    color: var(--white);
    padding: 3.6mm 4.5mm;
    margin-bottom: 5mm;
    border-radius: 1.4px;
  }
  .header-left {
    display: flex;
    align-items: center;
    gap: 4mm;
    min-width: 0;
    flex: 1 1 auto;
  }
  .header-logo-plate {
    flex: 0 0 auto;
    background: var(--white);
    border-radius: 1.4px;
    padding: 1.4mm 2.2mm;
    display: flex;
    align-items: center;
    justify-content: center;
    max-width: 45mm;
    max-height: 14mm;
  }
  .header-logo {
    max-width: 40mm;
    max-height: 11mm;
    width: auto;
    height: auto;
    object-fit: contain;
    display: block;
  }
  .header-company-fallback {
    flex: 0 0 auto;
    max-width: 45mm;
    font-size: 8.2pt;
    font-weight: 700;
    color: var(--white);
    line-height: 1.2;
    padding-right: 3mm;
    border-right: 0.5pt solid rgba(255, 255, 255, 0.25);
  }
  .header-title-block { min-width: 0; }
  .header-title-block h1 {
    margin: 0 0 1mm;
    font-size: 13pt;
    line-height: 1.15;
    font-weight: 700;
    letter-spacing: 0.01em;
    color: var(--white);
  }
  .header-meta {
    font-size: 7.4pt;
    color: #E2E8F0;
    line-height: 1.3;
  }
  .header-status {
    flex: 0 0 auto;
    text-align: right;
  }
  .header-status strong {
    display: block;
    font-size: 8.4pt;
    font-weight: 700;
    color: var(--white);
    line-height: 1.2;
  }
  .header-status span {
    display: block;
    font-size: 7pt;
    color: #E2E8F0;
    margin-top: 0.6mm;
  }
  .section {
    margin-bottom: 5mm;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .section-bar {
    background: var(--brand);
    color: var(--white);
    font-size: 8.4pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 1.8mm 3mm;
    border-radius: 1.4px 1.4px 0 0;
  }
  .meta-table {
    width: 100%;
    border-collapse: collapse;
    border: 0.5pt solid var(--border);
    border-top: 0;
    table-layout: fixed;
  }
  .meta-table tr {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .meta-table td {
    width: 50%;
    padding: 2mm 3mm;
    border-right: 0.5pt solid var(--border);
    border-bottom: 0.5pt solid var(--border);
    vertical-align: top;
    background: var(--white);
  }
  .meta-table td:last-child { border-right: 0; }
  .meta-table tr:last-child td { border-bottom: 0; }
  .meta-label {
    display: block;
    font-size: 7pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
    margin-bottom: 0.8mm;
  }
  .meta-value {
    display: block;
    font-size: 8.6pt;
    font-weight: 600;
    color: var(--ink);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .narrative-box {
    border: 0.5pt solid var(--border);
    border-top: 0;
    padding: 2.5mm 3mm;
    font-size: 8.6pt;
    line-height: 1.45;
    color: var(--text-secondary);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--white);
  }
  .worker-signature-box {
    border: 0.5pt solid var(--border);
    border-top: 0;
    padding: 4mm 6mm 3.5mm;
    background: var(--white);
    text-align: center;
  }
  .signature-proof-slot {
    min-height: 16mm;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 1.5mm;
  }
  .signature-image {
    max-width: 70mm;
    max-height: 15mm;
    width: auto;
    height: auto;
    object-fit: contain;
    display: block;
  }
  .signature-pin-badge {
    display: inline-block;
    border: 0.6pt solid var(--brand);
    border-radius: 1.4px;
    padding: 1.4mm 4mm;
    font-size: 7.8pt;
    font-weight: 700;
    color: var(--brand);
    letter-spacing: 0.03em;
  }
  .signature-text-proof {
    font-size: 8pt;
    font-weight: 600;
    color: var(--muted);
  }
  .signature-line {
    width: 82mm;
    max-width: 100%;
    margin: 0 auto 2mm;
    border-top: 0.6pt solid #94A3B8;
  }
  .signature-name {
    font-size: 9pt;
    font-weight: 700;
    color: var(--ink);
    line-height: 1.3;
  }
  .signature-meta {
    margin-top: 0.8mm;
    font-size: 7.4pt;
    color: var(--text-secondary);
    line-height: 1.35;
  }
  .validation-box {
    border: 0.5pt solid var(--border);
    border-top: 0;
    padding: 3mm 3.5mm;
    background: var(--white);
  }
  .validation-inline {
    display: flex;
    align-items: flex-start;
    gap: 3.5mm;
  }
  .validation-qr {
    width: 23mm;
    height: 23mm;
    flex: 0 0 auto;
    display: block;
    border: 0.5pt solid var(--border);
    padding: 0.8mm;
    background: var(--white);
  }
  .validation-copy {
    display: flex;
    flex-direction: column;
    gap: 1mm;
    font-size: 7.6pt;
    line-height: 1.35;
    color: var(--text-secondary);
    min-width: 0;
    flex: 1 1 auto;
  }
  .validation-copy strong {
    color: var(--ink);
    font-size: 8.2pt;
    white-space: nowrap;
  }
  .validation-url {
    font-family: "Liberation Mono", "DejaVu Sans Mono", monospace;
    font-size: 6.5pt;
    color: var(--ink);
    overflow-wrap: anywhere;
  }
  .mono {
    font-family: "Liberation Mono", "DejaVu Sans Mono", monospace;
    font-size: 7.6pt;
  }
`;

function renderEpiSignatureProofHtml(assignment: EpiAssignmentPdfData): string {
  const esc = escapeInstitutionalPdfHtml;
  const signature = assignment.assinatura_entrega;
  if (isAnonymisedWorker(assignment)) {
    return '<div class="signature-text-proof">Assinatura registrada</div>';
  }
  if (isEpiPinSignature(signature)) {
    return '<div class="signature-pin-badge">PIN confirmado</div>';
  }
  const inlineImage = extractSafeInlineSignatureImageDataUri(
    signature?.signature_data,
  );
  if (inlineImage) {
    return `<img class="signature-image" src="${esc(inlineImage)}" alt="Assinatura do trabalhador" />`;
  }
  const normalizedSigType = String(signature?.signature_type || '')
    .trim()
    .toLowerCase();
  if (
    normalizedSigType === 'acknowledgement' ||
    normalizedSigType === 'simple'
  ) {
    return '<div class="signature-text-proof">Aceite eletrônico</div>';
  }
  return '<div class="signature-text-proof">Assinatura registrada</div>';
}

export function buildEpiAssignmentPdfHtml(
  assignment: EpiAssignmentPdfData,
  documentCode = buildEpiDocumentCode(assignment.id),
  options: EpiAssignmentPdfRenderOptions = {},
): string {
  const esc = escapeInstitutionalPdfHtml;
  const signature = assignment.assinatura_entrega;
  const rawCnpj = extractCompanyCnpj(
    assignment.company?.razao_social,
    assignment.company?.cnpj,
  );
  const formattedCnpj = rawCnpj ? formatCnpj(rawCnpj) : '-';
  const companyName =
    resolveCompanyNameWithoutCnpj(assignment.company?.razao_social, rawCnpj) ||
    resolveSafeDisplayName(assignment.company_id);
  const workerName =
    assignment.nome_trabalhador ||
    assignment.user?.nome ||
    signature?.signer_name ||
    '-';
  const signerDisplayName =
    assignment.nome_trabalhador ||
    signature?.signer_name ||
    assignment.user?.nome ||
    '-';
  const emissionDateTime = formatEpiInstantDateTime(
    options.generatedAt || assignment.entregue_em,
  );
  const signatureDateTime = formatEpiInstantDateTime(
    signature?.timestamp_issued_at || assignment.entregue_em,
  );
  const signatureTypeLabel = resolveServerSignatureTypeLabel(
    signature?.signature_type,
  );

  const logoBlock = options.logoDataUri
    ? `<div class="header-logo-plate"><img class="header-logo" src="${esc(options.logoDataUri)}" alt="Logo da empresa" /></div>`
    : `<div class="header-company-fallback">${esc(companyName)}</div>`;

  const identificationRows = renderKeyValueRows([
    { label: 'Empresa', value: companyName },
    { label: 'CNPJ', value: formattedCnpj },
    { label: 'Obra', value: resolveSafeDisplayName(assignment.site?.nome) },
    { label: 'Trabalhador', value: workerName },
    { label: 'Equipamento', value: assignment.epi?.nome },
    { label: 'Quantidade', value: assignment.quantidade },
    { label: 'C.A.', value: assignment.ca },
    {
      label: 'Validade do C.A.',
      value: formatCalendarDate(assignment.validade_ca),
    },
    {
      label: 'Data da entrega',
      value: formatEpiInstantDateTime(assignment.entregue_em),
    },
    { label: 'Status', value: 'Emitido' },
  ]);

  const signatureProofHtml = renderEpiSignatureProofHtml(assignment);

  const qrBlock = options.qrDataUri
    ? `<img class="validation-qr" src="${esc(options.qrDataUri)}" alt="QR Code para validação pública" />`
    : '';
  const urlBlock = options.validationUrl
    ? `<div class="validation-url">${formatHtmlUrlWithBreakOpportunities(options.validationUrl)}</div>`
    : '';

  return `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><style>${EPI_VARIANT_B_CSS}</style></head>
<body>
  <table class="doc-shell">
    <thead>
      <tr>
        <td>
          <header class="doc-header">
            <div class="header-left">
              ${logoBlock}
              <div class="header-title-block">
                <h1>FICHA DE ENTREGA DE EPI</h1>
                <div class="header-meta">Código: ${esc(documentCode)} · Rev. 1 · Emissão: ${esc(emissionDateTime)}</div>
              </div>
            </div>
            <div class="header-status">
              <strong>Emitido</strong>
              <span>Documento oficial</span>
            </div>
          </header>
        </td>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>
          <section class="section">
            <div class="section-bar">Identificação</div>
            <table class="meta-table"><tbody>${identificationRows}</tbody></table>
          </section>

          <section class="section">
            <div class="section-bar">Observações</div>
            <div class="narrative-box">${esc(assignment.observacoes)}</div>
          </section>

          <section class="section">
            <div class="section-bar">Assinatura do trabalhador</div>
            <div class="worker-signature-box">
              <div class="signature-proof-slot">${signatureProofHtml}</div>
              <div class="signature-line"></div>
              <div class="signature-name">${esc(signerDisplayName)}</div>
              <div class="signature-meta">${esc(signatureTypeLabel)} · ${esc(signatureDateTime)}</div>
            </div>
          </section>

          <section class="section">
            <div class="section-bar">Validação e autenticidade</div>
            <div class="validation-box">
              <div class="validation-inline">
                ${qrBlock}
                <div class="validation-copy">
                  <div>Confira esta ficha de EPI pelo QR Code ou pelo link.</div>
                  <strong>Código: ${esc(documentCode)}</strong>
                  ${urlBlock}
                </div>
              </div>
            </div>
          </section>
        </td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;
}
