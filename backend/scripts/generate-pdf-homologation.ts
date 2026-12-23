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
import type { Rdo } from '../../frontend/src/services/rdosService';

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
      'frontend/src/lib/pdf/ptGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'checklist-template-final-assinado.pdf': {
    document: 'Checklist · final assinado',
    endpoint:
      'frontend/src/lib/pdf/checklistGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'auditoria-template-final.pdf': {
    document: 'Auditoria · final',
    endpoint:
      'frontend/src/lib/pdf/auditGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'dds-template-final-assinado.pdf': {
    document: 'DDS · final assinado',
    endpoint:
      'frontend/src/lib/pdf/ddsGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'dds-template-equipe-grande.pdf': {
    document: 'DDS · equipe grande (25 participantes e aprovações)',
    endpoint:
      'frontend/src/lib/pdf/ddsGenerator.ts (gerador de modelo; sem HTTP)',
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
      'frontend/src/lib/pdf/rdoGenerator.ts (gerador de modelo; sem HTTP)',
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
      'frontend/src/lib/pdf/didGenerator.ts (gerador de modelo; sem HTTP)',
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
      'frontend/src/lib/pdf/ptGenerator.ts (gerador de modelo; rascunho sem HTTP)',
  },
  'checklist-template-rascunho.pdf': {
    document: 'Checklist · rascunho',
    endpoint:
      'frontend/src/lib/pdf/checklistGenerator.ts (gerador de modelo; rascunho sem HTTP)',
  },
  'dds-template-rascunho.pdf': {
    document: 'DDS · rascunho',
    endpoint:
      'frontend/src/lib/pdf/ddsGenerator.ts (gerador de modelo; rascunho sem HTTP)',
  },
  'rdo-template-rascunho.pdf': {
    document: 'RDO · rascunho',
    endpoint:
      'frontend/src/lib/pdf/rdoGenerator.ts (gerador de modelo; rascunho sem HTTP)',
  },
  'arr-template-rascunho.pdf': {
    document: 'ARR · rascunho',
    endpoint:
      'frontend/src/lib/pdf/arrGenerator.ts (gerador de modelo; rascunho sem HTTP)',
  },
  'auditoria-template-rascunho.pdf': {
    document: 'Auditoria · rascunho',
    endpoint:
      'frontend/src/lib/pdf/auditGenerator.ts (gerador de modelo; rascunho sem HTTP)',
  },
  'cat-template-rascunho.pdf': {
    document: 'CAT · rascunho',
    endpoint:
      'frontend/src/lib/pdf/catGenerator.ts (gerador de modelo; rascunho sem HTTP)',
  },
  'pt-template-sem-logo.pdf': {
    document: 'Permissão de Trabalho · modelo (fallback sem logo)',
    endpoint:
      'frontend/src/lib/pdf/ptGenerator.ts (gerador de modelo sem logo; fallback textual)',
  },
  'rdo-template-sem-logo.pdf': {
    document: 'RDO · final assinado (sem logo)',
    endpoint:
      'frontend/src/lib/pdf/rdoGenerator.ts (gerador de modelo sem logo; fallback)',
  },
  'pt-template-texto-longo.pdf': {
    document: 'PT · final (texto longo)',
    endpoint:
      'frontend/src/lib/pdf/ptGenerator.ts (gerador de modelo; texto longo sem truncamento)',
  },
  'rdo-template-texto-longo.pdf': {
    document: 'RDO · final (texto longo)',
    endpoint:
      'frontend/src/lib/pdf/rdoGenerator.ts (gerador de modelo; texto longo sem truncamento)',
  },
  'checklist-template-texto-longo.pdf': {
    document: 'Checklist · final (texto longo)',
    endpoint:
      'frontend/src/lib/pdf/checklistGenerator.ts (gerador de modelo; texto longo sem truncamento)',
  },
  'apr-template-texto-longo.pdf': {
    document: 'APR · final (texto longo)',
    endpoint:
      'frontend/src/lib/pdf/aprGenerator.ts (gerador de produção; texto longo sem truncamento)',
  },
  'did-template-rascunho.pdf': {
    document: 'DID · rascunho',
    endpoint:
      'frontend/src/lib/pdf/didGenerator.ts (gerador de modelo; rascunho sem HTTP)',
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
    { formatDateTime },
    { default: api },
    { clearCompanyLogoCache, resolveCompanyLogoDataUrl },
    { ddsService },
    { generateAprPdf },
    { generatePtPdf },
    { generateChecklistPdf },
    { generateAuditPdf },
    { generateDdsPdf },
    { generateTrainingPdf },
    { generateRdoPdf },
    { generateArrPdf },
    { generateCatPdf },
    { generateDidPdf },
    { generateDossierPdf },
    { generateDailyReportPdf },
    { generateMonthlyReportPdf },
  ] = await Promise.all([
    import('../../frontend/src/lib/pdf-system'),
    import('../../frontend/src/lib/api'),
    import('../../frontend/src/lib/pdf/companyLogo'),
    import('../../frontend/src/services/ddsService'),
    import('../../frontend/src/lib/pdf/aprGenerator'),
    import('../../frontend/src/lib/pdf/ptGenerator'),
    import('../../frontend/src/lib/pdf/checklistGenerator'),
    import('../../frontend/src/lib/pdf/auditGenerator'),
    import('../../frontend/src/lib/pdf/ddsGenerator'),
    import('../../frontend/src/lib/pdf/trainingGenerator'),
    import('../../frontend/src/lib/pdf/rdoGenerator'),
    import('../../frontend/src/lib/pdf/arrGenerator'),
    import('../../frontend/src/lib/pdf/catGenerator'),
    import('../../frontend/src/lib/pdf/didGenerator'),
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
          'Linha de vida, isolamento da area e conferencia de ancoragem',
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
        atividade: 'Intervencao em painel',
        agente_ambiental: 'Choque eletrico',
        condicao_perigosa: 'Circuito energizado',
        fonte_circunstancia: 'Painel de comando',
        lesao: 'Queimaduras e parada cardiorrespiratória',
        probabilidade: 2,
        severidade: 5,
        score_risco: 10,
        categoria_risco: 'Alto',
        prioridade: 'Alta',
        medidas_prevencao: 'Bloqueio, etiquetagem e ausencia de tensao',
        responsavel: 'Técnico eletricista',
        prazo: isoOffset(2 * 86400000),
        status_acao: 'Pendente validação',
        ordem: 2,
        created_at: FROZEN_CLOCK_ISO,
        updated_at: FROZEN_CLOCK_ISO,
      },
    ],
  };

  const pt = {
    id: 'pt-homolog-001',
    numero: 'PT-2026-014',
    titulo: 'Liberacao de trabalho em altura',
    descricao:
      'Permissao para troca de luminarias em area industrial com necessidade de acesso em altura e desligamento local.',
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
    responsavel_id: 'USR-002',
    responsavel: { nome: 'Responsável Sintético 01' },
    executantes: [
      { nome: 'Pessoa Fictícia 03' },
      { nome: 'Pessoa Fictícia 04' },
    ],
    trabalho_altura: true,
    espaco_confinado: true,
    trabalho_quente: false,
    eletricidade: true,
    escavacao: false,
    contato_emergencia: 'Brigada interna — ramal sintético 000',
    ponto_encontro: 'Portaria principal — area de concentracao',
    plano_resgate:
      'Equipe de resgate propria treinada em NR-33, com tripé, guincho e conjunto autonomo de ar posicionados na entrada. Tempo de resposta estimado: 3 minutos.',
    vigia_nome: 'Pessoa Fictícia 05',
    epis_obrigatorios: [
      'Cinto paraquedista',
      'Capacete com jugular',
      'Detector multigas portatil',
      'Luva isolante classe 0',
    ],
    medicoes_atmosfericas: [
      {
        id: 'm1',
        hora: '07:45',
        oxigenio: 20.9,
        inflamaveis_lel: 0,
        co: 2,
        h2s: 0,
        instrumento: 'Detector sintético 01',
        responsavel: 'Pessoa Fictícia 02',
      },
      {
        id: 'm2',
        hora: '09:30',
        oxigenio: 20.8,
        inflamaveis_lel: 0,
        co: 1,
        h2s: 0,
        instrumento: 'Detector sintético 01',
        responsavel: 'Pessoa Fictícia 02',
      },
      {
        id: 'm3',
        hora: '11:15',
        oxigenio: 20.9,
        inflamaveis_lel: 1,
        co: 2,
        h2s: 0,
        instrumento: 'Detector sintético 01',
        responsavel: 'Pessoa Fictícia 05',
      },
    ],
    fotos_evidencia: [
      {
        ref: 'gst:pt-photo:homolog-antes',
        legenda: 'Area isolada e sinalizada antes do inicio',
        fase: 'antes',
        uploaded_at: isoOffset(-5 * 3600000),
      },
      {
        ref: 'gst:pt-photo:homolog-depois',
        legenda: 'Area limpa e desmobilizada apos a atividade',
        fase: 'depois',
        uploaded_at: FROZEN_CLOCK_ISO,
      },
    ],
    encerrado_por: { nome: 'Responsável Sintético 01' },
    data_hora_real_fim: isoOffset(5 * 3600000),
    condicao_area_encerramento: 'Limpa e liberada',
    observacoes_encerramento:
      'Bloqueios removidos, sistema reenergizado e area devolvida a operacao sem pendencias.',
    trabalho_espaco_confinado_checklist: [
      {
        id: 'entrada',
        section: 'Entrada',
        pergunta: 'A entrada e permitida?',
        resposta: 'Sim',
      },
      {
        id: 'entrada_sinalizada_controlada',
        section: 'Entrada',
        pergunta:
          'A entrada do espaco confinado esta identificada, isolada e com sinalizacao visivel sobre a condicao de acesso?',
        resposta: 'Sim',
      },
      {
        id: 'meios_acesso',
        section: 'Entrada',
        pergunta: 'Foram fornecidos meios de acesso (por exemplo, escadas)?',
        resposta: 'Sim',
      },
      {
        id: 'pt_quente_emitida',
        section: 'Entrada',
        pergunta:
          'Se trabalhos a quente foram realizados no espaco confinado, foi emitida Permissao para Trabalhos a Quente?',
        resposta: 'Nao aplicavel',
      },
      {
        id: 'instrumentos_calibrados',
        section: 'Teste de atmosfera',
        pergunta:
          'Os instrumentos usados nos testes atmosfericos estao corretamente calibrados?',
        resposta: 'Sim',
      },
      {
        id: 'atmosfera_testada_antes',
        section: 'Teste de atmosfera',
        pergunta:
          'A atmosfera no espaco confinado foi testada antes da entrada?',
        resposta: 'Sim',
      },
      {
        id: 'testador_autorizado',
        section: 'Teste de atmosfera',
        pergunta:
          'Os testes de gas sao realizados por testador de gas autorizado?',
        resposta: 'Sim',
      },
      {
        id: 'oxigenio_faixa',
        section: 'Teste de atmosfera',
        pergunta:
          'O oxigenio estava pelo menos a 19,5% e nao ultrapassou 23,5%?',
        resposta: 'Sim',
        justificativa: 'Medido com detector calibrado',
      },
      {
        id: 'gases_limites',
        section: 'Teste de atmosfera',
        pergunta:
          'Os gases toxicos, inflamaveis ou asfixiantes estavam dentro dos limites exigidos?',
        resposta: 'Sim',
      },
      {
        id: 'monitoramento_durante',
        section: 'Monitoramento',
        pergunta:
          'A atmosfera no espaco sera monitorada enquanto o trabalho estiver em andamento?',
        resposta: 'Sim',
      },
      {
        id: 'monitoramento_continuo',
        section: 'Monitoramento',
        pergunta: 'Monitoramento continuo?',
        resposta: 'Sim',
      },
      {
        id: 'monitoramento_periodico',
        section: 'Monitoramento',
        pergunta: 'Monitoramento periodico?',
        resposta: 'Nao aplicavel',
      },
      {
        id: 'espaco_limpo',
        section: 'Limpeza / Ventilacao',
        pergunta: 'O espaco foi limpo antes da entrada?',
        resposta: 'Sim',
      },
      {
        id: 'espaco_vaporizado',
        section: 'Limpeza / Ventilacao',
        pergunta: 'O espaco foi vaporizado? Se sim, foi permitido esfriar?',
        resposta: 'Nao aplicavel',
      },
      {
        id: 'espaco_ventilado',
        section: 'Limpeza / Ventilacao',
        pergunta: 'O espaco foi ventilado antes da entrada?',
        resposta: 'Sim',
      },
      {
        id: 'ventilacao_continua',
        section: 'Limpeza / Ventilacao',
        pergunta:
          'A ventilacao sera continua durante a ocupacao do espaco confinado?',
        resposta: 'Sim',
      },
      {
        id: 'entrada_ar_segura',
        section: 'Limpeza / Ventilacao',
        pergunta:
          'A entrada de ar para ventilacao esta em area livre de substancias perigosas?',
        resposta: 'Sim',
      },
      {
        id: 'reteste_antes_entrada',
        section: 'Limpeza / Ventilacao',
        pergunta:
          'Se a atmosfera era inaceitavel e ventilada, foi feito RETESTE antes da entrada?',
        resposta: 'Nao aplicavel',
      },
      {
        id: 'isolamento_sistemas',
        section: 'Isolamento',
        pergunta:
          'O espaco esta isolado de outros sistemas e/ou fontes de energia?',
        resposta: 'Sim',
      },
      {
        id: 'bloqueio_eletrico',
        section: 'Isolamento',
        pergunta: 'Os equipamentos eletricos estao bloqueados?',
        resposta: 'Sim',
      },
      {
        id: 'desconexoes_quando_possivel',
        section: 'Isolamento',
        pergunta: 'Sao usadas desconexoes quando possivel?',
        resposta: 'Sim',
      },
      {
        id: 'bloqueio_mecanico',
        section: 'Isolamento',
        pergunta:
          'Equipamentos mecanicos estao bloqueados/obstruidos/desconectados quando necessario?',
        resposta: 'Sim',
      },
      {
        id: 'linhas_tampadas_drenadas',
        section: 'Isolamento',
        pergunta: 'As linhas sob pressao sao tampadas e drenadas?',
        resposta: 'Sim',
      },
      {
        id: 'epi_especial',
        section: 'Equipamento / Protecao respiratoria',
        pergunta:
          'Sao permitidas roupas/EPIs especiais (botas, uniformes quimicos, oculos etc.)?',
        resposta: 'Sim',
      },
      {
        id: 'ferramentas_especiais',
        section: 'Equipamento / Protecao respiratoria',
        pergunta:
          'Sao necessarias ferramentas especiais (a prova de faisca, baixa tensao)?',
        resposta: 'Nao',
      },
      {
        id: 'protecao_respiratoria_disponivel',
        section: 'Equipamento / Protecao respiratoria',
        pergunta:
          'A protecao respiratoria necessaria esta disponivel conforme avaliacao de riscos?',
        resposta: 'Nao aplicavel',
      },
      {
        id: 'protecao_respiratoria_adequada',
        section: 'Equipamento / Protecao respiratoria',
        pergunta: 'A protecao respiratoria disponivel e adequada?',
        resposta: 'Sim',
      },
      {
        id: 'treinamento_entrada',
        section: 'Capacitacao',
        pergunta:
          'Colaboradores designados para entrar no espaco confinado foram treinados adequadamente?',
        resposta: 'Sim',
      },
      {
        id: 'treinamento_respiratoria',
        section: 'Capacitacao',
        pergunta:
          'Colaboradores foram treinados no uso da protecao respiratoria necessaria?',
        resposta: 'Sim',
      },
      {
        id: 'primeiros_socorros_rcp',
        section: 'Capacitacao',
        pergunta:
          'A quantidade de pessoas treinadas em primeiros socorros/RCP e adequada?',
        resposta: 'Sim',
      },
      {
        id: 'pessoal_reserva_suficiente',
        section: 'Stand-by / Resgate',
        pergunta:
          'Ha vigia/stand-by designado em numero suficiente e sem atividade concorrente durante a entrada?',
        resposta: 'Sim',
      },
      {
        id: 'reserva_treinada',
        section: 'Stand-by / Resgate',
        pergunta: 'Os colaboradores de reserva foram treinados adequadamente?',
        resposta: 'Sim',
      },
      {
        id: 'registro_entrada_saida',
        section: 'Stand-by / Resgate',
        pergunta:
          'A folha de registro de entrada/saida esta disponivel e atualizada?',
        resposta: 'Sim',
      },
      {
        id: 'comunicacao_constante',
        section: 'Stand-by / Resgate',
        pergunta:
          'Colaboradores de reserva manterao comunicacao visual/auditiva constante com quem esta dentro?',
        resposta: 'Sim',
      },
      {
        id: 'procedimentos_resgate_disponiveis',
        section: 'Stand-by / Resgate',
        pergunta:
          'Procedimentos de resgate estao disponiveis e podem ser seguidos em emergencia?',
        resposta: 'Sim',
      },
      {
        id: 'equipamento_resgate_proximo',
        section: 'Stand-by / Resgate',
        pergunta:
          'Equipamento/veiculo de resgate esta disponivel nas proximidades e acessivel?',
        resposta: 'Sim',
      },
      {
        id: 'responsaveis_resgate_treinados',
        section: 'Stand-by / Resgate',
        pergunta: 'Responsaveis pelo resgate sao treinados adequadamente?',
        resposta: 'Sim',
      },
      {
        id: 'resgate_informado',
        section: 'Stand-by / Resgate',
        pergunta:
          'Responsaveis pelo resgate foram informados sobre a atividade antes do inicio?',
        resposta: 'Sim',
      },
      {
        id: 'meios_comunicacao_apoio_externo',
        section: 'Stand-by / Resgate',
        pergunta:
          'Estao disponiveis meios de comunicacao e numeros de apoio externo para emergencia?',
        resposta: 'Sim',
      },
    ],
    trabalho_altura_checklist: [
      {
        id: 'parte_solo',
        pergunta: 'Parte do trabalho pode ser realizada ao nivel do solo?',
        resposta: 'Nao',
      },
      {
        id: 'colaboradores_aptos',
        pergunta:
          'Todos os envolvidos sao aptos, autorizados e treinados para trabalho em altura?',
        resposta: 'Sim',
      },
      {
        id: 'checklist_telhado',
        pergunta:
          'Para atividade em telhados e coberturas, foi executado o CHECKLIST (HSE-FORM-006)?',
        resposta: 'Nao aplicavel',
      },
      {
        id: 'checklist_escadas',
        pergunta:
          'Foi preenchido checklist de seguranca para uso de escadas fixas/portateis ou plataforma elevatoria conforme HSE-PRO-007?',
        resposta: 'Sim',
      },
      {
        id: 'protecao_area',
        pergunta:
          'As protecoes coletivas da area (guarda-corpo, rodape e protecao inferior, quando aplicavel) estao instaladas, integras e eficazes?',
        resposta: 'Sim',
      },
      {
        id: 'distancia_borda',
        pergunta:
          'As pessoas na atividade serao mantidas a mais de 2m de borda nao protegida?',
        resposta: 'Sim',
      },
      {
        id: 'linha_vida',
        pergunta:
          'A linha de vida ou sistema equivalente esta instalado, identificado e com laudo/inspecao vigente disponivel?',
        resposta: 'Sim',
        justificativa: 'Conferida antes da tarefa',
      },
      {
        id: 'rotas_sinalizadas',
        pergunta:
          'As passarelas e rotas de saida/emergencia estao devidamente sinalizadas?',
        resposta: 'Sim',
      },
      {
        id: 'retirada_risco',
        pergunta: 'As pessoas podem ser retiradas da area de risco de queda?',
        resposta: 'Sim',
      },
      {
        id: 'isolamento_sinalizacao',
        pergunta:
          'E obrigatorio o uso de area de isolamento/barreiras e sinalizacao?',
        resposta: 'Sim',
      },
      {
        id: 'controle_acesso',
        pergunta:
          'Todos os riscos de queda e areas restritas foram identificados e controlados para evitar circulacao nao autorizada?',
        resposta: 'Sim',
      },
      {
        id: 'equipamentos_secundarios',
        pergunta:
          'Os elementos do sistema de protecao contra quedas (cinto, talabarte, trava-quedas, mosquetoes etc.) sao adequados a tarefa?',
        resposta: 'Sim',
        justificativa: 'Sem avarias visiveis',
      },
      {
        id: 'risco_queda_objetos',
        pergunta: 'Existe risco de queda de materiais/objetos de altura?',
        resposta: 'Sim',
      },
      {
        id: 'proximidade_energia',
        pergunta:
          'Atividade em altura esta proxima a linhas/equipamentos energizados e foi realizado desligamento conforme NR-10 por profissionais autorizados?',
        resposta: 'Sim',
      },
      {
        id: 'ferramentas_presilhas',
        pergunta:
          'As ferramentas estao presas com cordas/bolsa de seguranca para evitar queda?',
        resposta: 'Sim',
      },
      {
        id: 'restricao_prevencao_parada',
        pergunta:
          'As diferencas entre restricao/prevencao de queda e parada de queda foram identificadas e os equipamentos adequados selecionados?',
        resposta: 'Sim',
      },
      {
        id: 'requisitos_equipamentos',
        pergunta:
          'Os equipamentos para trabalho em altura foram inspecionados antes do uso, estao sem avarias e com certificacao aplicavel?',
        resposta: 'Sim',
      },
      {
        id: 'cabos_retrateis',
        pergunta:
          'Se necessarios cabos retrateis, os pontos de fixacao estao corretamente localizados e seguros?',
        resposta: 'Nao aplicavel',
      },
      {
        id: 'ancoragem',
        pergunta:
          'Os pontos de ancoragem sao adequados, funcionais, em bom estado e com laudos vigentes?',
        resposta: 'Sim',
      },
      {
        id: 'plano_resgate',
        pergunta:
          'Existe plano de resgate compativel com a atividade, equipe e tempo de resposta?',
        resposta: 'Sim',
      },
      {
        id: 'condicoes_climaticas',
        pergunta:
          'Nao ha condicoes impeditivas para a atividade em altura (chuva, ventos fortes, baixa visibilidade, superficies escorregadias, descargas atmosfericas etc.)?',
        resposta: 'Sim',
      },
    ],
    trabalho_eletrico_checklist: [
      {
        id: '1',
        pergunta: 'Ausencia de tensao confirmada',
        resposta: 'Sim',
        justificativa: 'Instrumento aferido',
      },
    ],
    recomendacoes_gerais_checklist: [
      {
        id: '1',
        pergunta:
          'Estou ciente de que devo interromper a atividade diante de risco grave e iminente.',
        resposta: 'Ciente',
      },
      {
        id: '2',
        pergunta:
          'Mudanca de escopo exige reavaliacao e nova PT antes do reinicio.',
        resposta: 'Ciente',
      },
    ],
    analise_risco_rapida_checklist: [
      {
        id: '1',
        pergunta: 'Estou ciente dos perigos e riscos desta tarefa?',
        secao: 'basica',
        resposta: 'Sim',
      },
      {
        id: '2',
        pergunta: 'Tenho as competencias e treinamento necessarios?',
        secao: 'basica',
        resposta: 'Sim',
      },
      {
        id: '3',
        pergunta: 'Este trabalho requer permissao especifica adicional?',
        secao: 'adicional',
        resposta: 'Nao',
      },
    ],
    analise_risco_rapida_observacoes:
      'Nenhuma condicao incomum identificada no momento da liberacao.',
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
  } satisfies Rdo;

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

  // --- PT (gerador real: 4 variantes) ---
  currentDocument = 'pt-template-final.pdf';
  await emitFromGenerator('pt-template-final.pdf', () =>
    generatePtPdf(pt as any, ptSignatures as any, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    }),
  );

  // --- Checklist (gerador real) ---
  currentDocument = 'checklist-template-final-assinado.pdf';
  await emitFromGenerator('checklist-template-final-assinado.pdf', () =>
    generateChecklistPdf(checklist as any, signatures as any, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    }),
  );

  // --- Auditoria (gerador real) ---
  currentDocument = 'auditoria-template-final.pdf';
  await emitFromGenerator('auditoria-template-final.pdf', () =>
    generateAuditPdf(audit as any, {
      save: false,
      output: 'base64',
      draftWatermark: false,
    }),
  );

  // --- DDS (gerador real com validation-context como na tela) ---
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
        save: false,
        output: 'base64',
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
        save: false,
        output: 'base64',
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

  // --- RDO (gerador real) ---
  currentDocument = 'rdo-template-final-assinado.pdf';
  await emitFromGenerator('rdo-template-final-assinado.pdf', () =>
    generateRdoPdf(rdo, {
      save: false,
      output: 'base64',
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

  // --- DID (gerador real) ---
  currentDocument = 'did-template-executado.pdf';
  await emitFromGenerator('did-template-executado.pdf', () =>
    generateDidPdf(didTemplate as any, {
      save: false,
      output: 'base64',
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
  const ptDraft = { ...pt, status: 'Pendente' };
  await emitFromGenerator('pt-template-rascunho.pdf', () =>
    generatePtPdf(ptDraft as any, [], {
      save: false,
      output: 'base64',
      draftWatermark: true,
    }),
  );

  currentDocument = 'pt-template-sem-logo.pdf';
  await withoutCompanyLogo(() =>
    emitFromGenerator('pt-template-sem-logo.pdf', () =>
      generatePtPdf(pt as any, ptSignatures as any, {
        save: false,
        output: 'base64',
        draftWatermark: false,
      }),
    ),
  );

  currentDocument = 'checklist-template-rascunho.pdf';
  const checklistDraft = { ...checklist, status: 'Pendente' };
  await emitFromGenerator('checklist-template-rascunho.pdf', () =>
    generateChecklistPdf(checklistDraft as any, [], {
      save: false,
      output: 'base64',
      draftWatermark: true,
    }),
  );

  currentDocument = 'dds-template-rascunho.pdf';
  const ddsDraft = { ...dds, status: 'rascunho' };
  await emitFromGenerator('dds-template-rascunho.pdf', () =>
    generateDdsPdf(ddsDraft as any, [], [], {
      save: false,
      output: 'base64',
      draftWatermark: true,
    }),
  );

  currentDocument = 'rdo-template-rascunho.pdf';
  const rdoDraft: Rdo = {
    ...rdo,
    status: 'rascunho',
    assinatura_responsavel: undefined,
    assinatura_engenheiro: undefined,
  };
  await emitFromGenerator('rdo-template-rascunho.pdf', () =>
    generateRdoPdf(rdoDraft, {
      save: false,
      output: 'base64',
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
      save: false,
      output: 'base64',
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
    generateDidPdf(didDraft as any, {
      save: false,
      output: 'base64',
      draftWatermark: true,
    }),
  );

  currentDocument = 'rdo-template-sem-logo.pdf';
  await withoutCompanyLogo(() =>
    emitFromGenerator('rdo-template-sem-logo.pdf', () =>
      generateRdoPdf(rdo, {
        save: false,
        output: 'base64',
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
      save: false,
      output: 'base64',
      draftWatermark: false,
    }),
  );
  await assertAllWordsPresentInPdf(
    ptLongPdf,
    'pt-template-texto-longo.pdf',
    ptLongDesc,
  );

  // Variante de texto longo: RDO (gerador real)
  const rdoLongObs = buildLongNarrative('RDOLONGO', 3_500);
  const rdoLong: Rdo = {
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
        save: false,
        output: 'base64',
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
        save: false,
        output: 'base64',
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
