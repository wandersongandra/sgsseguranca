import { escapeInstitutionalPdfHtml } from '../../shared/services/pdf-institutional-template';
import {
  extractCompanyCnpj,
  resolveCompanyNameWithoutCnpj,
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
  company?: { razao_social?: string | null; cnpj?: string | null } | null;
  site?: { nome?: string | null } | null;
  user?: { nome?: string | null } | null;
  epi?: { nome?: string | null } | null;
  assinatura_entrega?: {
    signer_name?: string;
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

const EPI_SIGNATURE_TYPE_LABELS: Record<string, string> = {
  drawn: 'Assinatura desenhada',
  draw: 'Assinatura desenhada',
  digital: 'Assinatura digital',
  simple: 'Assinatura simples',
  hmac: 'Assinatura eletrônica por PIN',
  upload: 'Assinatura anexada',
  facial: 'Validação facial',
};

function formatEpiSignatureType(type?: string | null): string {
  const normalized = String(type || '')
    .trim()
    .toLowerCase();
  if (!normalized) return '-';
  return EPI_SIGNATURE_TYPE_LABELS[normalized] || String(type).trim();
}

function formatInstantDateTime(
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

const EPI_VARIANT_B_CSS = `
  @page {
    size: A4 portrait;
    margin: 12mm 14mm 16mm;
  }
  :root {
    color-scheme: light;
    --ink: #0F172A;
    --navy: #102033;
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
    background: var(--navy);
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
    color: #CBD5E1;
    line-height: 1.3;
  }
  .header-status-box {
    flex: 0 0 auto;
    background: var(--brand);
    border-radius: 1.4px;
    padding: 2mm 3.2mm;
    text-align: right;
  }
  .header-status-box strong {
    display: block;
    font-size: 8.4pt;
    font-weight: 700;
    color: var(--white);
    line-height: 1.2;
  }
  .header-status-box span {
    display: block;
    font-size: 6.8pt;
    color: #CBD5E1;
    margin-top: 0.6mm;
  }
  .section {
    margin-bottom: 4.5mm;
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
    font-size: 6.8pt;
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
  .validation-box {
    border: 0.5pt solid var(--border);
    border-top: 0;
    padding: 2.8mm 3mm;
    background: var(--white);
  }
  .validation-inline {
    display: flex;
    align-items: center;
    gap: 3.5mm;
    margin-bottom: 2.2mm;
  }
  .validation-qr {
    width: 18mm;
    height: 18mm;
    flex: 0 0 auto;
    display: block;
  }
  .validation-copy {
    display: flex;
    flex-direction: column;
    gap: 0.9mm;
    font-size: 7.6pt;
    line-height: 1.35;
    color: var(--text-secondary);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .validation-copy strong {
    color: var(--ink);
    font-size: 8.2pt;
  }
  .validation-url {
    font-family: "Liberation Mono", "DejaVu Sans Mono", monospace;
    font-size: 6.7pt;
    color: var(--ink);
    overflow-wrap: anywhere;
    word-break: break-all;
  }
  .governance-note {
    font-size: 7.8pt;
    color: var(--text-secondary);
    line-height: 1.4;
    padding-top: 1.8mm;
    border-top: 0.5pt solid var(--border);
  }
  .integrity {
    margin-top: 1.6mm;
    font-size: 6.8pt;
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .mono {
    font-family: "Liberation Mono", "DejaVu Sans Mono", monospace;
    font-size: 7.6pt;
  }
`;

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
    assignment.company_id;
  const emissionDateTime = formatInstantDateTime(
    options.generatedAt || assignment.entregue_em,
  );

  const logoBlock = options.logoDataUri
    ? `<div class="header-logo-plate"><img class="header-logo" src="${esc(options.logoDataUri)}" alt="Logo da empresa" /></div>`
    : `<div class="header-company-fallback">${esc(companyName)}</div>`;

  const identificationRows = renderKeyValueRows([
    { label: 'Empresa', value: companyName },
    { label: 'CNPJ', value: formattedCnpj },
    { label: 'Obra', value: assignment.site?.nome },
    { label: 'Trabalhador', value: assignment.user?.nome },
    { label: 'Equipamento', value: assignment.epi?.nome },
    { label: 'Quantidade', value: assignment.quantidade },
    { label: 'C.A.', value: assignment.ca },
    {
      label: 'Validade do C.A.',
      value: formatCalendarDate(assignment.validade_ca),
    },
    {
      label: 'Data da entrega',
      value: formatInstantDateTime(assignment.entregue_em),
    },
    { label: 'Status', value: 'Emitido' },
  ]);

  const signatureRows = renderKeyValueRows([
    {
      label: 'Signatário',
      value: signature?.signer_name || assignment.user?.nome,
    },
    { label: 'Tipo', value: formatEpiSignatureType(signature?.signature_type) },
    {
      label: 'Hash da assinatura',
      value: signature?.signature_hash,
      mono: true,
    },
    {
      label: 'Carimbo emitido em',
      value: formatInstantDateTime(signature?.timestamp_issued_at),
    },
    { label: 'Autoridade do carimbo', value: signature?.timestamp_authority },
    { label: 'Versão do carimbo', value: signature?.timestamp_token_version },
  ]);

  const qrBlock = options.qrDataUri
    ? `<img class="validation-qr" src="${esc(options.qrDataUri)}" alt="QR Code para validação pública" />`
    : '';
  const urlBlock = options.validationUrl
    ? `<div>Validar no portal público:</div><div class="validation-url">${esc(options.validationUrl)}</div>`
    : `<div>Validação disponível pelo código documental no portal público do SGS.</div>`;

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
            <div class="header-status-box">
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
            <div class="section-bar">Prova de assinatura</div>
            <table class="meta-table"><tbody>${signatureRows}</tbody></table>
          </section>

          <section class="section">
            <div class="section-bar">Validação e autenticidade</div>
            <div class="validation-box">
              <div class="validation-inline">
                ${qrBlock}
                <div class="validation-copy">
                  <strong>Código: ${esc(documentCode)}</strong>
                  <div>Emitido em ${esc(emissionDateTime)}</div>
                  ${urlBlock}
                </div>
              </div>
              <div class="governance-note">Este PDF é um snapshot imutável da entrega registrada. Dados brutos da assinatura não são incorporados ao documento.</div>
              <div class="integrity">Tenant resolvido no servidor: ${esc(assignment.company_id)} - Ficha: ${esc(assignment.id)}</div>
            </div>
          </section>
        </td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;
}
