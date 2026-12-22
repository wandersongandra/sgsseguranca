import * as fs from 'fs';
import * as path from 'path';
import { PDFParse } from 'pdf-parse';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  applyFooterGovernance,
  applyInstitutionalDocumentHeader,
  applyWinAnsiFallbackToDoc,
  buildDocumentCode,
  buildValidationUrl,
  createPdfContext,
  drawArrBlueprint,
  drawAuditBlueprint,
  drawCatBlueprint,
  drawChecklistBlueprint,
  drawDdsBlueprint,
  drawDidBlueprint,
  drawDossierBlueprint,
  drawNcBlueprint,
  drawPageBackground,
  drawPhotographicReportBlueprint,
  drawPtBlueprint,
  drawRdoBlueprint,
  drawTrainingBlueprint,
  formatChecklistDocumentStatus,
  formatDate,
  formatDateTime,
  RDO_STATUS_LABEL,
  resolveCompanyNameWithoutCnpj,
} from '../../frontend/src/lib/pdf-system';
import { generateAprPdf } from '../../frontend/src/lib/pdf/aprGenerator';
import { generateDailyReportPdf } from '../../frontend/src/lib/pdf/dailyReportGenerator';
import { generateMonthlyReportPdf } from '../../frontend/src/lib/pdf/monthlyReportGenerator';
import { maskCpfForPdf } from '../../frontend/src/lib/pdf/rdoGenerator';
import {
  syntheticCnpj,
  syntheticCpf,
} from '../test/flows/synthetic-identifiers';
import { SYNTHETIC_SIGNATURE_DATA_URL } from '../test/flows/synthetic-signature';
import type { Rdo } from '../../frontend/src/services/rdosService';

// Homologation is a standalone Node process, so it has no browser origin.
process.env.NEXT_PUBLIC_APP_URL ??= 'https://sgs.test.invalid';

const tinyImage =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9sotXnQAAAAASUVORK5CYII=';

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
      new Date().toISOString().replace(/[:.]/g, '-'),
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
  'relatorio-fotografico-template-com-fotos.pdf': {
    document: 'Relatório fotográfico · modelo com fotos',
    endpoint:
      'frontend/src/lib/pdf-system/blueprints/photographicReportBlueprint.ts (modelo)',
  },
  'nc-template-final.pdf': {
    document: 'NC · final',
    endpoint:
      'frontend/src/lib/pdf/nonConformityGenerator.ts (gerador de modelo; sem HTTP)',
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
  'certificado-treinamento-template.pdf': {
    document: 'Certificado de treinamento',
    endpoint:
      'frontend/src/lib/pdf/trainingGenerator.ts (gerador de modelo; sem HTTP)',
  },
  'relatorio-mensal-template.pdf': {
    document: 'Relatório mensal',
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
  'nc-template-rascunho.pdf': {
    document: 'NC · rascunho',
    endpoint:
      'frontend/src/lib/pdf/nonConformityGenerator.ts (gerador de modelo; rascunho sem HTTP)',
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
  'nc-template-texto-longo.pdf': {
    document: 'NC · final (texto longo 10.000 chars)',
    endpoint:
      'frontend/src/lib/pdf/nonConformityGenerator.ts (gerador de modelo; texto longo sem truncamento)',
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

const autoTableWarnings: Array<{ document: string; message: string }> = [];

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

function writePdf(doc: jsPDF, filename: string) {
  const safeFilename = path.basename(filename);
  if (safeFilename !== filename || !safeFilename.endsWith('.pdf')) {
    throw new Error(`Nome de PDF inválido: ${filename}`);
  }
  const buffer = Buffer.from(doc.output('arraybuffer'));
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
      elapsedMs,
      status: 'OK',
    })}\n`,
    'utf-8',
  );
}

async function renderDocument(
  filename: string,
  variant:
    'critical' | 'operational' | 'photographic' | 'compliance' | 'training',
  prefix: string,
  reference: string,
  orientation: 'portrait' | 'landscape',
  draw: (
    ctx: ReturnType<typeof createPdfContext>,
    code: string,
  ) => Promise<void>,
  draft = false,
) {
  const startedAt = Date.now();
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const ctx = createPdfContext(doc, variant);
  ctx.isDraft = draft;
  const code = buildDocumentCode(prefix, reference);
  drawPageBackground(ctx);
  await draw(ctx, code);
  applyFooterGovernance(ctx, {
    code,
    generatedAt: formatDateTime(new Date().toISOString()),
    draft,
  });
  writePdf(doc, filename);
  recordTemplatePdf(filename, Date.now() - startedAt);
  return Buffer.from(doc.output('arraybuffer'));
}

async function main() {
  ensureDir(outputDir);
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

  const signatures = [
    {
      type: 'Responsavel tecnico',
      user: { nome: 'Pessoa Fictícia 01' },
      created_at: new Date().toISOString(),
      signed_at: new Date().toISOString(),
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
  ];

  const apr = {
    id: 'apr-homolog-001',
    numero: 'APR-2026-001',
    titulo: 'Manutencao em plataforma elevatoria',
    descricao:
      'Analise preliminar de risco para manutencao corretiva em altura, com apoio de eletricidade e isolamento de area.',
    data_inicio: new Date().toISOString(),
    data_fim: new Date(Date.now() + 86400000).toISOString(),
    status: 'Aprovada',
    versao: 3,
    company_id: 'EMP-001',
    company: {
      razao_social: syntheticCompanyName,
      logo_url: syntheticLogoDataUrl,
    },
    site_id: 'SITE-001',
    site: { nome: 'Unidade Sintética Norte' },
    elaborador_id: 'USR-001',
    elaborador: { nome: 'Pessoa Fictícia 02' },
    participants: [
      { nome: 'Pessoa Fictícia 03' },
      { nome: 'Pessoa Fictícia 04' },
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
        validade_ca: new Date(Date.now() + 120 * 86400000).toISOString(),
        descricao: 'Uso obrigatório em altura',
      },
      {
        nome: 'Luva isolante',
        ca: '67890',
        validade_ca: new Date(Date.now() + 180 * 86400000).toISOString(),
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
        prazo: new Date(Date.now() + 86400000).toISOString(),
        status_acao: 'Em andamento',
        ordem: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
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
        prazo: new Date(Date.now() + 2 * 86400000).toISOString(),
        status_acao: 'Pendente validação',
        ordem: 2,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
  };

  const pt = {
    id: 'pt-homolog-001',
    numero: 'PT-2026-014',
    titulo: 'Liberacao de trabalho em altura',
    descricao:
      'Permissao para troca de luminarias em area industrial com necessidade de acesso em altura e desligamento local.',
    data_hora_inicio: new Date().toISOString(),
    data_hora_fim: new Date(Date.now() + 6 * 3600000).toISOString(),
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
        uploaded_at: new Date(Date.now() - 5 * 3600000).toISOString(),
      },
      {
        ref: 'gst:pt-photo:homolog-depois',
        legenda: 'Area limpa e desmobilizada apos a atividade',
        fase: 'depois',
        uploaded_at: new Date().toISOString(),
      },
    ],
    encerrado_por: { nome: 'Responsável Sintético 01' },
    data_hora_real_fim: new Date(Date.now() + 5 * 3600000).toISOString(),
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
      type: 'Responsavel tecnico',
      user_id: pt.responsavel_id,
      user: { nome: pt.responsavel.nome },
      created_at: new Date().toISOString(),
      signed_at: new Date().toISOString(),
      signature_data: SYNTHETIC_SIGNATURE_DATA_URL,
    },
  ];

  const checklist = {
    id: 'chk-homolog-001',
    titulo: 'Checklist de trabalho em altura',
    descricao: 'Verificacao pre-operacional para tarefa critica.',
    equipamento: 'Plataforma articulada',
    foto_equipamento: syntheticPhotoDataUrl,
    data: new Date().toISOString(),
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

  const inspection = {
    id: 'ins-homolog-001',
    company_id: 'EMP-001',
    client_id: 'CLIENT-001',
    project_id: 'SITE-001',
    client_name: syntheticCompanyName,
    project_name: 'Unidade Sintética Norte',
    unit_name: 'Galpao de manutencao',
    location: 'Frente de troca de luminarias',
    activity_type: 'Manutencao de infraestrutura industrial',
    report_tone: 'Preventivo',
    area_status: 'Area controlada',
    shift: 'Diurno',
    start_date: new Date().toISOString(),
    end_date: null,
    start_time: '08:30',
    end_time: '11:30',
    responsible_name: 'Pessoa Fictícia 02',
    contractor_company: syntheticCompanyName,
    general_observations:
      'Registrar condicoes de trabalho em altura e adequacao de protecoes coletivas.',
    ai_summary:
      'A frente apresenta condicoes de execucao com necessidade de ajuste imediato no isolamento.',
    final_conclusion:
      'Completar o isolamento e validar a ancoragem antes da continuidade do servico.',
    status: 'Analisado',
    created_by: 'USR-004',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    day_count: 1,
    image_count: 2,
    export_count: 0,
    last_exported_at: null,
    days: [
      {
        id: 'ins-day-001',
        report_id: 'ins-homolog-001',
        activity_date: new Date().toISOString(),
        day_summary:
          'Registro da frente de trabalho antes da liberacao operacional.',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        image_count: 2,
      },
    ],
    images: [
      {
        id: 'ins-image-001',
        report_id: 'ins-homolog-001',
        report_day_id: 'ins-day-001',
        image_url: syntheticPhotoDataUrl,
        download_url: syntheticPhotoDataUrl,
        image_order: 1,
        manual_caption: 'Plataforma posicionada para manutencao.',
        ai_title: 'Frente de trabalho preparada',
        ai_description: 'Plataforma posicionada para manutencao.',
        ai_positive_points: ['Equipamento posicionado na area prevista.'],
        ai_technical_assessment:
          'Validar isolamento antes do inicio da atividade.',
        ai_condition_classification: 'Atencao',
        ai_recommendations: ['Completar o isolamento lateral.'],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      {
        id: 'ins-image-002',
        report_id: 'ins-homolog-001',
        report_day_id: 'ins-day-001',
        image_url: syntheticPhotoDataUrl,
        download_url: syntheticPhotoDataUrl,
        image_order: 2,
        manual_caption: 'Barreira lateral incompleta junto ao corredor.',
        ai_title: 'Isolamento lateral pendente',
        ai_description: 'Barreira lateral incompleta junto ao corredor.',
        ai_positive_points: null,
        ai_technical_assessment:
          'A segregacao deve ser concluida antes da liberacao.',
        ai_condition_classification: 'Nao conforme',
        ai_recommendations: ['Instalar barreira continua no corredor.'],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
    exports: [],
  };

  const nc = {
    id: 'nc-homolog-001',
    codigo_nc: 'NC-2026-009',
    tipo: 'Seguranca operacional',
    data_identificacao: new Date().toISOString(),
    local_setor_area: 'Galpao de manutencao',
    atividade_envolvida: 'Troca de luminarias',
    responsavel_area: 'Responsável Sintético 01',
    auditor_responsavel: 'Pessoa Fictícia 02',
    classificacao: ['Critica'],
    descricao:
      'Isolamento lateral insuficiente em frente de trabalho em altura.',
    evidencia_observada:
      'Fluxo de pessoas ao lado da plataforma sem segregacao completa.',
    condicao_insegura: 'Barreira incompleta',
    requisito_nr: 'NR-35',
    requisito_item: 'Analise preliminar e protecao coletiva',
    risco_perigo: 'Queda de materiais',
    risco_associado: 'Atingimento de terceiros',
    risco_nivel: 'Critico',
    acao_imediata_descricao: 'Interditar frente ate completar isolamento',
    acao_imediata_data: new Date().toISOString(),
    acao_imediata_responsavel: 'Lider de manutencao',
    acao_imediata_status: 'Pendente',
    acao_definitiva_descricao:
      'Padronizar kit de isolamento para trabalhos em altura',
    acao_definitiva_prazo: new Date(Date.now() + 7 * 86400000).toISOString(),
    acao_definitiva_responsavel: 'Responsável Sintético 01',
    verificacao_resultado: 'Aguardando tratativa e validacao de campo.',
    status: 'ABERTA',
    observacoes_gerais: 'Ocorrencia aberta a partir de inspecao de campo.',
    assinatura_responsavel_area: null,
    assinatura_tecnico_auditor: null,
    assinatura_gestao: null,
    company_id: 'EMP-001',
    company: {
      razao_social: syntheticCompanyName,
      cnpj: formatCnpj(syntheticCnpjValue),
    },
    site_id: 'SITE-001',
    site: { nome: 'Unidade Sintética Norte' },
  };

  const audit = {
    id: 'aud-homolog-001',
    titulo: 'Auditoria interna de SST',
    data_auditoria: new Date().toISOString(),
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
    data: new Date().toISOString(),
    status: 'publicado',
    company_id: 'EMP-001',
    site_id: 'SITE-001',
    facilitador_id: 'USR-006',
    facilitador: { nome: 'Pessoa Fictícia 02' },
    participants: [
      { nome: 'Pessoa Fictícia 03' },
      { nome: 'Pessoa Fictícia 04' },
      { nome: 'Pessoa Fictícia 05' },
    ],
    company: { razao_social: syntheticCompanyName },
    site: { nome: 'Unidade Sintética Norte' },
    is_modelo: false,
    notas_auditoria:
      'Conteudo aderente ao risco da frente e participantes corretamente registrados.',
  };

  const training = {
    id: 'trn-homolog-001',
    nome: 'NR-35 Trabalho em Altura',
    nr_codigo: 'NR-35',
    carga_horaria: 8,
    obrigatorio_para_funcao: true,
    bloqueia_operacao_quando_vencido: true,
    data_conclusao: new Date(Date.now() - 10 * 86400000).toISOString(),
    data_vencimento: new Date(Date.now() + 20 * 86400000).toISOString(),
    certificado_url: 'https://gst-sst.app/certificados/nr35-homologacao',
    user_id: 'USR-007',
    user: { nome: 'Pessoa Fictícia 03' },
    company_id: 'EMP-001',
    company: {
      razao_social: syntheticCompanyName,
      cnpj: formatCnpj(syntheticCnpjValue),
    },
    notas_auditoria:
      'Treinamento dentro da validade e aderente a funcao executada.',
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
    created_at: '2026-03-19T08:00:00.000Z',
    updated_at: '2026-03-19T18:00:00.000Z',
  } satisfies Rdo;

  const arrTemplate = {
    id: 'arr-template-sintetico-001',
    titulo: 'Análise sintética de risco da atividade',
    data: new Date().toISOString(),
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
    updated_at: new Date().toISOString(),
  };

  const catTemplate = {
    id: 'cat-template-sintetico-001',
    numero: 'CAT-TESTE-001',
    status: 'fechada',
    gravidade: 'moderada',
    tipo: 'Ocorrência sintética sem afastamento',
    data_ocorrencia: new Date().toISOString(),
    local_ocorrencia: 'Área de teste da unidade sintética',
    descricao: 'Exemplo fictício para revisão visual do documento.',
    pessoas_envolvidas: ['Pessoa Fictícia 03'],
    acao_imediata: 'Atividade suspensa para inspeção do equipamento.',
    investigacao_detalhes: 'Causa analisada com cenário sintético.',
    causa_raiz: 'Condição de teste controlada.',
    plano_acao_fechamento: 'Revisar a barreira antes da retomada.',
    licoes_aprendidas: 'Manter inspeção pré-operacional documentada.',
    opened_at: new Date().toISOString(),
    opened_by: { nome: 'Pessoa Fictícia 02' },
    investigated_at: new Date().toISOString(),
    investigated_by: { nome: 'Pessoa Fictícia 01' },
    closed_at: new Date().toISOString(),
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
    data: new Date().toISOString(),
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
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const dossierBase = {
    code: 'DOS-TESTE-001',
    companyId: 'EMP-001',
    companyName: syntheticCompanyName,
    companyLogoUrl: syntheticLogoDataUrl,
    generatedAt: new Date().toISOString(),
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
        emitido_em: new Date().toISOString(),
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
        dataConclusao: new Date().toISOString(),
        dataVencimento: new Date(Date.now() + 86_400_000).toISOString(),
        status: 'Válido',
      },
    ],
    assignments: [
      {
        id: 'EPI-001',
        epiNome: 'Capacete sintético',
        ca: 'CA-TESTE-001',
        validadeCa: new Date(Date.now() + 86_400_000).toISOString(),
        status: 'entregue',
        entregueEm: new Date().toISOString(),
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
        dataInicio: new Date().toISOString(),
        dataFim: new Date(Date.now() + 3_600_000).toISOString(),
      },
    ],
    cats: [
      {
        id: 'CAT-001',
        numero: 'CAT-TESTE-001',
        status: 'fechada',
        gravidade: 'moderada',
        dataOcorrencia: new Date().toISOString(),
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
      updatedAt: new Date().toISOString(),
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
      updatedAt: new Date().toISOString(),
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
    companyLogoUrl: syntheticLogoDataUrl,
    siteName: 'Unidade Sintética Norte',
    userName: 'Pessoa Fictícia 02',
    generatedAt: new Date().toISOString(),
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
        timestamp: new Date().toISOString(),
        user: 'Pessoa Fictícia 02',
      },
      {
        type: 'pt',
        title: 'PT sintética emitida',
        description: 'Emissão para teste',
        timestamp: new Date().toISOString(),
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
    created_at: new Date().toISOString(),
  };

  currentDocument = 'apr-template-final-assinada.pdf';
  const aprFinalStartedAt = Date.now();
  const aprFinalResult = (await generateAprPdf(apr as any, signatures as any, {
    save: false,
    output: 'base64',
    draftWatermark: false,
  })) as { filename: string; base64: string } | void;
  if (!aprFinalResult?.base64) {
    throw new Error('o gerador da APR final não retornou PDF');
  }
  fs.writeFileSync(
    path.join(outputDir, 'apr-template-final-assinada.pdf'),
    Buffer.from(aprFinalResult.base64, 'base64'),
  );
  recordTemplatePdf(
    'apr-template-final-assinada.pdf',
    Date.now() - aprFinalStartedAt,
  );

  currentDocument = 'apr-template-rascunho.pdf';
  const aprDraft = { ...apr, status: 'Pendente' };
  const aprDraftStartedAt = Date.now();
  const aprDraftResult = (await generateAprPdf(aprDraft as any, [], {
    save: false,
    output: 'base64',
    draftWatermark: true,
  })) as { filename: string; base64: string } | void;
  if (!aprDraftResult?.base64) {
    throw new Error('o gerador da APR em rascunho não retornou PDF');
  }
  fs.writeFileSync(
    path.join(outputDir, 'apr-template-rascunho.pdf'),
    Buffer.from(aprDraftResult.base64, 'base64'),
  );
  recordTemplatePdf(
    'apr-template-rascunho.pdf',
    Date.now() - aprDraftStartedAt,
  );

  currentDocument = 'pt-template-final.pdf';
  await renderDocument(
    'pt-template-final.pdf',
    'critical',
    'PT',
    pt.numero,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'PERMISSÃO DE TRABALHO',
        subtitle: '',
        // Número do documento igual ao bloco de identificação (pt.numero).
        code: pt.numero,
        codeLabel: 'Número da PT',
        date: formatDateTime(pt.data_hora_inicio),
        status: pt.status,
        version: '1',
        company: syntheticCompanyName,
        site: pt.site.nome,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawPtBlueprint(
        ctx,
        autoTable,
        pt as any,
        ptSignatures as any,
        code,
        buildValidationUrl(code),
        {
          resolveEvidencePhotoDataUrl: async () => syntheticPhotoDataUrl,
        },
      );
    },
  );

  currentDocument = 'checklist-template-final-assinado.pdf';
  await renderDocument(
    'checklist-template-final-assinado.pdf',
    'operational',
    'CHK',
    checklist.titulo,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'CHECKLIST DE INSPEÇÃO',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(checklist.data),
        dateLabel: 'Data',
        status: formatChecklistDocumentStatus(checklist.status),
        version: '1',
        company: syntheticCompanyName,
        site: checklist.site?.nome,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawChecklistBlueprint(
        ctx,
        autoTable,
        checklist as any,
        signatures as any,
        code,
        buildValidationUrl(code),
      );
    },
  );

  currentDocument = 'relatorio-fotografico-template-com-fotos.pdf';
  await renderDocument(
    'relatorio-fotografico-template-com-fotos.pdf',
    'photographic',
    'INS',
    inspection.id,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'RELATÓRIO FOTOGRÁFICO',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(inspection.start_date),
        dateLabel: 'Data',
        status: inspection.status,
        version: '1',
        company: resolveCompanyNameWithoutCnpj(syntheticCompanyName),
        site: inspection.project_name,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawPhotographicReportBlueprint(
        ctx,
        autoTable,
        inspection as any,
        code,
        buildValidationUrl(code),
        async (item) => item.source || null,
      );
    },
  );

  currentDocument = 'nc-template-final.pdf';
  await renderDocument(
    'nc-template-final.pdf',
    'compliance',
    'NC',
    nc.codigo_nc,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'RELATÓRIO DE NÃO CONFORMIDADE',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(nc.data_identificacao),
        dateLabel: 'Data',
        status: 'Aberta',
        version: '1',
        company: resolveCompanyNameWithoutCnpj(syntheticCompanyName),
        site: nc.site?.nome || nc.local_setor_area,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawNcBlueprint(
        ctx,
        autoTable,
        nc as any,
        code,
        buildValidationUrl(code),
      );
    },
  );

  currentDocument = 'auditoria-template-final.pdf';
  await renderDocument(
    'auditoria-template-final.pdf',
    'compliance',
    'AUD',
    audit.titulo,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'RELATÓRIO DE AUDITORIA',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(audit.data_auditoria),
        dateLabel: 'Data',
        status: 'Emitido',
        version: '1',
        company: resolveCompanyNameWithoutCnpj(syntheticCompanyName),
        site: audit.site?.nome,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawAuditBlueprint(
        ctx,
        autoTable,
        audit as any,
        code,
        buildValidationUrl(code),
        { statusLabel: 'Emitido' },
      );
    },
  );

  currentDocument = 'dds-template-final-assinado.pdf';
  await renderDocument(
    'dds-template-final-assinado.pdf',
    'operational',
    'DDS',
    dds.tema,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'DIÁLOGO DIÁRIO DE SEGURANÇA',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(dds.data),
        dateLabel: 'Data',
        status: dds.status === 'publicado' ? 'Publicado' : dds.status,
        version: '1',
        company: syntheticCompanyName,
        site: dds.site?.nome,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawDdsBlueprint(
        ctx,
        autoTable,
        dds as any,
        signatures as any,
        [],
        code,
        buildValidationUrl(code),
      );
    },
  );

  currentDocument = 'certificado-treinamento-template.pdf';
  await renderDocument(
    'certificado-treinamento-template.pdf',
    'training',
    'TRN',
    training.nome,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      const trainingRemainingDays = Math.ceil(
        (new Date(training.data_vencimento).getTime() - Date.now()) / 86400000,
      );
      const trainingStatusLabel =
        trainingRemainingDays < 0
          ? 'Vencido'
          : trainingRemainingDays <= 30
            ? `Vence em ${trainingRemainingDays} dias`
            : 'Válido';
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'COMPROVANTE DE TREINAMENTO',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(training.data_conclusao),
        dateLabel: 'Data',
        status: trainingStatusLabel,
        version: '1',
        company: resolveCompanyNameWithoutCnpj(syntheticCompanyName),
        site: '-',
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawTrainingBlueprint(
        ctx,
        autoTable,
        training as any,
        signatures as any,
        code,
        buildValidationUrl(code),
      );
    },
  );

  currentDocument = 'relatorio-mensal-template.pdf';
  const monthlyStartedAt = Date.now();
  const monthlyResult = generateMonthlyReportPdf(report, {
    save: false,
    output: 'base64',
    draftWatermark: false,
  }) as {
    filename: string;
    base64: string;
  };
  fs.writeFileSync(
    path.join(outputDir, 'relatorio-mensal-template.pdf'),
    Buffer.from(monthlyResult.base64, 'base64'),
  );
  recordTemplatePdf(
    'relatorio-mensal-template.pdf',
    Date.now() - monthlyStartedAt,
  );

  currentDocument = 'rdo-template-final-assinado.pdf';
  await renderDocument(
    'rdo-template-final-assinado.pdf',
    'operational',
    'RDO',
    rdo.numero,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'RELATÓRIO DIÁRIO DE OBRA',
        subtitle: '',
        code: rdo.numero,
        codeLabel: 'Número do RDO',
        date: formatDate(rdo.data),
        dateLabel: 'Data',
        status: RDO_STATUS_LABEL[rdo.status] ?? rdo.status,
        version: String(rdo.version),
        company: resolveCompanyNameWithoutCnpj(rdo.company.razao_social),
        site: `${rdo.site.nome} - ${rdo.site.cidade}/${rdo.site.estado}`,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });

      await drawRdoBlueprint(
        ctx,
        autoTable,
        rdo,
        [
          {
            label: 'Responsavel pela obra',
            name: 'Responsável Sintético 02',
            role: `Responsável sintético — CPF ${maskCpfForPdf(syntheticCpfValue)}`,
            date: new Date().toISOString(),
            image: SYNTHETIC_SIGNATURE_DATA_URL,
          },
          {
            label: 'Engenheiro responsavel',
            name: 'Responsável Sintético 03',
            role: `Responsável sintético — CPF ${maskCpfForPdf(syntheticCpfValue)}`,
            date: new Date().toISOString(),
            image: SYNTHETIC_SIGNATURE_DATA_URL,
          },
        ],
        code,
        buildValidationUrl(code),
        undefined,
        false,
      );
    },
  );

  currentDocument = 'arr-template-final.pdf';
  await renderDocument(
    'arr-template-final.pdf',
    'operational',
    'ARR',
    'ARR-TESTE-001',
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'ANÁLISE DE RISCO RÁPIDA',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(arrTemplate.data),
        dateLabel: 'Data',
        status: 'Tratada',
        version: '1',
        company: syntheticCompanyName,
        site: 'Unidade Sintética Norte',
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawArrBlueprint(
        ctx,
        autoTable,
        arrTemplate as any,
        code,
        buildValidationUrl(code),
      );
    },
  );

  currentDocument = 'cat-template-fechada-assinada.pdf';
  await renderDocument(
    'cat-template-fechada-assinada.pdf',
    'compliance',
    'CAT',
    'CAT-TESTE-001',
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'COMUNICAÇÃO DE ACIDENTE DE TRABALHO',
        subtitle: '',
        code: catTemplate.numero,
        codeLabel: 'Nº',
        date: formatDate(catTemplate.data_ocorrencia),
        dateLabel: 'Data',
        status: 'Fechada',
        version: '1',
        company: resolveCompanyNameWithoutCnpj(syntheticCompanyName),
        site: 'Unidade Sintética Norte',
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawCatBlueprint(
        ctx,
        autoTable,
        catTemplate as any,
        code,
        buildValidationUrl(code),
      );
    },
  );

  currentDocument = 'did-template-executado.pdf';
  await renderDocument(
    'did-template-executado.pdf',
    'operational',
    'DID',
    'DID-TESTE-001',
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'DIÁLOGO DO INÍCIO DO DIA',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(didTemplate.data),
        dateLabel: 'Data',
        status: 'Executado',
        version: '1',
        company: syntheticCompanyName,
        site: 'Unidade Sintética Norte',
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawDidBlueprint(
        ctx,
        autoTable,
        didTemplate as any,
        code,
        buildValidationUrl(code),
      );
    },
  );

  currentDocument = 'dossie-colaborador-template.pdf';
  await renderDocument(
    'dossie-colaborador-template.pdf',
    'compliance',
    'DOS',
    employeeDossier.code,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'DOSSIÊ DE SST - COLABORADOR',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDateTime(employeeDossier.generatedAt),
        dateLabel: 'Emissão',
        status: 'Ativo',
        version: '1',
        company: resolveCompanyNameWithoutCnpj(syntheticCompanyName),
        site: 'Unidade Sintética Norte',
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawDossierBlueprint(
        ctx,
        autoTable,
        employeeDossier as any,
        code,
        buildValidationUrl(code),
      );
    },
  );

  currentDocument = 'dossie-unidade-template.pdf';
  await renderDocument(
    'dossie-unidade-template.pdf',
    'compliance',
    'DOS',
    siteDossier.code,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'DOSSIÊ DE SST - OBRA/SETOR',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDateTime(siteDossier.generatedAt),
        dateLabel: 'Emissão',
        status: 'Ativo',
        version: '1',
        company: resolveCompanyNameWithoutCnpj(syntheticCompanyName),
        site: 'Unidade Sintética Norte',
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawDossierBlueprint(
        ctx,
        autoTable,
        siteDossier as any,
        code,
        buildValidationUrl(code),
      );
    },
  );

  currentDocument = 'relatorio-diario-template.pdf';
  const dailyStartedAt = Date.now();
  const dailyResult = (await generateDailyReportPdf(dailyReportSource, {
    save: false,
    output: 'base64',
  })) as { filename: string; base64: string } | null;
  if (!dailyResult?.base64) {
    throw new Error('o gerador do relatório diário não retornou PDF');
  }
  fs.writeFileSync(
    path.join(outputDir, 'relatorio-diario-template.pdf'),
    Buffer.from(dailyResult.base64, 'base64'),
  );
  recordTemplatePdf(
    'relatorio-diario-template.pdf',
    Date.now() - dailyStartedAt,
  );

  currentDocument = 'pt-template-rascunho.pdf';
  const ptDraft = { ...pt, status: 'Pendente' };
  await renderDocument(
    'pt-template-rascunho.pdf',
    'critical',
    'PT',
    pt.numero,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'PERMISSÃO DE TRABALHO',
        subtitle: '',
        // Número do documento igual ao bloco de identificação (pt.numero).
        code: pt.numero,
        codeLabel: 'Número da PT',
        date: formatDateTime(ptDraft.data_hora_inicio),
        status: ptDraft.status,
        version: '1',
        company: syntheticCompanyName,
        site: ptDraft.site.nome,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawPtBlueprint(
        ctx,
        autoTable,
        ptDraft as any,
        [],
        code,
        buildValidationUrl(code),
        {
          resolveEvidencePhotoDataUrl: async () => syntheticPhotoDataUrl,
        },
      );
    },
    true,
  );

  currentDocument = 'pt-template-sem-logo.pdf';
  await renderDocument(
    'pt-template-sem-logo.pdf',
    'critical',
    'PT',
    pt.numero,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'PERMISSÃO DE TRABALHO',
        subtitle: '',
        // Número do documento igual ao bloco de identificação (pt.numero).
        code: pt.numero,
        codeLabel: 'Número da PT',
        date: formatDateTime(pt.data_hora_inicio),
        status: pt.status,
        version: '1',
        company: syntheticCompanyName,
        site: pt.site.nome,
        logoUrl: null,
        compactOnRepeat: false,
      });
      await drawPtBlueprint(
        ctx,
        autoTable,
        pt as any,
        ptSignatures as any,
        code,
        buildValidationUrl(code),
        {
          resolveEvidencePhotoDataUrl: async () => syntheticPhotoDataUrl,
        },
      );
    },
  );

  currentDocument = 'nc-template-rascunho.pdf';
  const ncDraft = { ...nc, status: 'Aberta' };
  await renderDocument(
    'nc-template-rascunho.pdf',
    'compliance',
    'NC',
    nc.codigo_nc,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'RELATÓRIO DE NÃO CONFORMIDADE',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(ncDraft.data_identificacao),
        dateLabel: 'Data',
        status: 'Aberta',
        version: '1',
        company: resolveCompanyNameWithoutCnpj(syntheticCompanyName),
        site: ncDraft.site?.nome || ncDraft.local_setor_area,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawNcBlueprint(
        ctx,
        autoTable,
        ncDraft as any,
        code,
        buildValidationUrl(code),
      );
    },
    true,
  );

  currentDocument = 'checklist-template-rascunho.pdf';
  const checklistDraft = { ...checklist, status: 'Pendente' };
  await renderDocument(
    'checklist-template-rascunho.pdf',
    'operational',
    'CHK',
    checklist.titulo,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'CHECKLIST DE INSPEÇÃO',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(checklistDraft.data),
        dateLabel: 'Data',
        status: 'Rascunho',
        version: '1',
        company: syntheticCompanyName,
        site: checklistDraft.site?.nome,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawChecklistBlueprint(
        ctx,
        autoTable,
        checklistDraft as any,
        [],
        code,
        buildValidationUrl(code),
      );
    },
    true,
  );

  currentDocument = 'dds-template-rascunho.pdf';
  const ddsDraft = { ...dds, status: 'rascunho' };
  await renderDocument(
    'dds-template-rascunho.pdf',
    'operational',
    'DDS',
    dds.tema,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'DIÁLOGO DIÁRIO DE SEGURANÇA',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(ddsDraft.data),
        dateLabel: 'Data',
        status: 'Rascunho',
        version: '1',
        company: syntheticCompanyName,
        site: ddsDraft.site?.nome,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawDdsBlueprint(
        ctx,
        autoTable,
        ddsDraft as any,
        [],
        [],
        code,
        buildValidationUrl(code),
      );
    },
    true,
  );

  currentDocument = 'rdo-template-rascunho.pdf';
  const rdoDraft = { ...rdo, status: 'rascunho' };
  await renderDocument(
    'rdo-template-rascunho.pdf',
    'operational',
    'RDO',
    rdo.numero,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'RELATÓRIO DIÁRIO DE OBRA',
        subtitle: '',
        code: rdoDraft.numero,
        codeLabel: 'Número do RDO',
        date: formatDate(rdoDraft.data),
        dateLabel: 'Data',
        status: 'Rascunho',
        version: String(rdoDraft.version),
        company: resolveCompanyNameWithoutCnpj(rdoDraft.company.razao_social),
        site: `${rdoDraft.site.nome} - ${rdoDraft.site.cidade}/${rdoDraft.site.estado}`,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawRdoBlueprint(
        ctx,
        autoTable,
        rdoDraft as any,
        [],
        code,
        buildValidationUrl(code),
        undefined,
        false,
      );
    },
    true,
  );

  currentDocument = 'arr-template-rascunho.pdf';
  const arrDraft = { ...arrTemplate, status: 'rascunho' };
  await renderDocument(
    'arr-template-rascunho.pdf',
    'operational',
    'ARR',
    'ARR-TESTE-001',
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'ANÁLISE DE RISCO RÁPIDA',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(arrDraft.data),
        dateLabel: 'Data',
        status: 'Rascunho',
        version: '1',
        company: syntheticCompanyName,
        site: 'Unidade Sintética Norte',
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawArrBlueprint(
        ctx,
        autoTable,
        arrDraft as any,
        code,
        buildValidationUrl(code),
      );
    },
    true,
  );

  currentDocument = 'auditoria-template-rascunho.pdf';
  await renderDocument(
    'auditoria-template-rascunho.pdf',
    'compliance',
    'AUD',
    audit.titulo,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'RELATÓRIO DE AUDITORIA',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(audit.data_auditoria),
        dateLabel: 'Data',
        status: 'Rascunho',
        version: '1',
        company: resolveCompanyNameWithoutCnpj(syntheticCompanyName),
        site: audit.site?.nome,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawAuditBlueprint(
        ctx,
        autoTable,
        audit as any,
        code,
        buildValidationUrl(code),
        { statusLabel: 'Rascunho' },
      );
    },
    true,
  );

  currentDocument = 'cat-template-rascunho.pdf';
  const catDraft = { ...catTemplate, status: 'aberta' };
  await renderDocument(
    'cat-template-rascunho.pdf',
    'compliance',
    'CAT',
    'CAT-TESTE-001',
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'COMUNICAÇÃO DE ACIDENTE DE TRABALHO',
        subtitle: '',
        code: catDraft.numero,
        codeLabel: 'Nº',
        date: formatDate(catDraft.data_ocorrencia),
        dateLabel: 'Data',
        status: 'Aberta',
        version: '1',
        company: resolveCompanyNameWithoutCnpj(syntheticCompanyName),
        site: 'Unidade Sintética Norte',
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawCatBlueprint(
        ctx,
        autoTable,
        catDraft as any,
        code,
        buildValidationUrl(code),
      );
    },
    true,
  );

  currentDocument = 'did-template-rascunho.pdf';
  const didDraft = { ...didTemplate, status: 'rascunho' };
  await renderDocument(
    'did-template-rascunho.pdf',
    'operational',
    'DID',
    'DID-TESTE-001',
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'DIÁLOGO DO INÍCIO DO DIA',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(didDraft.data),
        dateLabel: 'Data',
        status: 'Rascunho',
        version: '1',
        company: syntheticCompanyName,
        site: 'Unidade Sintética Norte',
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawDidBlueprint(
        ctx,
        autoTable,
        didDraft as any,
        code,
        buildValidationUrl(code),
      );
    },
    true,
  );

  currentDocument = 'rdo-template-sem-logo.pdf';
  await renderDocument(
    'rdo-template-sem-logo.pdf',
    'operational',
    'RDO',
    rdo.numero,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'RELATÓRIO DIÁRIO DE OBRA',
        subtitle: '',
        code: rdo.numero,
        codeLabel: 'Número do RDO',
        date: formatDate(rdo.data),
        dateLabel: 'Data',
        status: RDO_STATUS_LABEL[rdo.status] ?? rdo.status,
        version: String(rdo.version),
        company: resolveCompanyNameWithoutCnpj(rdo.company.razao_social),
        site: `${rdo.site.nome} - ${rdo.site.cidade}/${rdo.site.estado}`,
        logoUrl: null,
        compactOnRepeat: false,
      });

      await drawRdoBlueprint(
        ctx,
        autoTable,
        rdo,
        [
          {
            label: 'Responsavel pela obra',
            name: 'Responsável Sintético 02',
            role: `Responsável sintético — CPF ${maskCpfForPdf(syntheticCpfValue)}`,
            date: new Date().toISOString(),
            image: SYNTHETIC_SIGNATURE_DATA_URL,
          },
          {
            label: 'Engenheiro responsavel',
            name: 'Responsável Sintético 03',
            role: `Responsável sintético — CPF ${maskCpfForPdf(syntheticCpfValue)}`,
            date: new Date().toISOString(),
            image: SYNTHETIC_SIGNATURE_DATA_URL,
          },
        ],
        code,
        buildValidationUrl(code),
        undefined,
        false,
      );
    },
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

  // Variante de texto longo: NC com acoes de 10.000 caracteres
  const ncLongImediata = buildLongNarrative('NCIMEDIATA', 10_000);
  const ncLongDefinitiva = buildLongNarrative('NCDEFINITIVA', 10_000);
  const ncLongPreventiva = buildLongNarrative('NCPREVENTIVA', 10_000);
  const ncLong = {
    ...nc,
    codigo_nc: 'NC-2026-LONG-001',
    acao_imediata_descricao: ncLongImediata,
    acao_definitiva_descricao: ncLongDefinitiva,
    acao_preventiva_medidas: ncLongPreventiva,
  };
  currentDocument = 'nc-template-texto-longo.pdf';
  const ncLongPdf = await renderDocument(
    'nc-template-texto-longo.pdf',
    'compliance',
    'NC',
    ncLong.codigo_nc,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'RELATÓRIO DE NÃO CONFORMIDADE',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(ncLong.data_identificacao),
        dateLabel: 'Data',
        status: 'Aberta',
        version: '1',
        company: resolveCompanyNameWithoutCnpj(syntheticCompanyName),
        site: ncLong.site?.nome || ncLong.local_setor_area,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawNcBlueprint(
        ctx,
        autoTable,
        ncLong as any,
        code,
        buildValidationUrl(code),
      );
    },
  );
  await assertAllWordsPresentInPdf(
    ncLongPdf,
    'nc-template-texto-longo.pdf',
    `${ncLongImediata} ${ncLongDefinitiva} ${ncLongPreventiva}`,
  );

  // Variante de texto longo: PT
  const ptLongDesc = buildLongNarrative('PTLONGO', 3_500);
  const ptLong = { ...pt, numero: 'PT-2026-LONG-001', descricao: ptLongDesc };
  currentDocument = 'pt-template-texto-longo.pdf';
  const ptLongPdf = await renderDocument(
    'pt-template-texto-longo.pdf',
    'critical',
    'PT',
    ptLong.numero,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'PERMISSÃO DE TRABALHO',
        subtitle: '',
        code: ptLong.numero,
        codeLabel: 'Número da PT',
        date: formatDateTime(ptLong.data_hora_inicio),
        status: ptLong.status,
        version: '1',
        company: syntheticCompanyName,
        site: ptLong.site.nome,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawPtBlueprint(
        ctx,
        autoTable,
        ptLong as any,
        ptSignatures as any,
        code,
        buildValidationUrl(code),
        {
          resolveEvidencePhotoDataUrl: async () => syntheticPhotoDataUrl,
        },
      );
    },
  );
  await assertAllWordsPresentInPdf(
    ptLongPdf,
    'pt-template-texto-longo.pdf',
    ptLongDesc,
  );

  // Variante de texto longo: RDO
  const rdoLongObs = buildLongNarrative('RDOLONGO', 3_500);
  const rdoLong = {
    ...rdo,
    numero: 'RDO-2026-LONG-001',
    observacoes: rdoLongObs,
  };
  currentDocument = 'rdo-template-texto-longo.pdf';
  const rdoLongPdf = await renderDocument(
    'rdo-template-texto-longo.pdf',
    'operational',
    'RDO',
    rdoLong.numero,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'RELATÓRIO DIÁRIO DE OBRA',
        subtitle: '',
        code: rdoLong.numero,
        codeLabel: 'Nº',
        date: formatDate(rdoLong.data),
        dateLabel: 'Data',
        status: RDO_STATUS_LABEL[rdoLong.status] ?? rdoLong.status,
        version: String(rdoLong.version),
        company: resolveCompanyNameWithoutCnpj(rdoLong.company.razao_social),
        site: `${rdoLong.site.nome} - ${rdoLong.site.cidade}/${rdoLong.site.estado}`,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawRdoBlueprint(
        ctx,
        autoTable,
        rdoLong,
        [
          {
            label: 'Responsavel pela obra',
            name: 'Responsável Sintético 02',
            role: `Responsável sintético — CPF ${maskCpfForPdf(syntheticCpfValue)}`,
            date: new Date().toISOString(),
            image: SYNTHETIC_SIGNATURE_DATA_URL,
          },
        ],
        code,
        buildValidationUrl(code),
        undefined,
        false,
      );
    },
  );
  await assertAllWordsPresentInPdf(
    rdoLongPdf,
    'rdo-template-texto-longo.pdf',
    rdoLongObs,
  );

  // Variante de texto longo: Checklist
  const chkLongDesc = buildLongNarrative('CHKLONGO', 3_500);
  const checklistLong = {
    ...checklist,
    titulo: 'Checklist de Inspeção — Texto Longo',
    descricao: chkLongDesc,
    itens: (checklist.itens || []).map((item: any, idx: number) =>
      idx === 0 ? { ...item, observacao: chkLongDesc } : item,
    ),
  };
  currentDocument = 'checklist-template-texto-longo.pdf';
  const chkLongPdf = await renderDocument(
    'checklist-template-texto-longo.pdf',
    'operational',
    'CHK',
    checklistLong.titulo,
    'portrait',
    async (ctx, code) => {
      applyWinAnsiFallbackToDoc(ctx.doc);
      ctx.standardLayout = true;
      ctx.y = applyInstitutionalDocumentHeader(ctx, {
        title: 'CHECKLIST DE INSPEÇÃO',
        subtitle: '',
        code,
        codeLabel: 'Código',
        date: formatDate(checklistLong.data),
        dateLabel: 'Data',
        status: formatChecklistDocumentStatus(checklistLong.status),
        version: '1',
        company: syntheticCompanyName,
        site: checklistLong.site?.nome,
        logoUrl: syntheticLogoDataUrl,
        compactOnRepeat: false,
      });
      await drawChecklistBlueprint(
        ctx,
        autoTable,
        checklistLong as any,
        signatures as any,
        code,
        buildValidationUrl(code),
      );
    },
  );
  await assertAllWordsPresentInPdf(
    chkLongPdf,
    'checklist-template-texto-longo.pdf',
    chkLongDesc,
  );

  // Variante de texto longo: APR (gerador de produção)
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
  const aprLongStartedAt = Date.now();
  const aprLongResult = (await generateAprPdf(
    aprLong as any,
    signatures as any,
    {
      save: false,
      output: 'base64',
      draftWatermark: false,
    },
  )) as { filename: string; base64: string } | void;
  if (!aprLongResult?.base64) {
    throw new Error('o gerador da APR texto longo não retornou PDF');
  }
  const aprLongPdf = Buffer.from(aprLongResult.base64, 'base64');
  fs.writeFileSync(
    path.join(outputDir, 'apr-template-texto-longo.pdf'),
    aprLongPdf,
  );
  recordTemplatePdf(
    'apr-template-texto-longo.pdf',
    Date.now() - aprLongStartedAt,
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
      `Gerado em: ${new Date().toLocaleString('pt-BR')}`,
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

  console.warn = originalWarn;
  process.stdout.write = originalStdoutWrite as typeof process.stdout.write;
  process.stderr.write = originalStderrWrite as typeof process.stderr.write;
  console.log(`PDFs de homologacao gerados em: ${outputDir}`);
}

main().catch((error) => {
  console.error('Falha ao gerar PDFs de homologacao:', error);
  process.exitCode = 1;
});
