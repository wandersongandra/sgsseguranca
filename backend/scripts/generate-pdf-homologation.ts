import * as fs from 'fs';
import * as path from 'path';
import { performance } from 'node:perf_hooks';
import { PDFParse } from 'pdf-parse';
import {
  syntheticCnpj,
  syntheticCpf,
} from '../test/flows/synthetic-identifiers';
import { SYNTHETIC_SIGNATURE_DATA_URL } from '../test/flows/synthetic-signature';
import { evaluateTrainingCertificateReadiness } from '../src/modules/trainings/training-certificate-readiness';
import {
  PT_CHECKLIST_CATALOG,
  type PtChecklistFieldName,
} from '../src/modules/pts/pt-checklist-rules';
import type { RdoPdfSource } from '../src/modules/rdos/rdo-official-pdf';

// Relógio congelado para todas as amostras de navegador da galeria.
const FROZEN_CLOCK_ISO = '2026-12-22T12:00:00.000Z';
const RealDate = globalThis.Date;
const FROZEN_CLOCK_MS = RealDate.parse(FROZEN_CLOCK_ISO);
const isoOffset = (deltaMs = 0): string =>
  new RealDate(FROZEN_CLOCK_MS + deltaMs).toISOString();

function installFrozenClock(): void {
  const FrozenDate = new Proxy(RealDate, {
    construct(target, argArray, newTarget) {
      if (argArray.length === 0) {
        return Reflect.construct(target, [FROZEN_CLOCK_MS], newTarget);
      }
      return Reflect.construct(target, argArray, newTarget);
    },
    apply() {
      return new RealDate(FROZEN_CLOCK_MS).toString();
    },
    get(target, prop, receiver) {
      if (prop === 'now') {
        return () => FROZEN_CLOCK_MS;
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  globalThis.Date = FrozenDate;
}

installFrozenClock();

// Homologation is a standalone Node process, so it has no browser origin.
process.env.NEXT_PUBLIC_APP_URL ??= 'https://app.sgsseguranca.invalid';
process.env.NEXT_PUBLIC_API_URL ??= 'https://app.sgsseguranca.invalid';

const rdoEvidenceImage =
  'data:image/jpeg;base64,' +
  [
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBAUEBAYFBQUGBgYHCQ4JCQgICRINDQoOFRIWFhUSFBQXGiEcFxgfGRQUHScdHyIjJSUlFhwpLCgkKyEkJST/',
    '2wBDAQYGBgkICREJCREkGBQYJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCT/wAARCAAeADIDASIAAhEBAxEB/8QA',
    'HwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkK',
    'FhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXG',
    'x8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAEC',
    'AxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOE',
    'hYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCWysvCej+C',
    'PD+p6n4Y/tW71L7T5kn26WHHly7RwuR0I7Dp71B/bHgX/on/AP5WJ/8ACjWP+SbeCv8At/8A/R4rPg8J6xNDHPJapZwyqHhkvp47VZlIzmMysocYI5XOMjPU',
    'V9XRpU5Q5pvq+rXV+Z8lVqVFPlgui6J9F5Gh/bHgX/on/wD5WJ/8KP7Y8C/9E/8A/KxP/hVL7F4fsObrVJ9UcciLTozFGw6YMsqhlYcnAiYEYGeTtP8AhJfs',
    'fy6Pptlp2OBPs864OPut5kmdjjruiEfJzgYXGn1em/hT+9r9b/gR7ea+Jr7k/wBLfidDZWHh6/tkvIvhfOtk+cXk2rzRW/BxzK+EHIxyevHXitfw/ofw21nV',
    '4NIk0CAXtxuCrZ6hcTpEyqWYO52L2wDGZAcHkDBPmd7fXWpXL3V7cz3VxJjfLM5d2wMDJPJ4AH4V1Hwn/wCSgaV/22/9EvWdbCqNOUrtWT6v9WaUcS5VIxsn',
    'drov0R5tRRRUCPevDOoWmhfBKw1y4sPtctl5nlGOYwTJvuih2SqNyZzzt6gYPBrhZ/HnhG6mknn8BvLNKxd5H1qZmdickkkZJJ707RfilY2PgiHwlqXhr+0r',
    'RN3mN9uaHzMymQfdTIwSO/b8Kpf8JX4F/wCid/8AlZn/AMK8qpSxSm3Sdl6nXUnGSik1oluuv3M6LwbqXgzxb4ks9F/4Qj7J9p3/AL7+1Jn27UZvu4Gfu469',
    '60fE8Pgzw5rlzpf/AAh/2jyNn7z+0pk3bkDdOcdcda5nRviJ4U8P6lDqWm+Avs93Du8uT+15W25UqeGUjoT2qzqnxV8O6zfS3194G865lxvf+1ZFzgADgIB0',
    'ArlxVLNJU0qFS0r9X0/E78tqYCnJ/XYqS8l6enmWP7W8Gf8AQj/+VWb/AArtfhlaeGdW1C41DT/Dv9m3Wn7dkn22SbPmB1PBwOgPr1rzj/hYPhL/AKEH/wAq',
    '8v8A8TWpofxo0jw5539l+DPs/n7fM/4mbvu25x95Djqa5cPh86VRfWKt4dVfy9EehiMTkzpv2FO0ujt5+rPKqKKK+pPlT//Z',
  ].join('');

const syntheticPhotoPath = process.env.PDF_GALLERY_SYNTHETIC_PHOTO_PATH;
const syntheticPhotoDataUrl = syntheticPhotoPath
  ? `data:image/png;base64,${fs.readFileSync(syntheticPhotoPath).toString('base64')}`
  : rdoEvidenceImage;

const syntheticLogoPath = process.env.PDF_GALLERY_SYNTHETIC_LOGO_PATH;
if (!syntheticLogoPath && process.env.PDF_GALLERY_DIR) {
  throw new Error('a logo sintética da galeria não foi preparada');
}
const syntheticLogoDataUrl = syntheticLogoPath
  ? `data:image/png;base64,${fs.readFileSync(syntheticLogoPath).toString('base64')}`
  : null;

const outputDir = process.env.PDF_GALLERY_DIR
  ? path.resolve(process.env.PDF_GALLERY_DIR)
  : path.join(
      process.cwd(),
      '..',
      'artifacts',
      'pdf-homologation',
      FROZEN_CLOCK_ISO.replace(/[:.]/g, '-'),
    );

const syntheticCpfValue = syntheticCpf(20261217);
const syntheticCnpjValue = syntheticCnpj(20261217);
const formatCpf = (value: string) =>
  `${value.slice(0, 3)}.${value.slice(3, 6)}.${value.slice(6, 9)}-${value.slice(9)}`;
const formatCnpj = (value: string) =>
  `${value.slice(0, 2)}.${value.slice(2, 5)}.${value.slice(5, 8)}/${value.slice(8, 12)}-${value.slice(12)}`;
const syntheticCompanyName = `Empresa Fictícia de Teste · CNPJ ${formatCnpj(syntheticCnpjValue)}`;

const galleryTemplateMetadata: Record<
  string,
  { document: string; endpoint: string }
> = {
  'apr-template-rascunho.pdf': {
    document: 'APR · rascunho',
    endpoint:
      'frontend/src/lib/pdf/aprGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'apr-template-final-assinada.pdf': {
    document: 'APR · final assinada (modelo)',
    endpoint:
      'frontend/src/lib/pdf/aprGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'pt-template-final.pdf': {
    document: 'PT · final',
    endpoint:
      'backend/src/modules/pts/pt-official-pdf.ts (gerador oficial do servidor; sem HTTP)',
  },
  'pet-template-final.pdf': {
    document: 'PET (NR-33) · final',
    endpoint:
      'backend/src/modules/pts/pt-official-pdf.ts (gerador oficial do servidor para espaço confinado)',
  },
  'checklist-template-final-assinado.pdf': {
    document: 'Checklist · final assinado',
    endpoint:
      'backend/src/modules/checklists/checklist-official-pdf.ts (gerador oficial do servidor; sem HTTP)',
  },
  'auditoria-template-final.pdf': {
    document: 'Auditoria · final',
    endpoint:
      'backend/src/modules/audits/audit-official-pdf.ts (gerador oficial do servidor; sem HTTP)',
  },
  'dds-template-final-assinado.pdf': {
    document: 'DDS · final assinado',
    endpoint:
      'backend/src/modules/dds/dds-official-pdf.ts (gerador oficial do servidor; sem HTTP)',
  },
  'dds-template-equipe-grande.pdf': {
    document: 'DDS · equipe grande (25 participantes e aprovações)',
    endpoint:
      'backend/src/modules/dds/dds-official-pdf.ts (gerador oficial do servidor; sem HTTP)',
  },
  'certificado-treinamento-template.pdf': {
    document: 'Certificado de treinamento (NR-1 completa)',
    endpoint:
      'frontend/src/lib/pdf/trainingGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'comprovante-treinamento-template.pdf': {
    document: 'Comprovante de treinamento (NR-1 incompleta)',
    endpoint:
      'frontend/src/lib/pdf/trainingGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'relatorio-mensal-template.pdf': {
    document: 'Relatório mensal · cópia local (rascunho)',
    endpoint:
      'frontend/src/lib/pdf/monthlyReportGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'rdo-template-final-assinado.pdf': {
    document: 'RDO · final assinado',
    endpoint:
      'backend/src/modules/rdos/rdo-official-pdf.ts (gerador oficial do servidor; sem HTTP)',
  },
  'arr-template-final.pdf': {
    document: 'ARR · modelo final',
    endpoint:
      'frontend/src/lib/pdf/arrGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'cat-template-fechada-assinada.pdf': {
    document: 'CAT · fechada assinada',
    endpoint:
      'frontend/src/lib/pdf/catGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'did-template-executado.pdf': {
    document: 'DID · executado',
    endpoint:
      'backend/src/modules/dids/did-official-pdf.ts (gerador oficial do servidor; sem HTTP)',
  },
  'dossie-colaborador-template.pdf': {
    document: 'Dossiê do colaborador',
    endpoint:
      'frontend/src/lib/pdf/dossierGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'dossie-unidade-template.pdf': {
    document: 'Dossiê da unidade',
    endpoint:
      'frontend/src/lib/pdf/dossierGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'relatorio-diario-template.pdf': {
    document: 'Relatório diário',
    endpoint:
      'frontend/src/lib/pdf/dailyReportGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'pt-template-rascunho.pdf': {
    document: 'PT · rascunho',
    endpoint:
      'backend/src/modules/pts/pt-official-pdf.ts (gerador oficial do servidor; rascunho sem HTTP)',
  },
  'checklist-template-rascunho.pdf': {
    document: 'Checklist · rascunho',
    endpoint:
      'backend/src/modules/checklists/checklist-official-pdf.ts (gerador oficial do servidor; rascunho sem HTTP)',
  },
  'dds-template-rascunho.pdf': {
    document: 'DDS · rascunho',
    endpoint:
      'backend/src/modules/dds/dds-official-pdf.ts (gerador oficial do servidor; rascunho sem HTTP)',
  },
  'rdo-template-rascunho.pdf': {
    document: 'RDO · rascunho',
    endpoint:
      'backend/src/modules/rdos/rdo-official-pdf.ts (gerador oficial do servidor; rascunho sem HTTP)',
  },
  'arr-template-rascunho.pdf': {
    document: 'ARR · rascunho',
    endpoint:
      'frontend/src/lib/pdf/arrGenerator.ts (gerador de modelo; rascunho sem HTTP)',
  },
  'auditoria-template-rascunho.pdf': {
    document: 'Auditoria · rascunho',
    endpoint:
      'backend/src/modules/audits/audit-official-pdf.ts (gerador oficial do servidor; rascunho sem HTTP)',
  },
  'cat-template-rascunho.pdf': {
    document: 'CAT · rascunho',
    endpoint:
      'frontend/src/lib/pdf/catGenerator.ts (gerador de modelo; rascunho sem HTTP)',
  },
  'pt-template-sem-logo.pdf': {
    document: 'Permissão de Trabalho · modelo (fallback sem logo)',
    endpoint:
      'backend/src/modules/pts/pt-official-pdf.ts (gerador oficial do servidor sem logo; fallback textual)',
  },
  'pet-template-rascunho.pdf': {
    document: 'PET (NR-33) · rascunho',
    endpoint:
      'backend/src/modules/pts/pt-official-pdf.ts (gerador oficial do servidor em rascunho sem gravação)',
  },
  'rdo-template-sem-logo.pdf': {
    document: 'RDO · final assinado (sem logo)',
    endpoint:
      'backend/src/modules/rdos/rdo-official-pdf.ts (gerador oficial do servidor sem logo; fallback)',
  },
  'pt-template-texto-longo.pdf': {
    document: 'PT · final (texto longo)',
    endpoint:
      'backend/src/modules/pts/pt-official-pdf.ts (gerador oficial do servidor; texto longo sem truncamento)',
  },
  'rdo-template-texto-longo.pdf': {
    document: 'RDO · final (texto longo)',
    endpoint:
      'backend/src/modules/rdos/rdo-official-pdf.ts (gerador oficial do servidor; texto longo sem truncamento)',
  },
  'checklist-template-texto-longo.pdf': {
    document: 'Checklist · final (texto longo)',
    endpoint:
      'backend/src/modules/checklists/checklist-official-pdf.ts (gerador oficial do servidor; texto longo sem truncamento)',
  },
  'apr-template-texto-longo.pdf': {
    document: 'APR · final (texto longo)',
    endpoint:
      'frontend/src/lib/pdf/aprGenerator.ts (gerador de produção; texto longo sem truncamento)',
  },
  'did-template-rascunho.pdf': {
    document: 'DID · rascunho',
    endpoint:
      'backend/src/modules/dids/did-official-pdf.ts (gerador oficial do servidor; rascunho sem HTTP)',
  },
};

// Gera tokens sintéticos determinísticos de 43 caracteres no mesmo formato
// emitido por PublicValidationGrantService (base64url de 16B company_id + 16B).
function makeSyntheticShortToken(index: number): string {
  const companyBytes = Buffer.from('11111111111141118111111111111111', 'hex');
  const randomLikeBytes = Buffer.alloc(16, 0x40 + index);
  randomLikeBytes.writeUInt32BE(0x20260000 + index, 0);
  return Buffer.concat([companyBytes, randomLikeBytes]).toString('base64url');
}

const VALIDATION_CONTEXT_FIXTURES: Record<
  string,
  { documentCode: string; token: string }
> = {
  'pts/pt-homolog-001': {
    documentCode: 'PT-2026-014',
    token: makeSyntheticShortToken(1),
  },
  'pts/pt-homolog-pet-001': {
    documentCode: 'PT-2026-015',
    token: makeSyntheticShortToken(17),
  },
  'pts/pt-homolog-long-001': {
    documentCode: 'PT-2026-LONG-001',
    token: makeSyntheticShortToken(2),
  },
  'checklists/chk-homolog-001': {
    documentCode: 'CHK-2026-52-A1B2C301',
    token: makeSyntheticShortToken(3),
  },
  'checklists/chk-homolog-long-001': {
    documentCode: 'CHK-2026-52-A1B2C302',
    token: makeSyntheticShortToken(4),
  },
  'audits/aud-homolog-001': {
    documentCode: 'AUDIT-2026-52-A1B2C303',
    token: makeSyntheticShortToken(5),
  },
  'dds/dds-homolog-001': {
    documentCode: 'DDS-2026-52-A1B2C304',
    token: makeSyntheticShortToken(6),
  },
  'dds/dds-homolog-large-001': {
    documentCode: 'DDS-2026-52-A1B2C316',
    token: makeSyntheticShortToken(16),
  },
  'trainings/trn-homolog-001': {
    documentCode: 'TRN-2026-52-A1B2C305',
    token: makeSyntheticShortToken(7),
  },
  'trainings/trn-homolog-002': {
    documentCode: 'TRN-2026-52-A1B2C312',
    token: makeSyntheticShortToken(8),
  },
  'rdos/rdo-homolog-001': {
    documentCode: 'RDO-2026-12-A1B2C306',
    token: makeSyntheticShortToken(9),
  },
  'rdos/rdo-homolog-long-001': {
    documentCode: 'RDO-2026-12-A1B2C307',
    token: makeSyntheticShortToken(10),
  },
  'arrs/arr-template-sintetico-001': {
    documentCode: 'ARR-2026-52-A1B2C308',
    token: makeSyntheticShortToken(11),
  },
  'cats/cat-template-sintetico-001': {
    documentCode: 'CAT-2026-A1B2C309',
    token: makeSyntheticShortToken(12),
  },
  'dids/did-template-sintetico-001': {
    documentCode: 'DID-2026-52-A1B2C30A',
    token: makeSyntheticShortToken(13),
  },
  'dossiers/employee/dossie-colaborador-sintetico-001': {
    documentCode: 'DOS-EMP-A1B2C30B',
    token: makeSyntheticShortToken(14),
  },
  'dossiers/site/dossie-unidade-sintetica-001': {
    documentCode: 'DOS-SIT-A1B2C30C',
    token: makeSyntheticShortToken(15),
  },
};

const autoTableWarnings: Array<{ document: string; message: string }> = [];

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

function writePdfBuffer(buffer: Buffer, filename: string) {
  const safeFilename = path.basename(filename);
  if (safeFilename !== filename || !safeFilename.endsWith('.pdf')) {
    throw new Error(`Nome de PDF inválido: ${filename}`);
  }
  fs.writeFileSync(`${outputDir}${path.sep}${safeFilename}`, buffer);
}

function recordTemplatePdf(filename: string, elapsedMs: number) {
  const metadata = galleryTemplateMetadata[filename];
  if (!metadata) {
    throw new Error(`PDF sem cadastro na galeria: ${filename}`);
  }
  fs.appendFileSync(
    path.join(outputDir, 'gallery-records.jsonl'),
    `${JSON.stringify({
      ...metadata,
      filename,
      contentType: 'application/pdf',
      elapsedMs: Math.max(0, Math.round(elapsedMs)),
      status: 'OK',
    })}\n`,
    'utf-8',
  );
}

function extractGeneratorBase64(
  result: string | { base64: string; filename?: string } | null | void,
  filename: string,
): Buffer {
  const base64 =
    typeof result === 'string' ? result : result ? result.base64 : '';
  if (!base64) {
    throw new Error(`O gerador de ${filename} não retornou PDF em base64`);
  }
  return Buffer.from(base64, 'base64');
}

async function emitFromGenerator(
  filename: string,
  run: () =>
    | Promise<string | { base64: string; filename?: string } | null | void>
    | string
    | { base64: string; filename?: string }
    | null
    | void,
): Promise<Buffer> {
  const startedAt = performance.now();
  const result = await run();
  const buffer = extractGeneratorBase64(result, filename);
  writePdfBuffer(buffer, filename);
  recordTemplatePdf(filename, performance.now() - startedAt);
  return buffer;
}

function normalizeAdapterPath(url?: string): string {
  if (!url) return '';
  try {
    return new URL(url, process.env.NEXT_PUBLIC_API_URL).pathname;
  } catch {
    return url.split('?')[0] || '';
  }
}

async function main() {
  ensureDir(outputDir);

  // Importa pdf-system, o cliente de API e os geradores reais após congelar o
  // relógio e definir NEXT_PUBLIC_API_URL / NEXT_PUBLIC_APP_URL.
  const [
    { formatDateTime, buildValidationUrl },
    { default: api },
    { clearCompanyLogoCache, resolveCompanyLogoDataUrl },
    { ddsService },
    { generateAprPdf },
    { generateOfficialPtPdf, buildPtDocumentCode },
    { generateOfficialChecklistPdf, buildChecklistDocumentCode },
    { generateOfficialAuditPdf },
    { buildAuditDocumentCode },
    { generateOfficialDdsPdf, buildDdsDocumentCode },
    { generateTrainingPdf },
    { generateOfficialRdoPdf, buildRdoDocumentCode },
    { generateArrPdf },
    { generateCatPdf },
    { generateOfficialDidPdf, buildDidDocumentCode },
    { generateDossierPdf },
    { generateDailyReportPdf },
    { generateMonthlyReportPdf },
  ] = await Promise.all([
    import('../../frontend/src/lib/pdf-system'),
    import('../../frontend/src/lib/api'),
    import('../../frontend/src/lib/pdf/companyLogo'),
    import('../../frontend/src/services/ddsService'),
    import('../../frontend/src/lib/pdf/aprGenerator'),
    import('../src/modules/pts/pt-official-pdf'),
    import('../src/modules/checklists/checklist-official-pdf'),
    import('../src/modules/audits/audit-official-pdf'),
    import('../src/modules/audits/audit-document-code'),
    import('../src/modules/dds/dds-official-pdf'),
    import('../../frontend/src/lib/pdf/trainingGenerator'),
    import('../src/modules/rdos/rdo-official-pdf'),
    import('../../frontend/src/lib/pdf/arrGenerator'),
    import('../../frontend/src/lib/pdf/catGenerator'),
    import('../src/modules/dids/did-official-pdf'),
    import('../../frontend/src/lib/pdf/dossierGenerator'),
    import('../../frontend/src/lib/pdf/dailyReportGenerator'),
    import('../../frontend/src/lib/pdf/monthlyReportGenerator'),
  ]);

  let logoAvailable = true;
  const stubStats = {
    logoWithImage: 0,
    logoWithoutImage: 0,
    ptPhotos: 0,
    validationContexts: new Set<string>(),
  };

  const handleSyntheticApiGet = async (
    url: string,
    config?: Record<string, unknown>,
  ) => {
    const reqPath = normalizeAdapterPath(url);
    const makeResponse = (data: unknown) => ({
      data,
      status: 200,
      statusText: 'OK',
      headers: {},
      config: { ...(config || {}), method: 'get', url },
    });

    if (reqPath === '/companies/current/logo') {
      if (logoAvailable) {
        stubStats.logoWithImage += 1;
      } else {
        stubStats.logoWithoutImage += 1;
      }
      return makeResponse({
        logo_data_url: logoAvailable ? syntheticLogoDataUrl : null,
      });
    }

    const validationMatch = /^\/(.+?)\/validation-context$/i.exec(reqPath);
    if (validationMatch) {
      const fixtureKey = validationMatch[1];
      const fixture = VALIDATION_CONTEXT_FIXTURES[fixtureKey];
      if (!fixture) {
        throw new Error(
          `Rota de validation-context não cadastrada na galeria: ${reqPath}`,
        );
      }
      stubStats.validationContexts.add(fixtureKey);
      return makeResponse(fixture);
    }

    if (/^\/pts\/[^/]+\/photos\/\d+\/access$/i.test(reqPath)) {
      stubStats.ptPhotos += 1;
      return makeResponse({
        url: syntheticPhotoDataUrl,
        availability: 'ready',
      });
    }

    if (
      /^\/rdos\/[^/]+\/activities\/\d+\/photos\/\d+\/access$/i.test(reqPath)
    ) {
      return makeResponse({
        url: syntheticPhotoDataUrl,
        availability: 'ready',
      });
    }

    throw new Error(
      `Chamada de rede inesperada durante a homologação de PDFs: GET ${reqPath}`,
    );
  };

  const rejectUnexpectedCall = (method: string) => async (url?: string) => {
    throw new Error(
      `Chamada de rede inesperada durante a homologação de PDFs: ${method} ${url || ''}`,
    );
  };

  const apiClient = api as unknown as Record<
    string,
    (...args: any[]) => Promise<any>
  >;
  apiClient.get = handleSyntheticApiGet;
  apiClient.post = rejectUnexpectedCall('POST');
  apiClient.put = rejectUnexpectedCall('PUT');
  apiClient.patch = rejectUnexpectedCall('PATCH');
  apiClient.delete = rejectUnexpectedCall('DELETE');
  apiClient.request = async (config: { method?: string; url?: string }) => {
    if ((config.method || 'get').toLowerCase() === 'get' && config.url) {
      return handleSyntheticApiGet(
        config.url,
        config as Record<string, unknown>,
      );
    }
    throw new Error(
      `Chamada de rede inesperada durante a homologação de PDFs: ${String(config.method || 'REQUEST').toUpperCase()} ${config.url || ''}`,
    );
  };
  (api.defaults as unknown as { adapter?: unknown }).adapter = async (config: {
    method?: string;
    url?: string;
  }) => {
    throw new Error(
      `Adapter de rede real acionado durante a homologação de PDFs: ${String(config.method || 'GET').toUpperCase()} ${config.url || ''}`,
    );
  };

  const withoutCompanyLogo = async <T>(fn: () => Promise<T>): Promise<T> => {
    logoAvailable = false;
    clearCompanyLogoCache();
    try {
      return await fn();
    } finally {
      logoAvailable = true;
      clearCompanyLogoCache();
    }
  };

  const originalWarn = console.warn;
  const originalStdoutWrite = process.stdout.write.bind(process.stdout);
  const originalStderrWrite = process.stderr.write.bind(process.stderr);
  let currentDocument = 'unknown';

  const captureWrite =
    (writer: typeof process.stdout.write, stream: 'stdout' | 'stderr') =>
    (
      chunk: string | Uint8Array,
      encoding?: BufferEncoding | ((error?: Error | null) => void),
      callback?: (error?: Error | null) => void,
    ) => {
      const text =
        typeof chunk === 'string'
          ? chunk
          : Buffer.isBuffer(chunk)
            ? chunk.toString('utf-8')
            : Buffer.from(chunk).toString('utf-8');

      if (text.includes('Of the table content')) {
        autoTableWarnings.push({
          document: currentDocument,
          message: `${stream}: ${text.trim()}`,
        });
      }

      return writer(chunk as never, encoding as never, callback as never);
    };

  console.warn = (...args: unknown[]) => {
    const message = args
      .map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
      .join(' ');

    if (message.includes('Of the table content')) {
      autoTableWarnings.push({ document: currentDocument, message });
    }

    originalWarn(...args);
  };
  process.stdout.write = captureWrite(
    originalStdoutWrite,
    'stdout',
  ) as typeof process.stdout.write;
  process.stderr.write = captureWrite(
    originalStderrWrite,
    'stderr',
  ) as typeof process.stderr.write;

  const syntheticPinHex = (seed: string) =>
    seed.repeat(Math.ceil(64 / seed.length)).slice(0, 64);

  const signatures = [
    {
      user_id: 'USR-001',
      type: 'drawn',
      user: {
        nome: 'Pessoa Fictícia 01',
        funcao: 'Engenheiro de Segurança do Trabalho',
      },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
    {
      user_id: 'USR-002',
      type: 'hmac',
      user: {
        nome: 'Pessoa Fictícia 02',
        funcao: 'Técnico de Segurança do Trabalho',
      },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: syntheticPinHex('a1b2c3d4'),
      signature_hash: syntheticPinHex('a1b2c3d4'),
    },
  ];

  const apr = {
    id: 'apr-homolog-001',
    numero: 'APR-2026-001',
    titulo: 'Manutencao em plataforma elevatoria',
    descricao:
      'Analise preliminar de risco para manutencao corretiva em altura, com apoio de eletricidade e isolamento de area.',
    data_inicio: FROZEN_CLOCK_ISO,
    data_fim: isoOffset(86400000),
    status: 'Aprovada',
    versao: 3,
    company_id: 'EMP-001',
    company: {
      razao_social: syntheticCompanyName,
      logo_url: null,
    },
    site_id: 'SITE-001',
    site: { nome: 'Unidade Sintética Norte' },
    elaborador_id: 'USR-001',
    elaborador: { nome: 'Pessoa Fictícia 02' },
    participants: [
      { id: 'USR-003', nome: 'Pessoa Fictícia 03', funcao: 'Eletricista' },
      { id: 'USR-004', nome: 'Pessoa Fictícia 04', funcao: 'Montador' },
    ],
    activities: [
      {
        nome: 'Preparação da área',
        descricao: 'Isolamento e conferência de acesso',
      },
      {
        nome: 'Intervenção elétrica',
        descricao: 'Bloqueio e manutenção em painel',
      },
    ],
    risks: [
      {
        nome: 'Queda de altura',
        categoria: 'Acidente',
        medidas_controle: 'Linha de vida e ancoragem certificada',
      },
      {
        nome: 'Choque elétrico',
        categoria: 'Elétrico',
        medidas_controle: 'Bloqueio/etiquetagem e ausência de tensão',
      },
    ],
    epis: [
      {
        nome: 'Cinto paraquedista',
        ca: '12345',
        validade_ca: isoOffset(120 * 86400000),
        descricao: 'Uso obrigatório em altura',
      },
      {
        nome: 'Luva isolante',
        ca: '67890',
        validade_ca: isoOffset(180 * 86400000),
        descricao: 'Proteção para intervenção elétrica',
      },
    ],
    tools: [
      {
        nome: 'Detector de tensão',
        numero_serie: 'DT-7781',
        descricao: 'Verificação de ausência de tensão',
      },
      {
        nome: 'Talabarte duplo',
        numero_serie: 'TL-1192',
        descricao: 'Conexão contínua em deslocamento',
      },
    ],
    machines: [
      {
        nome: 'Plataforma elevatória',
        placa: 'PE-420',
        requisitos_seguranca: 'Checklist pré-uso e operador habilitado',
      },
    ],
    control_description:
      'Sequenciamento com bloqueio elétrico, inspeção de ancoragem e liberação da frente por responsável SST.',
    residual_risk: 'MEDIUM',
    evidence_document:
      'Permissão de trabalho PT-2026-014 e checklist de pré-uso anexados.',
    evidence_photo: 'Registro fotográfico da área e barreiras de isolamento.',
    classificacao_resumo: {
      total: 3,
      aceitavel: 1,
      atencao: 1,
      substancial: 1,
      critico: 0,
    },
    risk_items: [
      {
        id: '1',
        apr_id: 'apr-homolog-001',
        atividade: 'Acesso a plataforma',
        agente_ambiental: 'Queda de altura',
        condicao_perigosa: 'Ancoragem insuficiente',
        fonte_circunstancia: 'Acesso lateral',
        lesao: 'Fraturas e contusões graves',
        probabilidade: 3,
        severidade: 4,
        score_risco: 12,
        categoria_risco: 'Alto',
        prioridade: 'Alta',
        medidas_prevencao:
          'Linha de vida, isolamento da área e conferência de ancoragem',
        responsavel: 'Líder de manutenção',
        prazo: isoOffset(86400000),
        status_acao: 'Em andamento',
        ordem: 1,
        created_at: FROZEN_CLOCK_ISO,
        updated_at: FROZEN_CLOCK_ISO,
      },
      {
        id: '2',
        apr_id: 'apr-homolog-001',
        atividade: 'Intervenção em painel',
        agente_ambiental: 'Choque elétrico',
        condicao_perigosa: 'Circuito energizado',
        fonte_circunstancia: 'Painel de comando',
        lesao: 'Queimaduras e parada cardiorrespiratória',
        probabilidade: 2,
        severidade: 5,
        score_risco: 10,
        categoria_risco: 'Alto',
        prioridade: 'Alta',
        medidas_prevencao: 'Bloqueio, etiquetagem e ausência de tensão',
        responsavel: 'Técnico eletricista',
        prazo: isoOffset(2 * 86400000),
        status_acao: 'Pendente validação',
        ordem: 2,
        created_at: FROZEN_CLOCK_ISO,
        updated_at: FROZEN_CLOCK_ISO,
      },
    ],
  };

  type HomologChecklistOverride = {
    resposta?: 'Sim' | 'Não' | 'Não aplicável' | 'Ciente';
    justificativa?: string;
  };

  const buildHomologPtChecklist = (
    field: PtChecklistFieldName,
    overrides: Record<string, HomologChecklistOverride> = {},
  ) => {
    const defaultAnswer =
      field === 'recomendacoes_gerais_checklist' ? 'Ciente' : 'Sim';
    return PT_CHECKLIST_CATALOG[field].map((def) => {
      const override = overrides[def.id];
      const hasOverrideResposta = Boolean(override && 'resposta' in override);
      const resposta = hasOverrideResposta
        ? override?.resposta
        : def.kind === 'hazard'
          ? 'Não'
          : defaultAnswer;
      return {
        id: def.id,
        pergunta: def.pergunta,
        ...(def.section ? { section: def.section } : {}),
        ...(def.secao ? { secao: def.secao } : {}),
        ...(resposta !== undefined ? { resposta } : {}),
        ...(override?.justificativa
          ? { justificativa: override.justificativa }
          : {}),
      };
    });
  };

  const pt = {
    id: 'pt-homolog-001',
    numero: 'PT-2026-014',
    titulo: 'Liberação de trabalho em altura',
    descricao:
      'Permissão para troca de luminárias em área industrial com necessidade de acesso em altura e desligamento local.',
    data_hora_inicio: FROZEN_CLOCK_ISO,
    data_hora_fim: isoOffset(6 * 3600000),
    status: 'Encerrada',
    company_id: 'EMP-001',
    company: {
      razao_social: syntheticCompanyName,
      cnpj: formatCnpj(syntheticCnpjValue),
    },
    site_id: 'SITE-001',
    site: { nome: 'Unidade Sintética Norte' },
    apr_id: apr.id,
    apr: { numero: apr.numero, titulo: apr.titulo },
    responsavel_id: 'USR-002',
    responsavel: { nome: 'Responsável Sintético 01' },
    executantes: [
      { id: 'USR-003', nome: 'Pessoa Fictícia 03', funcao: 'Eletricista' },
      { id: 'USR-004', nome: 'Pessoa Fictícia 04', funcao: 'Montador' },
    ],
    trabalho_altura: true,
    espaco_confinado: false,
    trabalho_quente: false,
    eletricidade: true,
    escavacao: false,
    probability: 3,
    severity: 4,
    exposure: 1,
    initial_risk: 12,
    residual_risk: 'HIGH',
    control_evidence: true,
    contato_emergencia: 'Brigada interna — ramal sintético 000',
    ponto_encontro: 'Portaria principal — área de concentração',
    plano_resgate:
      'Equipe de resgate própria treinada em NR-35, com tripé e resgatador posicionados na frente de serviço. Tempo de resposta estimado: 3 minutos.',
    epis_obrigatorios: [
      'Cinto paraquedista',
      'Capacete com jugular',
      'Luva isolante classe 0',
    ],
    fotos_evidencia: [
      {
        ref: 'gst:pt-photo:homolog-antes',
        legenda: 'Área isolada e sinalizada antes do início',
        fase: 'antes',
        uploaded_at: isoOffset(-5 * 3600000),
      },
      {
        ref: 'gst:pt-photo:homolog-depois',
        legenda: 'Área limpa e desmobilizada após a atividade',
        fase: 'depois',
        uploaded_at: FROZEN_CLOCK_ISO,
      },
    ],
    encerrado_por: { nome: 'Responsável Sintético 01' },
    data_hora_real_fim: isoOffset(5 * 3600000),
    condicao_area_encerramento: 'Limpa e liberada',
    observacoes_encerramento:
      'Bloqueios removidos, sistema reenergizado e área devolvida à operação sem pendências.',
    trabalho_altura_checklist: buildHomologPtChecklist(
      'trabalho_altura_checklist',
      {
        parte_solo: { resposta: 'Não' },
        checklist_telhado: {
          resposta: 'Não aplicável',
          justificativa:
            'Atividade executada em plataforma elevatória, sem acesso a telhado.',
        },
        checklist_escadas: {
          resposta: 'Sim',
          justificativa:
            'Checklist pré-uso HSE-PRO-007 preenchido para a plataforma.',
        },
        linha_vida: {
          resposta: 'Sim',
          justificativa: 'Conferida antes da tarefa.',
        },
        retirada_risco: { resposta: 'Não' },
        isolamento_sinalizacao: { resposta: 'Sim' },
        equipamentos_secundarios: {
          resposta: 'Sim',
          justificativa: 'Inspecionados antes do uso e sem avarias.',
        },
        risco_queda_objetos: {
          resposta: 'Sim',
          justificativa:
            'Área isolada abaixo da frente de trabalho e ferramentas amarradas.',
        },
        proximidade_energia_presente: {
          resposta: 'Sim',
          justificativa:
            'Circuito de iluminação desligado, bloqueado e sinalizado.',
        },
        desligamento_nr10_realizado: {
          resposta: 'Sim',
          justificativa:
            'Bloqueio e confirmação de ausência de tensão conforme NR-10.',
        },
        cabos_retrateis: {
          resposta: 'Não aplicável',
          justificativa:
            'Utilizado talabarte duplo conectado ao ponto da plataforma.',
        },
      },
    ),
    trabalho_eletrico_checklist: buildHomologPtChecklist(
      'trabalho_eletrico_checklist',
      {
        nr10_verificacoes: {
          resposta: 'Sim',
          justificativa: 'Instrumento aferido e LOTO aplicado.',
        },
        instrucoes_especiais: { resposta: 'Não' },
      },
    ),
    recomendacoes_gerais_checklist: buildHomologPtChecklist(
      'recomendacoes_gerais_checklist',
    ),
    analise_risco_rapida_checklist: buildHomologPtChecklist(
      'analise_risco_rapida_checklist',
      {
        controle_prevencao_incendio: {
          resposta: 'Não aplicável',
          justificativa: 'Sem uso de chama aberta ou geração de centelhas.',
        },
        controle_prevencao_derramamento: {
          resposta: 'Não aplicável',
          justificativa:
            'Sem manuseio de líquidos inflamáveis ou produtos químicos.',
        },
        requer_permissao_especifica: { resposta: 'Sim' },
      },
    ),
    analise_risco_rapida_observacoes:
      'Nenhuma condição incomum identificada no momento da liberação.',
  };

  const pet = {
    id: 'pt-homolog-pet-001',
    numero: 'PT-2026-015',
    titulo: 'Entrada em tanque decantador para inspeção e soldagem',
    descricao:
      'Permissão de Entrada e Trabalho (NR-33) para inspeção interna de soldas, limpeza e trabalho a quente em tanque decantador.',
    identificacao_espaco_confinado:
      'Tanque decantador TQ-02 — boca de visita superior D=600mm',
    objetivo_entrada:
      'Inspeção visual de soldas internas e reparo pontual com bloqueio de energias.',
    data_hora_inicio: FROZEN_CLOCK_ISO,
    data_hora_fim: isoOffset(10 * 3600000),
    aprovado_por_id: 'USR-002',
    aprovado_por: { nome: 'Responsável Sintético 01' },
    aprovado_em: isoOffset(-10 * 60000),
    status: 'Encerrada',
    company_id: 'EMP-001',
    company: {
      razao_social: syntheticCompanyName,
      cnpj: formatCnpj(syntheticCnpjValue),
    },
    site_id: 'SITE-001',
    site: { nome: 'Unidade Sintética Norte' },
    apr_id: apr.id,
    apr: {
      numero: apr.numero,
      titulo: apr.titulo,
      risk_items: apr.risk_items,
    },
    responsavel_id: 'USR-002',
    responsavel: { nome: 'Responsável Sintético 01' },
    supervisores_entrada: [
      {
        id: 'USR-002',
        nome: 'Responsável Sintético 01',
        funcao: 'Engenheiro de Segurança do Trabalho',
      },
    ],
    vigias: [
      {
        id: 'USR-005',
        nome: 'Vigia Sintético 05',
        funcao: 'Técnico em Segurança do Trabalho',
      },
    ],
    executantes: [
      { id: 'USR-003', nome: 'Pessoa Fictícia 03', funcao: 'Caldeireiro' },
      { id: 'USR-004', nome: 'Pessoa Fictícia 04', funcao: 'Soldador' },
    ],
    trabalho_altura: false,
    espaco_confinado: true,
    trabalho_quente: true,
    eletricidade: false,
    escavacao: false,
    probability: 3,
    severity: 4,
    exposure: 2,
    initial_risk: 24,
    residual_risk: 'MEDIUM',
    control_evidence: true,
    control_description:
      'Bloqueio, etiquetagem e ventilação mecânica insufladora contínua mantidos durante toda a entrada.',
    contato_emergencia: 'Brigada interna — ramal sintético 000',
    ponto_encontro: 'Portaria principal — área de concentração',
    plano_resgate:
      'Equipe de resgate própria treinada em NR-33, com tripé, guincho e conjunto autônomo de ar posicionados na entrada. Tempo de resposta estimado: 3 minutos.',
    epis_obrigatorios: [
      'Cinto paraquedista com talabarte',
      'Detector multigás portátil',
      'Conjunto autônomo de resgate',
    ],
    medicoes_atmosfericas: [
      {
        id: 'pet-m1',
        tipo: 'inicial',
        hora: '08:40',
        registrado_em: isoOffset(-20 * 60000),
        oxigenio: 20.9,
        inflamaveis_lel: 0,
        co: 2,
        h2s: 0,
        instrumento: 'Detector sintético 01',
        calibracao_valida_ate: '2027-06-01',
        medido_por_id: 'USR-002',
        responsavel: 'Responsável Sintético 01',
      },
      {
        id: 'pet-m2',
        tipo: 'durante',
        hora: '14:30',
        registrado_em: isoOffset(330 * 60000),
        oxigenio: 20.8,
        inflamaveis_lel: 1,
        co: 1,
        h2s: 0,
        instrumento: 'Detector sintético 01',
        calibracao_valida_ate: '2027-06-01',
        medido_por_id: 'USR-002',
        responsavel: 'Responsável Sintético 01',
      },
    ],
    prorrogacoes: [
      {
        id: 'pror-homolog-1',
        prorrogado_por_id: 'USR-002',
        prorrogado_por: {
          nome: 'Responsável Sintético 01',
          funcao: 'Engenheiro de Segurança do Trabalho',
        },
        data_hora_fim_anterior: isoOffset(6 * 3600000),
        nova_data_hora_fim: isoOffset(10 * 3600000),
        mesmas_atividades_e_riscos: true,
        intervalos_parada_retomada:
          'Pausa 12h00–13h00 com evacuação total do espaço confinado.',
        mesmos_trabalhadores_vigias_supervisores: true,
        continuidade_e_substituicoes:
          'Continuidade com os mesmos trabalhadores, vigia e supervisor.',
        monitoramento_continuo_atmosfera: true,
        presenca_continua_vigia: true,
        medidas_prevencao_reavaliadas: true,
        leitura_id: 'pet-m2',
        created_at: isoOffset(330 * 60000),
      },
    ],
    acessos: [
      {
        id: 'homolog-acesso-1',
        pt_id: 'pt-homolog-pet-001',
        tipo: 'entrada' as const,
        executante_id: 'USR-003',
        executante: {
          id: 'USR-003',
          nome: 'Pessoa Fictícia 03',
          funcao: 'Caldeireiro',
        },
        registrado_por_id: 'USR-005',
        registrado_por: {
          id: 'USR-005',
          nome: 'Vigia Sintético 05',
          funcao: 'Técnico em Segurança do Trabalho',
        },
        observacao: 'Equipado com detector multigás portátil',
        registrado_em: isoOffset(5 * 60000),
      },
      {
        id: 'homolog-acesso-2',
        pt_id: 'pt-homolog-pet-001',
        tipo: 'entrada' as const,
        executante_id: 'USR-004',
        executante: {
          id: 'USR-004',
          nome: 'Pessoa Fictícia 04',
          funcao: 'Soldador',
        },
        registrado_por_id: 'USR-005',
        registrado_por: {
          id: 'USR-005',
          nome: 'Vigia Sintético 05',
          funcao: 'Técnico em Segurança do Trabalho',
        },
        observacao: 'Conferência de isolamento concluída',
        registrado_em: isoOffset(8 * 60000),
      },
      {
        id: 'homolog-acesso-3',
        pt_id: 'pt-homolog-pet-001',
        tipo: 'saida' as const,
        executante_id: 'USR-003',
        executante: {
          id: 'USR-003',
          nome: 'Pessoa Fictícia 03',
          funcao: 'Caldeireiro',
        },
        registrado_por_id: 'USR-005',
        registrado_por: {
          id: 'USR-005',
          nome: 'Vigia Sintético 05',
          funcao: 'Técnico em Segurança do Trabalho',
        },
        observacao: 'Saída para intervalo',
        registrado_em: isoOffset(175 * 60000),
      },
      {
        id: 'homolog-acesso-4',
        pt_id: 'pt-homolog-pet-001',
        tipo: 'saida' as const,
        executante_id: 'USR-004',
        executante: {
          id: 'USR-004',
          nome: 'Pessoa Fictícia 04',
          funcao: 'Soldador',
        },
        registrado_por_id: 'USR-005',
        registrado_por: {
          id: 'USR-005',
          nome: 'Vigia Sintético 05',
          funcao: 'Técnico em Segurança do Trabalho',
        },
        observacao: 'Saída para intervalo',
        registrado_em: isoOffset(178 * 60000),
      },
      {
        id: 'homolog-acesso-5',
        pt_id: 'pt-homolog-pet-001',
        tipo: 'parada' as const,
        motivo: 'Pausa programada para almoço com evacuação total',
        registrado_por_id: 'USR-005',
        registrado_por: {
          id: 'USR-005',
          nome: 'Vigia Sintético 05',
          funcao: 'Técnico em Segurança do Trabalho',
        },
        registrado_em: isoOffset(180 * 60000),
      },
      {
        id: 'homolog-acesso-6',
        pt_id: 'pt-homolog-pet-001',
        tipo: 'retomada' as const,
        observacao: 'Ventilação contínua verificada antes da reentrada',
        registrado_por_id: 'USR-005',
        registrado_por: {
          id: 'USR-005',
          nome: 'Vigia Sintético 05',
          funcao: 'Técnico em Segurança do Trabalho',
        },
        registrado_em: isoOffset(240 * 60000),
      },
      {
        id: 'homolog-acesso-7',
        pt_id: 'pt-homolog-pet-001',
        tipo: 'entrada' as const,
        executante_id: 'USR-003',
        executante: {
          id: 'USR-003',
          nome: 'Pessoa Fictícia 03',
          funcao: 'Caldeireiro',
        },
        registrado_por_id: 'USR-005',
        registrado_por: {
          id: 'USR-005',
          nome: 'Vigia Sintético 05',
          funcao: 'Técnico em Segurança do Trabalho',
        },
        registrado_em: isoOffset(245 * 60000),
      },
      {
        id: 'homolog-acesso-8',
        pt_id: 'pt-homolog-pet-001',
        tipo: 'entrada' as const,
        executante_id: 'USR-004',
        executante: {
          id: 'USR-004',
          nome: 'Pessoa Fictícia 04',
          funcao: 'Soldador',
        },
        registrado_por_id: 'USR-005',
        registrado_por: {
          id: 'USR-005',
          nome: 'Vigia Sintético 05',
          funcao: 'Técnico em Segurança do Trabalho',
        },
        registrado_em: isoOffset(247 * 60000),
      },
      {
        id: 'homolog-acesso-9',
        pt_id: 'pt-homolog-pet-001',
        tipo: 'saida' as const,
        executante_id: 'USR-003',
        executante: {
          id: 'USR-003',
          nome: 'Pessoa Fictícia 03',
          funcao: 'Caldeireiro',
        },
        registrado_por_id: 'USR-005',
        registrado_por: {
          id: 'USR-005',
          nome: 'Vigia Sintético 05',
          funcao: 'Técnico em Segurança do Trabalho',
        },
        observacao: 'Conferência final de ferramentas concluída',
        registrado_em: isoOffset(550 * 60000),
      },
      {
        id: 'homolog-acesso-10',
        pt_id: 'pt-homolog-pet-001',
        tipo: 'saida' as const,
        executante_id: 'USR-004',
        executante: {
          id: 'USR-004',
          nome: 'Pessoa Fictícia 04',
          funcao: 'Soldador',
        },
        registrado_por_id: 'USR-005',
        registrado_por: {
          id: 'USR-005',
          nome: 'Vigia Sintético 05',
          funcao: 'Técnico em Segurança do Trabalho',
        },
        observacao: 'Espaço confinado livre ao término',
        registrado_em: isoOffset(555 * 60000),
      },
    ],
    fotos_evidencia: [
      {
        ref: 'gst:pt-photo:homolog-antes',
        legenda: 'Área isolada e sinalizada antes do início',
        fase: 'antes',
        uploaded_at: isoOffset(-15 * 60000),
      },
      {
        ref: 'gst:pt-photo:homolog-depois',
        legenda: 'Área limpa e desmobilizada após a atividade',
        fase: 'depois',
        uploaded_at: isoOffset(570 * 60000),
      },
    ],
    encerrado_por: { nome: 'Responsável Sintético 01' },
    data_hora_real_fim: isoOffset(585 * 60000),
    condicao_area_encerramento: 'Limpa e liberada',
    motivo_encerramento: 'Atividades concluídas',
    observacoes_encerramento:
      'Todos os trabalhadores saíram do espaço confinado, bloqueios removidos e PET encerrada.',
    trabalho_espaco_confinado_checklist: buildHomologPtChecklist(
      'trabalho_espaco_confinado_checklist',
      {
        oxigenio_faixa_nr33: {
          resposta: 'Sim',
          justificativa: 'O2 medido em 20,9% com detector calibrado.',
        },
        monitoramento_periodico: {
          resposta: 'Não aplicável',
          justificativa:
            'Adotado monitoramento contínuo com detector multigás.',
        },
        espaco_vaporizado_ocorreu: { resposta: 'Não' },
        espaco_vaporizado_resfriado: {
          resposta: 'Não aplicável',
          justificativa: 'Não houve vaporização prévia; linha purgada com ar.',
        },
        reteste_antes_entrada: {
          resposta: 'Não aplicável',
          justificativa:
            'Atmosfera inicial dentro dos limites desde a primeira leitura.',
        },
        ferramentas_especiais: { resposta: 'Não' },
        epi_especial_disponivel: { resposta: 'Sim' },
        protecao_respiratoria_disponivel: {
          resposta: 'Não aplicável',
          justificativa: 'Atmosfera normal e ventilação contínua comprovadas.',
        },
      },
    ),
    trabalho_quente_checklist: buildHomologPtChecklist(
      'trabalho_quente_checklist',
      {
        servico_quente_espaco_confinado: {
          resposta: 'Sim',
          justificativa:
            'Trabalho a quente integrado nesta PET conforme NR-33.',
        },
      },
    ),
    recomendacoes_gerais_checklist: buildHomologPtChecklist(
      'recomendacoes_gerais_checklist',
    ),
    analise_risco_rapida_checklist: buildHomologPtChecklist(
      'analise_risco_rapida_checklist',
      {
        requer_permissao_especifica: { resposta: 'Sim' },
      },
    ),
    analise_risco_rapida_observacoes:
      'PET emitida com atendimento integral aos requisitos da NR-33.',
  };

  const ptSignatures = [
    {
      type: 'drawn',
      user_id: pt.responsavel_id,
      user: {
        nome: pt.responsavel.nome,
        funcao: 'Engenheiro de Segurança do Trabalho',
      },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
    {
      type: 'drawn',
      user_id: 'USR-003',
      user: {
        nome: 'Pessoa Fictícia 03',
        funcao: 'Eletricista',
      },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
    {
      type: 'drawn',
      user_id: 'USR-004',
      user: {
        nome: 'Pessoa Fictícia 04',
        funcao: 'Montador',
      },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
  ];

  const checklist = {
    id: 'chk-homolog-001',
    titulo: 'Checklist de trabalho em altura',
    descricao: 'Verificacao pre-operacional para tarefa critica.',
    equipamento: 'Plataforma articulada',
    foto_equipamento: syntheticPhotoDataUrl,
    data: FROZEN_CLOCK_ISO,
    status: 'Nao Conforme',
    company_id: 'EMP-001',
    company: { razao_social: syntheticCompanyName },
    site_id: 'SITE-001',
    site: { nome: 'Unidade Sintética Norte' },
    inspetor_id: 'USR-003',
    inspetor: { nome: 'Pessoa Fictícia 02' },
    itens: [
      {
        item: 'Ancoragem definida',
        status: 'ok',
        tipo_resposta: 'sim_nao_na',
        observacao: 'Conforme',
      },
      {
        item: 'Isolamento de area',
        status: 'nok',
        tipo_resposta: 'sim_nao_na',
        observacao: 'Barreiras incompletas',
      },
      {
        item: 'Kit de resgate',
        status: 'na',
        tipo_resposta: 'sim_nao_na',
        observacao: 'Nao aplicavel',
      },
    ],
  };

  const audit = {
    id: 'aud-homolog-001',
    titulo: 'Auditoria interna de SST',
    data_auditoria: FROZEN_CLOCK_ISO,
    tipo_auditoria: 'Interna',
    company_id: 'EMP-001',
    company: {
      razao_social: syntheticCompanyName,
      cnpj: formatCnpj(syntheticCnpjValue),
    },
    site_id: 'SITE-001',
    site: { nome: 'Unidade Sintética Norte' },
    auditor_id: 'USR-005',
    auditor: { nome: 'Pessoa Fictícia 01' },
    representantes_empresa: 'Responsável Sintético 01; Pessoa Fictícia 02',
    objetivo:
      'Verificar conformidade documental e operacional das atividades criticas.',
    escopo: 'APR, PT, checklists e praticas de campo em frente ativa.',
    metodologia: 'Auditoria documental, observacao de campo e entrevistas.',
    resultados_nao_conformidades: [
      {
        descricao: 'Barreiras de isolamento incompletas',
        requisito: 'NR-35 / procedimento interno',
        evidencia: 'Frente em altura com circulacao adjacente',
        classificacao: 'Grave',
      },
    ],
    plano_acao: [
      {
        item: 'NC-2026-009',
        acao: 'Completar isolamento e padronizar kit de segregacao',
        responsavel: 'Responsável Sintético 01',
        prazo: '7 dias',
        status: 'Em andamento',
      },
    ],
    conclusao:
      'A operacao demonstra maturidade parcial, com necessidade de reforco em controles coletivos e disciplina operacional.',
  };

  const dds = {
    id: 'dds-homolog-001',
    tema: 'Trabalho em altura com plataforma elevatoria',
    conteudo:
      'Reforco sobre uso correto de cinto, segregacao de area, inspecao da plataforma e proibicao de improvisos durante a atividade.',
    data: FROZEN_CLOCK_ISO,
    status: 'publicado',
    company_id: 'EMP-001',
    site_id: 'SITE-001',
    facilitador_id: 'USR-006',
    facilitador: { nome: 'Pessoa Fictícia 02' },
    participants: [
      { id: 'USR-003', nome: 'Pessoa Fictícia 03', funcao: 'Eletricista' },
      { id: 'USR-004', nome: 'Pessoa Fictícia 04', funcao: 'Montador' },
      { id: 'USR-005', nome: 'Pessoa Fictícia 05', funcao: 'Auxiliar Técnico' },
    ],
    company: { razao_social: syntheticCompanyName },
    site: { nome: 'Unidade Sintética Norte' },
    is_modelo: false,
    notas_auditoria:
      'Conteudo aderente ao risco da frente e participantes corretamente registrados.',
  };

  const ddsSignatures = [
    {
      user_id: 'USR-003',
      type: 'drawn',
      user: { nome: 'Pessoa Fictícia 03', funcao: 'Eletricista' },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
    {
      user_id: 'USR-004',
      type: 'hmac',
      user: { nome: 'Pessoa Fictícia 04', funcao: 'Montador' },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: syntheticPinHex('c1d2e3f4'),
      signature_hash: syntheticPinHex('c1d2e3f4'),
    },
    {
      user_id: 'USR-005',
      type: 'acknowledgement',
      user: { nome: 'Pessoa Fictícia 05', funcao: 'Auxiliar Técnico' },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: null,
    },
    {
      user_id: 'USR-006',
      type: 'hmac',
      user: {
        nome: 'Pessoa Fictícia 02',
        funcao: 'Técnico de Segurança do Trabalho',
      },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: syntheticPinHex('d4e5f607'),
      signature_hash: syntheticPinHex('d4e5f607'),
    },
  ];

  const largeDdsParticipants = Array.from({ length: 25 }, (_, index) => ({
    id: `USR-G${String(index + 1).padStart(2, '0')}`,
    nome:
      index === 0
        ? 'Alexsandro Maximiliano Figueiredo de Albuquerque Cavalcanti Júnior'
        : `Colaborador Sintético ${String(index + 1).padStart(2, '0')}`,
    funcao:
      index === 0
        ? 'Técnico Especialista em Manutenção Elétrica de Subestações Industriais'
        : index % 3 === 0
          ? 'Eletricista Industrial'
          : index % 3 === 1
            ? 'Montador Mecânico'
            : 'Operador de Equipamentos',
  }));

  const largeDdsSignatures = [
    ...largeDdsParticipants.slice(0, 22).map((participant, index) => {
      const kind = index % 4;
      if (kind === 0) {
        const pinHex = syntheticPinHex(`f${String(index + 10)}`);
        return {
          user_id: participant.id,
          type: 'hmac',
          user: { nome: participant.nome, funcao: participant.funcao },
          created_at: FROZEN_CLOCK_ISO,
          signed_at: FROZEN_CLOCK_ISO,
          signature_data: pinHex,
          signature_hash: pinHex,
        };
      }
      if (kind === 1) {
        return {
          user_id: participant.id,
          type: 'drawn',
          user: { nome: participant.nome, funcao: participant.funcao },
          created_at: FROZEN_CLOCK_ISO,
          signed_at: FROZEN_CLOCK_ISO,
          signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
        };
      }
      if (kind === 2) {
        return {
          user_id: participant.id,
          type: 'upload',
          user: { nome: participant.nome, funcao: participant.funcao },
          created_at: FROZEN_CLOCK_ISO,
          signed_at: FROZEN_CLOCK_ISO,
          signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
        };
      }
      return {
        user_id: participant.id,
        type: 'acknowledgement',
        user: { nome: participant.nome, funcao: participant.funcao },
        created_at: FROZEN_CLOCK_ISO,
        signed_at: FROZEN_CLOCK_ISO,
        signature_data: null,
      };
    }),
    {
      user_id: 'USR-006',
      type: 'hmac',
      user: {
        nome: 'Pessoa Fictícia 02',
        funcao: 'Técnico de Segurança do Trabalho',
      },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: syntheticPinHex('99aabbcc'),
      signature_hash: syntheticPinHex('99aabbcc'),
    },
  ];

  const ddsLarge = {
    ...dds,
    id: 'dds-homolog-large-001',
    tema: 'Bloqueio de energias perigosas e trabalho em equipe de grande porte',
    conteudo:
      'Revisão das etapas de bloqueio, etiquetagem, teste de energia zero e conferência coletiva de EPIs antes da liberação da frente.',
    status: 'auditado',
    participants: largeDdsParticipants,
    approval_flow: {
      ddsId: 'dds-homolog-large-001',
      companyId: 'EMP-001',
      activeCycle: 1,
      status: 'approved',
      currentStep: null,
      steps: [
        {
          level_order: 1,
          title: 'Conferência técnica SST',
          approver_role: 'Técnico de Segurança do Trabalho',
          status: 'approved',
          pending_record_id: null,
          decided_by_user_id: 'USR-002',
          decided_at: FROZEN_CLOCK_ISO,
          decision_reason: 'Conferido em campo.',
          event_hash: syntheticPinHex('11223344'),
          actor_signature_id: 'sig-app-1',
          actor_signature_hash: syntheticPinHex('55667788'),
          actor_signature_signed_at: FROZEN_CLOCK_ISO,
          actor_signature_timestamp_authority: 'sgs-internal',
        },
        {
          level_order: 2,
          title: 'Aprovação da engenharia',
          approver_role: 'Engenheiro de Segurança do Trabalho',
          status: 'approved',
          pending_record_id: null,
          decided_by_user_id: 'USR-001',
          decided_at: FROZEN_CLOCK_ISO,
          decision_reason: 'Aprovado para execução.',
          event_hash: syntheticPinHex('22334455'),
          actor_signature_id: 'sig-app-2',
          actor_signature_hash: syntheticPinHex('66778899'),
          actor_signature_signed_at: FROZEN_CLOCK_ISO,
          actor_signature_timestamp_authority: 'sgs-internal',
        },
      ],
      events: [
        {
          id: 'ev-1',
          company_id: 'EMP-001',
          dds_id: 'dds-homolog-large-001',
          cycle: 1,
          level_order: 1,
          title: 'Conferência técnica SST',
          approver_role: 'Técnico de Segurança do Trabalho',
          action: 'approved',
          actor_user_id: 'USR-002',
          actor: { nome: 'Pessoa Fictícia 02' },
          decision_reason: 'Conferido em campo.',
          decided_ip: '10.0.0.1',
          event_at: FROZEN_CLOCK_ISO,
          previous_event_hash: null,
          event_hash: syntheticPinHex('11223344'),
          actor_signature_id: 'sig-app-1',
          actor_signature_hash: syntheticPinHex('55667788'),
          actor_signature_signed_at: FROZEN_CLOCK_ISO,
          actor_signature_timestamp_authority: 'sgs-internal',
        },
        {
          id: 'ev-2',
          company_id: 'EMP-001',
          dds_id: 'dds-homolog-large-001',
          cycle: 1,
          level_order: 2,
          title: 'Aprovação da engenharia',
          approver_role: 'Engenheiro de Segurança do Trabalho',
          action: 'approved',
          actor_user_id: 'USR-001',
          actor: { nome: 'Pessoa Fictícia 01' },
          decision_reason: 'Aprovado para execução.',
          decided_ip: '10.0.0.2',
          event_at: FROZEN_CLOCK_ISO,
          previous_event_hash: syntheticPinHex('11223344'),
          event_hash: syntheticPinHex('22334455'),
          actor_signature_id: 'sig-app-2',
          actor_signature_hash: syntheticPinHex('66778899'),
          actor_signature_signed_at: FROZEN_CLOCK_ISO,
          actor_signature_timestamp_authority: 'sgs-internal',
        },
      ],
    },
  };

  const trainingSignatures = [
    {
      user_id: 'USR-007',
      type: 'drawn',
      user: { nome: 'Pessoa Fictícia 03', funcao: 'Montador Industrial' },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
    {
      user_id: 'USR-001',
      type: 'drawn',
      user: {
        nome: 'Pessoa Fictícia 01',
        funcao: 'Engenheiro de Segurança do Trabalho',
      },
      created_at: FROZEN_CLOCK_ISO,
      signed_at: FROZEN_CLOCK_ISO,
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
  ];

  const trainingBase = {
    id: 'trn-homolog-001',
    nome: 'NR-35 Trabalho em Altura',
    nr_codigo: 'NR-35',
    carga_horaria: 8,
    obrigatorio_para_funcao: true,
    bloqueia_operacao_quando_vencido: true,
    data_conclusao: isoOffset(-10 * 86400000),
    data_vencimento: isoOffset(20 * 86400000),
    certificado_url: 'https://gst-sst.app/certificados/nr35-homologacao',
    conteudo_programatico:
      'Normas e regulamentos aplicáveis ao trabalho em altura (NR-35 e NR-1); análise de risco e condições impeditivas; sistemas, equipamentos e procedimentos de proteção coletiva e individual; condutas em situações de emergência.',
    local_realizacao: 'Centro de Treinamento - Unidade Sintética Norte',
    instrutores: [
      {
        nome: 'Instrutor Sintético 01',
        qualificacao: 'Engenheiro de Segurança do Trabalho - CREA 000001',
      },
    ],
    responsavel_tecnico_id: 'USR-001',
    responsavel_tecnico: {
      id: 'USR-001',
      nome: 'Pessoa Fictícia 01',
      funcao: 'Engenheiro de Segurança do Trabalho',
    },
    user_id: 'USR-007',
    user: {
      id: 'USR-007',
      nome: 'Pessoa Fictícia 03',
      funcao: 'Montador Industrial',
    },
    company_id: 'EMP-001',
    company: {
      razao_social: syntheticCompanyName,
      cnpj: formatCnpj(syntheticCnpjValue),
    },
    notas_auditoria:
      'Treinamento dentro da validade e aderente a funcao executada.',
  };
  const training = {
    ...trainingBase,
    certificate_readiness: evaluateTrainingCertificateReadiness(
      trainingBase,
      trainingSignatures,
    ),
  };

  const incompleteTrainingSignatures = [trainingSignatures[0]];
  const incompleteTrainingBase = {
    id: 'trn-homolog-002',
    nome: 'NR-35 Trabalho em Altura',
    nr_codigo: 'NR-35',
    carga_horaria: 8,
    obrigatorio_para_funcao: true,
    bloqueia_operacao_quando_vencido: true,
    data_conclusao: isoOffset(-10 * 86400000),
    data_vencimento: isoOffset(20 * 86400000),
    user_id: 'USR-007',
    user: {
      id: 'USR-007',
      nome: 'Pessoa Fictícia 03',
      funcao: 'Montador Industrial',
    },
    company_id: 'EMP-001',
    company: {
      razao_social: syntheticCompanyName,
      cnpj: formatCnpj(syntheticCnpjValue),
    },
  };
  const incompleteTraining = {
    ...incompleteTrainingBase,
    certificate_readiness: evaluateTrainingCertificateReadiness(
      incompleteTrainingBase,
      incompleteTrainingSignatures,
    ),
  };

  const rdo = {
    id: 'rdo-homolog-001',
    numero: 'RDO-202603-001',
    data: '2026-03-19',
    status: 'aprovado',
    version: 1,
    company_id: 'EMP-001',
    company: { id: 'EMP-001', razao_social: syntheticCompanyName },
    site_id: 'SITE-001',
    site: {
      id: 'SITE-001',
      nome: 'Unidade Sintética Norte',
      cidade: 'Araguaina',
      estado: 'TO',
    },
    responsavel_id: 'USR-008',
    responsavel: { id: 'USR-008', nome: 'Responsável Sintético 02' },
    clima_manha: 'ensolarado',
    clima_tarde: 'parcialmente_nublado',
    temperatura_min: 24,
    temperatura_max: 33,
    condicao_terreno: 'Seco, com acesso liberado e frentes sinalizadas',
    mao_de_obra: [
      { funcao: 'Pedreiro', quantidade: 8, turno: 'manha', horas: 8 },
      { funcao: 'Servente', quantidade: 12, turno: 'manha', horas: 8 },
      { funcao: 'Eletricista', quantidade: 3, turno: 'tarde', horas: 6 },
    ],
    equipamentos: [
      {
        nome: 'Retroescavadeira',
        quantidade: 1,
        horas_trabalhadas: 6,
        horas_ociosas: 2,
        observacao: 'Disponivel para escavacao controlada',
      },
      {
        nome: 'Plataforma elevatoria',
        quantidade: 1,
        horas_trabalhadas: 5,
        horas_ociosas: 1,
        observacao: 'Checklist pre-uso aprovado',
      },
    ],
    materiais_recebidos: [
      {
        descricao: 'Concreto usinado FCK 30',
        unidade: 'm3',
        quantidade: 24,
        fornecedor: 'Fornecedor Demo',
      },
      {
        descricao: 'Eletroduto galvanizado',
        unidade: 'm',
        quantidade: 180,
        fornecedor: 'Fornecedor Eletrico',
      },
    ],
    servicos_executados: [
      {
        descricao: 'Concretagem parcial da laje do bloco B',
        percentual_concluido: 82,
        observacao: 'Execucao dentro do plano do dia',
        fotos: [syntheticPhotoDataUrl],
      },
      {
        descricao: 'Infraestrutura eletrica do mezanino',
        percentual_concluido: 45,
        observacao: 'Aguardando liberacao da proxima frente',
        fotos: [syntheticPhotoDataUrl],
      },
    ],
    ocorrencias: [
      {
        tipo: 'visita',
        descricao: 'Visita tecnica do cliente para validacao de avanco fisico.',
        hora: '10:30',
      },
      {
        tipo: 'incidente',
        descricao:
          'Quase incidente por isolamento incompleto; frente pausada e barreira recomposta.',
        hora: '15:10',
      },
    ],
    houve_acidente: false,
    houve_paralisacao: true,
    motivo_paralisacao: 'Recomposicao preventiva de isolamento de area',
    observacoes:
      'Documento sintetico de homologacao visual do RDO. Dados sem PII real.',
    programa_servicos_amanha:
      'Finalizar concretagem do bloco B, liberar infraestrutura eletrica e revisar sinalizacao das frentes.',
    assinatura_responsavel: JSON.stringify({
      nome: 'Responsável Sintético 02',
      cpf: syntheticCpfValue,
      signed_at: FROZEN_CLOCK_ISO,
    }),
    assinatura_engenheiro: JSON.stringify({
      nome: 'Responsável Sintético 03',
      cpf: syntheticCpfValue,
      signed_at: FROZEN_CLOCK_ISO,
    }),
    created_at: '2026-03-19T08:00:00.000Z',
    updated_at: '2026-03-19T18:00:00.000Z',
  } satisfies RdoPdfSource;

  const arrTemplate = {
    id: 'arr-template-sintetico-001',
    titulo: 'Análise sintética de risco da atividade',
    data: FROZEN_CLOCK_ISO,
    status: 'tratada',
    company_id: 'EMP-001',
    company: { razao_social: syntheticCompanyName },
    site_id: 'SITE-001',
    site: { nome: 'Unidade Sintética Norte' },
    atividade_principal: 'Inspeção de equipamento de teste',
    frente_trabalho: 'Área de manutenção sintética',
    condicao_observada:
      'Proteção móvel precisa de conferência antes da operação.',
    risco_identificado: 'Contato acidental com parte móvel',
    nivel_risco: 'alto',
    probabilidade: 'media',
    severidade: 'moderada',
    controles_imediatos: 'Bloqueio, sinalização e verificação por dupla.',
    acao_recomendada: 'Validar a proteção e registrar a liberação.',
    epi_epc_aplicaveis: 'Óculos, luvas e barreira física.',
    responsavel_id: 'USR-002',
    responsavel: { nome: 'Pessoa Fictícia 02' },
    participants: [
      { nome: 'Pessoa Fictícia 03', funcao: 'Operador sintético' },
    ],
    descricao: 'Registro de homologação com dados exclusivamente sintéticos.',
    observacoes: 'Sem atividade ou pessoa real associada.',
    updated_at: FROZEN_CLOCK_ISO,
  };

  const catTemplate = {
    id: 'cat-template-sintetico-001',
    numero: 'CAT-TESTE-001',
    status: 'fechada',
    gravidade: 'moderada',
    tipo: 'Ocorrência sintética sem afastamento',
    data_ocorrencia: FROZEN_CLOCK_ISO,
    local_ocorrencia: 'Área de teste da unidade sintética',
    descricao: 'Exemplo fictício para revisão visual do documento.',
    pessoas_envolvidas: ['Pessoa Fictícia 03'],
    acao_imediata: 'Atividade suspensa para inspeção do equipamento.',
    investigacao_detalhes: 'Causa analisada com cenário sintético.',
    causa_raiz: 'Condição de teste controlada.',
    plano_acao_fechamento: 'Revisar a barreira antes da retomada.',
    licoes_aprendidas: 'Manter inspeção pré-operacional documentada.',
    opened_at: FROZEN_CLOCK_ISO,
    opened_by: { nome: 'Pessoa Fictícia 02' },
    investigated_at: FROZEN_CLOCK_ISO,
    investigated_by: { nome: 'Pessoa Fictícia 01' },
    closed_at: FROZEN_CLOCK_ISO,
    closed_by: { nome: 'Responsável Sintético 01' },
    worker: { nome: 'Pessoa Fictícia 03' },
    company_id: 'EMP-001',
    company: { razao_social: syntheticCompanyName },
    site: { nome: 'Unidade Sintética Norte' },
    attachments: [
      {
        file_name: 'evidencia-sintetica.png',
        category: 'evidência',
        file_type: 'image/png',
      },
    ],
  };

  const didTemplate = {
    id: 'did-template-sintetico-001',
    titulo: 'Alinhamento sintético do início do dia',
    data: FROZEN_CLOCK_ISO,
    turno: 'manha',
    status: 'executado',
    company_id: 'EMP-001',
    company: { razao_social: syntheticCompanyName },
    site_id: 'SITE-001',
    site: { nome: 'Unidade Sintética Norte' },
    responsavel: { nome: 'Pessoa Fictícia 02' },
    frente_trabalho: 'Área de manutenção sintética',
    atividade_principal: 'Inspeção pré-operacional',
    descricao: 'Alinhamento fictício usado apenas para homologação visual.',
    atividades_planejadas: 'Conferir proteção, ferramentas e isolamento.',
    riscos_operacionais: 'Contato com parte móvel e circulação de terceiros.',
    controles_planejados:
      'Bloqueio, sinalização e acompanhamento de responsável.',
    epi_epc_aplicaveis: 'Óculos, luvas e barreira física.',
    observacoes: 'Dados sintéticos, sem referência a unidade real.',
    participants: [
      { nome: 'Pessoa Fictícia 03', funcao: 'Operador sintético' },
      { nome: 'Pessoa Fictícia 04', funcao: 'Apoio sintético' },
    ],
    created_at: FROZEN_CLOCK_ISO,
    updated_at: FROZEN_CLOCK_ISO,
  };

  const dossierBase = {
    code: 'DOS-TESTE-001',
    companyId: 'EMP-001',
    companyName: syntheticCompanyName,
    companyLogoUrl: null,
    generatedAt: FROZEN_CLOCK_ISO,
    summary: {
      trainings: 1,
      assignments: 1,
      pts: 1,
      cats: 1,
      attachments: 1,
      officialDocuments: 1,
      pendingOfficialDocuments: 1,
      supportingAttachments: 1,
    },
    truncation: {
      limit: 100,
      truncated: false,
      datasets: {
        trainings: false,
        assignments: false,
        pts: false,
        cats: false,
        workers: false,
      },
    },
    inclusionPolicy: {
      officialDocuments: 'Documentos sintéticos governados.',
      pendingOfficialDocuments: 'Pendências sintéticas de demonstração.',
      supportingAttachments: 'Anexo de teste.',
      zipBundle: 'Não aplicável à prévia estática.',
      notes: ['Dados fictícios para revisão visual.'],
    },
    attachmentLines: [
      {
        tipo: 'evidência',
        referencia: 'EVD-TESTE-001',
        arquivo: 'evidencia-sintetica.png',
        url: '',
      },
    ],
    governedDocumentLines: [
      {
        modulo: 'apr',
        modulo_label: 'APR',
        referencia: 'APR-TESTE-001',
        codigo_documento: 'APR-TESTE-001',
        arquivo: 'apr-sintetica.pdf',
        disponibilidade: 'ready',
        emitido_em: FROZEN_CLOCK_ISO,
      },
    ],
    pendingGovernedDocumentLines: [
      {
        modulo: 'pt',
        modulo_label: 'PT',
        referencia: 'PT-TESTE-001',
        status_atual: 'rascunho',
        pendencia: 'Assinatura sintética pendente.',
      },
    ],
    trainings: [
      {
        id: 'TRN-001',
        nome: 'Capacitação sintética NR-35',
        nrCodigo: 'NR-35',
        dataConclusao: FROZEN_CLOCK_ISO,
        dataVencimento: isoOffset(86_400_000),
        status: 'Válido',
      },
    ],
    assignments: [
      {
        id: 'EPI-001',
        epiNome: 'Capacete sintético',
        ca: 'CA-TESTE-001',
        validadeCa: isoOffset(86_400_000),
        status: 'entregue',
        entregueEm: FROZEN_CLOCK_ISO,
        devolvidoEm: null,
      },
    ],
    pts: [
      {
        id: 'PT-001',
        numero: 'PT-TESTE-001',
        titulo: 'Inspeção sintética',
        status: 'aprovada',
        responsavel: 'Pessoa Fictícia 02',
        dataInicio: FROZEN_CLOCK_ISO,
        dataFim: isoOffset(3_600_000),
      },
    ],
    cats: [
      {
        id: 'CAT-001',
        numero: 'CAT-TESTE-001',
        status: 'fechada',
        gravidade: 'moderada',
        dataOcorrencia: FROZEN_CLOCK_ISO,
        descricao: 'Evento fictício de teste.',
      },
    ],
  };

  const employeeDossier = {
    ...dossierBase,
    kind: 'employee',
    id: 'dossie-colaborador-sintetico-001',
    subject: {
      id: 'USR-003',
      nome: 'Pessoa Fictícia 03',
      funcao: 'Operador sintético',
      status: true,
      profileName: 'Trabalhador sintético',
      siteName: 'Unidade Sintética Norte',
      cpf: formatCpf(syntheticCpfValue),
      updatedAt: FROZEN_CLOCK_ISO,
    },
  };

  const siteDossier = {
    ...dossierBase,
    kind: 'site',
    id: 'dossie-unidade-sintetica-001',
    subject: {
      id: 'SITE-001',
      nome: 'Unidade Sintética Norte',
      endereco: 'Endereço fictício de homologação',
      cidade: 'Cidade Sintética',
      estado: 'TS',
      status: true,
      updatedAt: FROZEN_CLOCK_ISO,
    },
    workers: [
      {
        id: 'USR-003',
        nome: 'Pessoa Fictícia 03',
        funcao: 'Operador sintético',
        profileName: 'Trabalhador sintético',
        status: true,
      },
    ],
  };

  const dailyReportSource = {
    companyName: syntheticCompanyName,
    companyLogoUrl: null,
    siteName: 'Unidade Sintética Norte',
    userName: 'Pessoa Fictícia 02',
    generatedAt: FROZEN_CLOCK_ISO,
    summary: {
      total: 4,
      critical: 1,
      high: 1,
      medium: 1,
      documents: 1,
      health: 0,
      actions: 1,
      slaBreached: 0,
      slaDueToday: 1,
    },
    complianceScore: 82,
    pendingApprovals: { aprs: 1, pts: 1, checklists: 0, nonconformities: 0 },
    riskSummary: { alto: 1, medio: 1, baixo: 2 },
    recentActivities: [
      {
        type: 'apr',
        title: 'APR sintética revisada',
        description: 'Revisão de risco fictícia',
        timestamp: FROZEN_CLOCK_ISO,
        user: 'Pessoa Fictícia 02',
      },
      {
        type: 'pt',
        title: 'PT sintética emitida',
        description: 'Emissão para teste',
        timestamp: FROZEN_CLOCK_ISO,
        user: 'Pessoa Fictícia 03',
      },
    ],
    siteCompliance: [
      {
        siteId: 'SITE-001',
        siteName: 'Unidade Sintética Norte',
        score: 82,
        label: 'Em acompanhamento',
      },
    ],
  };

  const report = {
    id: 'rep-homolog-001',
    titulo: 'Fechamento mensal de conformidade',
    mes: 3,
    ano: 2026,
    companyName: syntheticCompanyName,
    companyLogoUrl: syntheticLogoDataUrl,
    estatisticas: {
      aprs_count: 14,
      pts_count: 9,
      dds_count: 18,
      checklists_count: 27,
      trainings_count: 11,
    },
    analise_gandra:
      'O periodo apresenta boa disciplina documental, com principal desvio concentrado em isolamento de area em atividades de altura. Recomenda-se reforco imediato de segregacao, auditoria de kits de bloqueio e nova verificacao de campo em 7 dias.',
    created_at: FROZEN_CLOCK_ISO,
  };

  // --- APR (gerador real) ---
  currentDocument = 'apr-template-final-assinada.pdf';
  await emitFromGenerator('apr-template-final-assinada.pdf', () =>
    generateAprPdf(apr as any, signatures as any, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    }),
  );

  currentDocument = 'apr-template-rascunho.pdf';
  const aprDraft = { ...apr, status: 'Pendente' };
  await emitFromGenerator('apr-template-rascunho.pdf', () =>
    generateAprPdf(aprDraft as any, [], {
      save: false,
      output: 'base64',
      draftWatermark: true,
    }),
  );

  const generatePtPdf = async (
    ptSource: any,
    signaturesInput: any[],
    options?: { draftWatermark?: boolean },
  ) => {
    const isDraft = options?.draftWatermark ?? false;
    const code =
      String(ptSource?.numero || '').trim() || buildPtDocumentCode(ptSource);
    let validationUrl = '';
    let finalPdfHash = ptSource?.final_pdf_hash_sha256 ?? null;

    if (!isDraft && ptSource?.id) {
      try {
        const response = await api.get<{
          documentCode?: string;
          token?: string | null;
          finalPdfHash?: string | null;
        }>(`/pts/${ptSource.id}/validation-context`);
        finalPdfHash = response.data?.finalPdfHash ?? finalPdfHash;
        validationUrl = buildValidationUrl(code, response.data?.token ?? null);
      } catch {
        validationUrl = buildValidationUrl(code, null);
      }
    }

    const logoDataUrl = await resolveCompanyLogoDataUrl(ptSource?.company);
    const resolveEvidencePhotoDataUrl = async (
      photoIndex: number,
    ): Promise<string | null> => {
      if (!ptSource?.id) return null;
      try {
        const response = await api.get<{ url?: string | null }>(
          `/pts/${ptSource.id}/photos/${photoIndex}/access`,
        );
        return response.data?.url ?? null;
      } catch {
        return null;
      }
    };

    const { buffer, filename } = await generateOfficialPtPdf(
      ptSource,
      signaturesInput,
      {
        code,
        validationCode: code,
        validationUrl,
        finalPdfHash,
        isDraft,
        logoDataUrl,
        resolveEvidencePhotoDataUrl,
        generatedAt: FROZEN_CLOCK_ISO,
      },
    );

    return {
      base64: buffer.toString('base64'),
      filename,
    };
  };

  const petSignatures = [
    {
      type: 'drawn',
      user_id: 'USR-002',
      user: {
        nome: 'Responsável Sintético 01',
        funcao: 'Engenheiro de Segurança do Trabalho',
      },
      created_at: isoOffset(-25 * 60000),
      signed_at: isoOffset(-25 * 60000),
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
    {
      type: 'drawn',
      user_id: 'USR-005',
      user: {
        nome: 'Vigia Sintético 05',
        funcao: 'Técnico em Segurança do Trabalho',
      },
      created_at: isoOffset(-23 * 60000),
      signed_at: isoOffset(-23 * 60000),
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
    {
      type: 'drawn',
      user_id: 'USR-003',
      user: {
        nome: 'Pessoa Fictícia 03',
        funcao: 'Caldeireiro',
      },
      created_at: isoOffset(-21 * 60000),
      signed_at: isoOffset(-21 * 60000),
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
    {
      type: 'drawn',
      user_id: 'USR-004',
      user: {
        nome: 'Pessoa Fictícia 04',
        funcao: 'Soldador',
      },
      created_at: isoOffset(-18 * 60000),
      signed_at: isoOffset(-18 * 60000),
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
  ];

  // --- PT (gerador oficial do servidor: 4 variantes) ---
  currentDocument = 'pt-template-final.pdf';
  await emitFromGenerator('pt-template-final.pdf', () =>
    generatePtPdf(pt as any, ptSignatures as any, {
      draftWatermark: false,
    }),
  );

  currentDocument = 'pet-template-final.pdf';
  await emitFromGenerator('pet-template-final.pdf', () =>
    generatePtPdf(pet as any, petSignatures as any, {
      draftWatermark: false,
    }),
  );

  // --- Checklist (gerador oficial do servidor com validation-context como na tela) ---
  const generateChecklistPdf = async (
    checklistSource: any,
    signaturesInput: any,
    options?: { draftWatermark?: boolean },
  ) => {
    const isDraft = options?.draftWatermark === true;
    let code = buildChecklistDocumentCode({
      id: checklistSource?.id,
      titulo: checklistSource?.titulo,
      data: checklistSource?.data,
    });
    let validationUrl = '';
    if (!isDraft && checklistSource?.id) {
      try {
        const response = await api.get<{
          documentCode?: string | null;
          token?: string | null;
        }>(`/checklists/${checklistSource.id}/validation-context`);
        if (response.data?.documentCode) {
          code = response.data.documentCode;
        }
        validationUrl = buildValidationUrl(code, response.data?.token ?? null);
      } catch {
        validationUrl = buildValidationUrl(code, null);
      }
    }
    const logoDataUrl = await resolveCompanyLogoDataUrl(
      checklistSource?.company,
    );
    const { buffer } = await generateOfficialChecklistPdf(
      checklistSource,
      signaturesInput,
      {
        code,
        validationUrl,
        isDraft,
        logoDataUrl,
        generatedAt: FROZEN_CLOCK_ISO,
      },
    );
    return buffer.toString('base64');
  };

  currentDocument = 'checklist-template-final-assinado.pdf';
  await emitFromGenerator('checklist-template-final-assinado.pdf', () =>
    generateChecklistPdf(checklist as any, signatures as any, {
      draftWatermark: false,
    }),
  );

  // --- Auditoria (gerador oficial do servidor com validation-context como na tela) ---
  const generateAuditPdf = async (
    auditSource: any,
    options?: { draftWatermark?: boolean },
  ) => {
    const isDraft = options?.draftWatermark === true;
    let code =
      auditSource.document_code ||
      buildAuditDocumentCode(auditSource.id, auditSource.data_auditoria);
    let validationUrl = '';
    if (!isDraft && auditSource?.id) {
      try {
        const response = await api.get<{
          documentCode?: string | null;
          token?: string | null;
        }>(`/audits/${auditSource.id}/validation-context`);
        if (response.data?.documentCode) {
          code = response.data.documentCode;
        }
        validationUrl = buildValidationUrl(code, response.data?.token ?? null);
      } catch {
        validationUrl = buildValidationUrl(code, null);
      }
    }
    const logoDataUrl = await resolveCompanyLogoDataUrl(auditSource.company);
    const { buffer } = await generateOfficialAuditPdf(auditSource, {
      code,
      validationUrl,
      isDraft,
      logoDataUrl,
      generatedAt: FROZEN_CLOCK_ISO,
    });
    return buffer.toString('base64');
  };

  currentDocument = 'auditoria-template-final.pdf';
  await emitFromGenerator('auditoria-template-final.pdf', () =>
    generateAuditPdf(audit as any, {
      draftWatermark: false,
    }),
  );

  // --- DDS (gerador oficial do servidor com validation-context como na tela) ---
  const generateDdsPdf = async (
    ddsSource: any,
    signaturesInput: any,
    videoAttachments: any[] = [],
    options?: { draftWatermark?: boolean },
  ) => {
    const isDraft = options?.draftWatermark === true;
    const code =
      ddsSource?.document_code ||
      buildDdsDocumentCode({
        id: ddsSource?.id,
        tema: ddsSource?.tema,
        data: ddsSource?.data,
      });
    const validationUrl = isDraft
      ? ''
      : buildValidationUrl(code, ddsSource?.validation_token);
    const logoDataUrl = await resolveCompanyLogoDataUrl(ddsSource?.company);
    const { buffer } = await generateOfficialDdsPdf(
      ddsSource,
      signaturesInput,
      videoAttachments,
      {
        code,
        validationUrl,
        isDraft,
        logoDataUrl,
        generatedAt: FROZEN_CLOCK_ISO,
      },
    );
    return buffer.toString('base64');
  };

  currentDocument = 'dds-template-final-assinado.pdf';
  await emitFromGenerator('dds-template-final-assinado.pdf', async () => {
    const validationContext = await ddsService.getValidationContext(dds.id);
    return generateDdsPdf(
      {
        ...(dds as any),
        document_code: validationContext.documentCode,
        validation_token: validationContext.token,
      },
      ddsSignatures as any,
      [],
      {
        draftWatermark: false,
      },
    );
  });

  currentDocument = 'dds-template-equipe-grande.pdf';
  await emitFromGenerator('dds-template-equipe-grande.pdf', async () => {
    const validationContext = await ddsService.getValidationContext(
      ddsLarge.id,
    );
    return generateDdsPdf(
      {
        ...(ddsLarge as any),
        document_code: validationContext.documentCode,
        validation_token: validationContext.token,
      },
      largeDdsSignatures as any,
      [],
      {
        draftWatermark: false,
      },
    );
  });

  // --- Treinamento (gerador real: certificado NR-1 completo e comprovante incompleto) ---
  currentDocument = 'certificado-treinamento-template.pdf';
  await emitFromGenerator('certificado-treinamento-template.pdf', () =>
    generateTrainingPdf(training as any, trainingSignatures as any, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    }),
  );

  currentDocument = 'comprovante-treinamento-template.pdf';
  await emitFromGenerator('comprovante-treinamento-template.pdf', () =>
    generateTrainingPdf(
      incompleteTraining as any,
      incompleteTrainingSignatures as any,
      {
        save: false,
        output: 'base64',
        draftWatermark: false,
      },
    ),
  );

  // --- Relatório mensal (gerador real; cópia local sempre em modo rascunho) ---
  currentDocument = 'relatorio-mensal-template.pdf';
  await emitFromGenerator('relatorio-mensal-template.pdf', async () => {
    const monthlyLogoUrl = await resolveCompanyLogoDataUrl();
    return generateMonthlyReportPdf(
      { ...report, companyLogoUrl: monthlyLogoUrl },
      {
        save: false,
        output: 'base64',
        draftWatermark: true,
      },
    );
  });

  // --- RDO (gerador oficial do servidor com validation-context como na tela) ---
  const generateRdoPdf = async (
    rdoSource: RdoPdfSource,
    options?: { draftWatermark?: boolean },
  ) => {
    const isDraft = options?.draftWatermark === true;
    let code = buildRdoDocumentCode(
      rdoSource.id || rdoSource.numero,
      rdoSource.data,
    );
    let validationUrl = '';
    if (!isDraft && rdoSource.id) {
      try {
        const response = await api.get<{
          documentCode?: string | null;
          token?: string | null;
        }>(`/rdos/${rdoSource.id}/validation-context`);
        if (response.data?.documentCode) {
          code = response.data.documentCode;
        }
        validationUrl = buildValidationUrl(code, response.data?.token ?? null);
      } catch {
        validationUrl = buildValidationUrl(code, null);
      }
    }
    const logoDataUrl = await resolveCompanyLogoDataUrl(rdoSource.company);
    const { buffer } = await generateOfficialRdoPdf(rdoSource, {
      code,
      validationUrl,
      isDraft,
      logoDataUrl,
      generatedAt: FROZEN_CLOCK_ISO,
    });
    return buffer.toString('base64');
  };

  currentDocument = 'rdo-template-final-assinado.pdf';
  await emitFromGenerator('rdo-template-final-assinado.pdf', () =>
    generateRdoPdf(rdo, {
      draftWatermark: false,
    }),
  );

  // --- ARR (gerador real) ---
  currentDocument = 'arr-template-final.pdf';
  await emitFromGenerator('arr-template-final.pdf', () =>
    generateArrPdf(arrTemplate as any, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    }),
  );

  // --- CAT (gerador real) ---
  currentDocument = 'cat-template-fechada-assinada.pdf';
  await emitFromGenerator('cat-template-fechada-assinada.pdf', () =>
    generateCatPdf(catTemplate as any, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    }),
  );

  // --- DID (gerador oficial do servidor com validation-context como na tela) ---
  const generateDidPdf = async (
    didSource: any,
    options?: { draftWatermark?: boolean },
  ) => {
    const isDraft = options?.draftWatermark === true;
    let code = buildDidDocumentCode({
      id: didSource?.id,
      titulo: didSource?.titulo,
      data: didSource?.data,
      created_at: didSource?.created_at,
    });
    let validationUrl = '';
    if (!isDraft && didSource?.id) {
      try {
        const response = await api.get<{
          documentCode?: string | null;
          token?: string | null;
        }>(`/dids/${didSource.id}/validation-context`);
        if (response.data?.documentCode) {
          code = response.data.documentCode;
        }
        validationUrl = buildValidationUrl(code, response.data?.token ?? null);
      } catch {
        validationUrl = buildValidationUrl(code, null);
      }
    }
    const logoDataUrl = await resolveCompanyLogoDataUrl(didSource?.company);
    const { buffer } = await generateOfficialDidPdf(didSource, {
      code,
      validationUrl,
      isDraft,
      logoDataUrl,
      generatedAt: FROZEN_CLOCK_ISO,
    });
    return buffer.toString('base64');
  };

  currentDocument = 'did-template-executado.pdf';
  await emitFromGenerator('did-template-executado.pdf', () =>
    generateDidPdf(didTemplate, {
      draftWatermark: false,
    }),
  );

  // --- Dossiês (gerador real) ---
  currentDocument = 'dossie-colaborador-template.pdf';
  await emitFromGenerator('dossie-colaborador-template.pdf', () =>
    generateDossierPdf(employeeDossier as any, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    }),
  );

  currentDocument = 'dossie-unidade-template.pdf';
  await emitFromGenerator('dossie-unidade-template.pdf', () =>
    generateDossierPdf(siteDossier as any, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    }),
  );

  // --- Relatório diário (gerador real) ---
  currentDocument = 'relatorio-diario-template.pdf';
  await emitFromGenerator('relatorio-diario-template.pdf', () =>
    generateDailyReportPdf(dailyReportSource, {
      save: false,
      output: 'base64',
    }),
  );

  // --- Variantes de rascunho e sem logo ---
  currentDocument = 'pt-template-rascunho.pdf';
  const ptDraft = {
    ...pt,
    status: 'Pendente',
    encerrado_por: undefined,
    data_hora_real_fim: undefined,
    condicao_area_encerramento: undefined,
    observacoes_encerramento: undefined,
    trabalho_altura_checklist: buildHomologPtChecklist(
      'trabalho_altura_checklist',
      {
        parte_solo: { resposta: 'Não' },
        checklist_telhado: {
          resposta: 'Não aplicável',
          justificativa:
            'Atividade executada em plataforma elevatória, sem acesso a telhado.',
        },
        checklist_escadas: {
          resposta: 'Sim',
          justificativa:
            'Checklist pré-uso HSE-PRO-007 preenchido para a plataforma.',
        },
        linha_vida: { resposta: 'Não' },
        retirada_risco: { resposta: 'Não' },
        isolamento_sinalizacao: { resposta: 'Sim' },
        equipamentos_secundarios: { resposta: undefined },
        risco_queda_objetos: { resposta: 'Não' },
        proximidade_energia_presente: { resposta: 'Não' },
        desligamento_nr10_realizado: {
          resposta: 'Não aplicável',
          justificativa: 'Circuito desenergizado fora da área de influência.',
        },
        cabos_retrateis: {
          resposta: 'Não aplicável',
          justificativa:
            'Utilizado talabarte duplo conectado ao ponto da plataforma.',
        },
        ancoragem: { resposta: undefined },
      },
    ),
  };
  await emitFromGenerator('pt-template-rascunho.pdf', () =>
    generatePtPdf(ptDraft as any, [], {
      draftWatermark: true,
    }),
  );

  currentDocument = 'pet-template-rascunho.pdf';
  const petDraft = {
    ...pet,
    status: 'Pendente',
    data_hora_fim: isoOffset(6 * 3600000),
    aprovado_por_id: undefined,
    aprovado_por: undefined,
    aprovado_em: undefined,
    medicoes_atmosfericas: pet.medicoes_atmosfericas.slice(0, 1),
    fotos_evidencia: pet.fotos_evidencia.slice(0, 1),
    prorrogacoes: [],
    acessos: [],
    encerrado_por: undefined,
    data_hora_real_fim: undefined,
    condicao_area_encerramento: undefined,
    motivo_encerramento: undefined,
    observacoes_encerramento: undefined,
  };
  await emitFromGenerator('pet-template-rascunho.pdf', () =>
    generatePtPdf(petDraft as any, [], {
      draftWatermark: true,
    }),
  );

  currentDocument = 'pt-template-sem-logo.pdf';
  await withoutCompanyLogo(() =>
    emitFromGenerator('pt-template-sem-logo.pdf', () =>
      generatePtPdf(pt as any, ptSignatures as any, {
        draftWatermark: false,
      }),
    ),
  );

  currentDocument = 'checklist-template-rascunho.pdf';
  const checklistDraft = { ...checklist, status: 'Pendente' };
  await emitFromGenerator('checklist-template-rascunho.pdf', () =>
    generateChecklistPdf(checklistDraft as any, [], {
      draftWatermark: true,
    }),
  );

  currentDocument = 'dds-template-rascunho.pdf';
  const ddsDraft = { ...dds, status: 'rascunho' };
  await emitFromGenerator('dds-template-rascunho.pdf', () =>
    generateDdsPdf(ddsDraft as any, [], [], {
      draftWatermark: true,
    }),
  );

  currentDocument = 'rdo-template-rascunho.pdf';
  const rdoDraft: RdoPdfSource = {
    ...rdo,
    status: 'rascunho',
    assinatura_responsavel: undefined,
    assinatura_engenheiro: undefined,
  };
  await emitFromGenerator('rdo-template-rascunho.pdf', () =>
    generateRdoPdf(rdoDraft, {
      draftWatermark: true,
    }),
  );

  currentDocument = 'arr-template-rascunho.pdf';
  const arrDraft = { ...arrTemplate, status: 'rascunho' };
  await emitFromGenerator('arr-template-rascunho.pdf', () =>
    generateArrPdf(arrDraft as any, {
      save: false,
      output: 'base64',
      draftWatermark: true,
    }),
  );

  currentDocument = 'auditoria-template-rascunho.pdf';
  await emitFromGenerator('auditoria-template-rascunho.pdf', () =>
    generateAuditPdf(audit as any, {
      draftWatermark: true,
    }),
  );

  currentDocument = 'cat-template-rascunho.pdf';
  const catDraft = { ...catTemplate, status: 'aberta' };
  await emitFromGenerator('cat-template-rascunho.pdf', () =>
    generateCatPdf(catDraft as any, {
      save: false,
      output: 'base64',
      draftWatermark: true,
    }),
  );

  currentDocument = 'did-template-rascunho.pdf';
  const didDraft = { ...didTemplate, status: 'rascunho' };
  await emitFromGenerator('did-template-rascunho.pdf', () =>
    generateDidPdf(didDraft, {
      draftWatermark: true,
    }),
  );

  currentDocument = 'rdo-template-sem-logo.pdf';
  await withoutCompanyLogo(() =>
    emitFromGenerator('rdo-template-sem-logo.pdf', () =>
      generateRdoPdf(rdo, {
        draftWatermark: false,
      }),
    ),
  );

  const buildLongNarrative = (prefix: string, targetChars: number): string => {
    const chunks: string[] = [];
    let index = 1;
    while (chunks.join(' ').length < targetChars - 160) {
      const tag = `${prefix}_${String(index).padStart(3, '0')}`;
      chunks.push(
        `Registro ${tag}: verificacao detalhada de seguranca operacional, protecoes coletivas, sinalizacao de area, controle documental e acompanhamento integral em campo.`,
      );
      index += 1;
    }
    return chunks.join(' ').slice(0, targetChars).trim();
  };

  const assertAllWordsPresentInPdf = async (
    pdfBuffer: Buffer,
    filename: string,
    expectedText: string,
  ): Promise<number> => {
    const parser = new PDFParse({ data: pdfBuffer });
    let rawText = '';
    try {
      const result = await parser.getText();
      rawText = result.text || '';
    } finally {
      await parser.destroy();
    }
    const normalize = (value: string) =>
      value
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    const normalizedPdf = normalize(rawText);
    const compactPdf = normalizedPdf.replace(/\s+/g, '');
    const words = new Set(
      normalize(expectedText).match(/[a-z0-9]+(?:[_-][a-z0-9]+)*/g) || [],
    );
    const missing: string[] = [];
    for (const word of words) {
      if (!normalizedPdf.includes(word) && !compactPdf.includes(word)) {
        missing.push(word);
      }
    }
    if (missing.length > 0) {
      throw new Error(
        `Long-text completeness failed for ${filename}: ${missing.length} words missing (sample: ${missing.slice(0, 10).join(', ')})`,
      );
    }
    fs.appendFileSync(
      path.join(outputDir, 'long-text-completeness.jsonl'),
      `${JSON.stringify({
        filename,
        checkedWords: words.size,
        missingWords: 0,
        status: 'PASS',
      })}\n`,
      'utf-8',
    );
    return words.size;
  };

  // Variante de texto longo: PT (gerador real)
  const ptLongDesc = buildLongNarrative('PTLONGO', 3_500);
  const ptLong = {
    ...pt,
    id: 'pt-homolog-long-001',
    numero: 'PT-2026-LONG-001',
    descricao: ptLongDesc,
  };
  currentDocument = 'pt-template-texto-longo.pdf';
  const ptLongPdf = await emitFromGenerator('pt-template-texto-longo.pdf', () =>
    generatePtPdf(ptLong as any, ptSignatures as any, {
      draftWatermark: false,
    }),
  );
  await assertAllWordsPresentInPdf(
    ptLongPdf,
    'pt-template-texto-longo.pdf',
    ptLongDesc,
  );

  // Variante de texto longo: RDO (gerador oficial do servidor)
  const rdoLongObs = buildLongNarrative('RDOLONGO', 3_500);
  const rdoLong: RdoPdfSource = {
    ...rdo,
    id: 'rdo-homolog-long-001',
    numero: 'RDO-2026-LONG-001',
    observacoes: rdoLongObs,
    assinatura_engenheiro: undefined,
  };
  currentDocument = 'rdo-template-texto-longo.pdf';
  const rdoLongPdf = await emitFromGenerator(
    'rdo-template-texto-longo.pdf',
    () =>
      generateRdoPdf(rdoLong, {
        draftWatermark: false,
      }),
  );
  await assertAllWordsPresentInPdf(
    rdoLongPdf,
    'rdo-template-texto-longo.pdf',
    rdoLongObs,
  );

  // Variante de texto longo: Checklist (gerador real)
  const chkLongDesc = buildLongNarrative('CHKLONGO', 3_500);
  const checklistLong = {
    ...checklist,
    id: 'chk-homolog-long-001',
    titulo: 'Checklist de Inspeção — Texto Longo',
    descricao: chkLongDesc,
    itens: (checklist.itens || []).map((item: any, idx: number) =>
      idx === 0 ? { ...item, observacao: chkLongDesc } : item,
    ),
  };
  currentDocument = 'checklist-template-texto-longo.pdf';
  const chkLongPdf = await emitFromGenerator(
    'checklist-template-texto-longo.pdf',
    () =>
      generateChecklistPdf(checklistLong as any, signatures as any, {
        draftWatermark: false,
      }),
  );
  await assertAllWordsPresentInPdf(
    chkLongPdf,
    'checklist-template-texto-longo.pdf',
    chkLongDesc,
  );

  // Variante de texto longo: APR (gerador real)
  const aprLongDesc = buildLongNarrative('APRDESC', 3_500);
  const aprLongPrev = buildLongNarrative('APRMEDIDAS', 3_500);
  const aprLong = {
    ...apr,
    id: 'apr-homolog-long-001',
    numero: 'APR-2026-LONG-001',
    descricao: aprLongDesc,
    risk_items: apr.risk_items.map((item, idx) =>
      idx === 0 ? { ...item, medidas_prevencao: aprLongPrev } : item,
    ),
  };
  currentDocument = 'apr-template-texto-longo.pdf';
  const aprLongPdf = await emitFromGenerator(
    'apr-template-texto-longo.pdf',
    () =>
      generateAprPdf(aprLong as any, signatures as any, {
        save: false,
        output: 'base64',
        draftWatermark: false,
      }),
  );
  await assertAllWordsPresentInPdf(
    aprLongPdf,
    'apr-template-texto-longo.pdf',
    `${aprLongDesc} ${aprLongPrev}`,
  );

  fs.writeFileSync(
    path.join(outputDir, 'README.md'),
    [
      '# Rodada de Homologacao de PDFs',
      '',
      `Gerado em: ${formatDateTime(FROZEN_CLOCK_ISO)}`,
      '',
      'Arquivos:',
      ...Object.keys(galleryTemplateMetadata).map(
        (filename) => `- ${filename}`,
      ),
      '',
      'Objetivo: revisao visual documento por documento apos consolidacao do PDF Master System.',
      '',
      'Warnings de largura do autoTable:',
      ...(autoTableWarnings.length
        ? autoTableWarnings.map(
            (warning) => `- ${warning.document}: ${warning.message}`,
          )
        : ['- Nenhum warning capturado.']),
      '',
    ].join('\n'),
    'utf-8',
  );

  const missingFixtures = Object.keys(VALIDATION_CONTEXT_FIXTURES).filter(
    (key) => !stubStats.validationContexts.has(key),
  );
  if (missingFixtures.length > 0) {
    throw new Error(
      `Fixture(s) de validation-context não exercitadas pelos geradores reais: ${missingFixtures.join(', ')}`,
    );
  }
  if (stubStats.logoWithImage < 1 || stubStats.logoWithoutImage < 2) {
    throw new Error(
      `Stub de /companies/current/logo não foi exercitado como esperado (comLogo=${stubStats.logoWithImage}, semLogo=${stubStats.logoWithoutImage}).`,
    );
  }
  if (stubStats.ptPhotos < 2) {
    throw new Error(
      `Stub de fotos de evidência da PT não foi exercitado (hits=${stubStats.ptPhotos}).`,
    );
  }

  console.warn = originalWarn;
  process.stdout.write = originalStdoutWrite as typeof process.stdout.write;
  process.stderr.write = originalStderrWrite as typeof process.stderr.write;
  console.log(`PDFs de homologacao gerados em: ${outputDir}`);
}

main().catch((error) => {
  console.error('Falha ao gerar PDFs de homologacao:', error);
  process.exitCode = 1;
});
