import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import {
  applyStandardHeadersAndFooters,
  drawStandardClosingBlock,
  extractCompanyCnpj,
  formatBrDateTime,
  STANDARD_PDF,
  type StandardPdfContext,
} from './pdf-standard-jspdf';
import { buildPhotographicReportHtml } from '../../modules/photographic-reports/photographic-reports.renderer';
import { buildPhotographicReportWordBuffer } from '../../modules/photographic-reports/photographic-reports.word';
import {
  PhotographicReportAreaStatus,
  PhotographicReportShift,
  PhotographicReportStatus,
  PhotographicReportTone,
} from '../../modules/photographic-reports/entities/photographic-report.entity';
import type { PhotographicReportResponse } from '../../modules/photographic-reports/photographic-reports.types';
import { DocumentBundleService } from './document-bundle.service';
import type { DocumentStorageService } from './document-storage.service';
import { buildInstitutionalPdfFooterTemplate } from './pdf-institutional-template';

const WIDE_PNG_5X1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADIAAAAKCAIAAAB5dJomAAAAI0lEQVR4nGP4PygBw0A7ADsYdRYpYNRZpIBRZ5ECRp1FCgAAlEvWcDfvsVIAAAAASUVORK5CYII=';

describe('PR 5 seção 6 — documentos do servidor (TDD)', () => {
  it('6.1/6.2/6.3/1.8: bloco de fechamento unificado (PIN, proporção 5:1, nome longo, 41%, sem fonte <7pt), rodapé unificado e CNPJ mascarado', async () => {
    expect(extractCompanyCnpj('Empresa Teste', '12345678000199')).toBe(
      '12.345.678/0001-99',
    );
    expect(formatBrDateTime('2026-12-22T12:00:00.000Z')).toBe(
      '22/12/2026 09:00',
    );

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });
    const texts: Array<{ text: string; fontSize: number; y: number }> = [];
    const images: Array<{ w: number; h: number }> = [];
    const origText = doc.text.bind(doc) as (...args: unknown[]) => jsPDF;
    doc.text = ((
      text: string | string[],
      x: number,
      y: number,
      opts?: unknown,
    ) => {
      const joined = Array.isArray(text) ? text.join(' ') : String(text);
      texts.push({ text: joined, fontSize: doc.getFontSize(), y });
      return origText(text, x, y, opts);
    }) as jsPDF['text'];
    const origAddImage = doc.addImage.bind(doc) as (
      ...args: unknown[]
    ) => jsPDF;
    jest.spyOn(doc, 'addImage').mockImplementation((...args: unknown[]) => {
      images.push({ w: Number(args[4]), h: Number(args[5]) });
      return origAddImage(...args);
    });

    const ctx: StandardPdfContext = { doc, y: STANDARD_PDF.contentTopY };
    await drawStandardClosingBlock(ctx, {
      code: 'CHK-2026-12-A1B2C3D4',
      validationUrl:
        'https://app.sgsseguranca.invalid/validar/CHK-2026-12-A1B2C3D4?token=' +
        'A'.repeat(43),
      subtitle: 'Confira este checklist pelo QR Code ou pelo link.',
      signatures: [
        {
          label: 'Inspetor',
          name: 'Alexandre Maximiliano Figueiredo de Albuquerque Cavalcanti Júnior',
          role: 'Técnico Especialista em Segurança do Trabalho Industrial',
          date: '2026-12-22T12:00:00.000Z',
          imageData: WIDE_PNG_5X1,
          signatureType: 'drawn',
        },
        {
          label: 'Aprovador',
          name: 'Maria PIN',
          role: 'Engenheira SST',
          date: '2026-12-22T12:05:00.000Z',
          imageData: 'abcdef01'.repeat(8),
          signatureType: 'hmac',
          signatureHash: 'abcdef01'.repeat(8),
        },
      ],
    });

    applyStandardHeadersAndFooters(
      doc,
      {
        title: 'CHECKLIST DE INSPEÇÃO',
        code: 'CHK-2026-12-A1B2C3D4',
        date: '22/12/2026',
        status: 'Conforme',
        companyName: 'Empresa Teste',
      },
      {
        code: 'CHK-2026-12-A1B2C3D4',
        generatedAt: '22/12/2026 09:00',
      },
    );

    const all = texts.map((t) => t.text).join('\n');
    expect(all).toContain('PIN CONFIRMADO');
    expect(all).toContain('ABCDEF01');
    expect(all).toContain('Emitido pelo SGS');
    expect(all).toContain('ID CHK-2026-12-A1B2C3D4');
    expect(all).toContain('Documento eletrônico SGS');

    // Nenhuma fonte abaixo de 7 pt (exceto link de verificação 6.5 pt)
    const validationUrl =
      'https://app.sgsseguranca.invalid/validar/CHK-2026-12-A1B2C3D4?token=' +
      'A'.repeat(43);
    for (const t of texts) {
      const trimmed = t.text.trim();
      const isUrlSegment =
        trimmed.length > 0 &&
        (trimmed.includes('https://') ||
          trimmed.includes('?token=') ||
          validationUrl.includes(trimmed));
      if (isUrlSegment) {
        expect(t.fontSize).toBeGreaterThanOrEqual(6.5);
      } else {
        expect(t.fontSize).toBeGreaterThanOrEqual(7);
      }
    }

    // Assinatura 5:1 não pode ser esticada para 40x13
    const sigImg = images.find(
      (img) => !(Math.abs(img.w - 23) < 0.5 && Math.abs(img.h - 23) < 0.5),
    );
    expect(sigImg).toBeDefined();
    expect(sigImg!.w).toBeLessThanOrEqual(26.01);
    expect(sigImg!.h).toBeLessThanOrEqual(9.41);
    expect(sigImg!.w / sigImg!.h).toBeCloseTo(5, 1);
  });

  it('6.6: relatório fotográfico PDF e Word corrigem barras, padding, rodapé único, fotos sem data e frase automática', async () => {
    const report: PhotographicReportResponse = {
      id: 'rep-66',
      company_id: 'comp-1',
      client_id: null,
      project_id: null,
      client_name: 'Cliente Teste',
      project_name: 'Obra Norte',
      unit_name: null,
      location: null,
      activity_type: 'Inspeção de campo',
      report_tone: PhotographicReportTone.TECNICO,
      area_status: PhotographicReportAreaStatus.AREA_CONTROLADA,
      shift: PhotographicReportShift.DIURNO,
      start_date: '2026-12-22',
      end_date: '2026-12-22',
      start_time: '08:00',
      end_time: '12:00',
      responsible_name: 'Eng. Responsável',
      responsible_registration_type: null,
      responsible_registration_number: null,
      responsible_registration_state: null,
      art_number: null,
      contractor_company: 'Empresa Teste',
      applicable_nrs: null,
      inspection_methodology: null,
      scope_and_limitations: null,
      general_observations: null,
      ai_summary: 'Resumo assistido por IA.',
      final_conclusion: null,
      status: PhotographicReportStatus.ANALISADO,
      created_by: null,
      created_at: '2026-12-22T12:00:00.000Z',
      updated_at: '2026-12-22T12:00:00.000Z',
      day_count: 0,
      image_count: 1,
      export_count: 0,
      last_exported_at: null,
      verification_code: 'RFP-2026-0001',
      final_pdf_hash_sha256: null,
      pdf_generated_at: null,
      days: [],
      images: [],
      exports: [],
    };

    const undatedImage = {
      id: 'img-1',
      report_id: 'rep-66',
      report_day_id: null,
      image_url: 'key/img.png',
      download_url: null,
      image_order: 1,
      manual_caption: 'Quadro elétrico',
      ai_title: 'Quadro sinalizado',
      ai_description: 'Sem desvios.',
      ai_positive_points: [],
      ai_technical_assessment: null,
      ai_condition_classification: 'Satisfatória',
      ai_recommendations: [],
      photo_conditions: [],
      is_nonconformity: false,
      recommended_action: null,
      action_deadline: null,
      action_responsible: null,
      original_name: 'quadro.png',
      mime_type: 'image/png',
      file_size_bytes: 1024,
      hash_sha256: null,
      captured_at: '2026-12-22T12:00:00.000Z',
      latitude: null,
      longitude: null,
      accuracy_m: null,
      exif_datetime: null,
      integrity_flags: null,
      created_at: '2026-12-22T12:00:00.000Z',
      updated_at: '2026-12-22T12:00:00.000Z',
      data_url: null,
      activity_date_label: '',
    };

    const html = buildPhotographicReportHtml(report, {
      companyIdentity: { razaoSocial: 'Empresa Teste', cnpj: '12345678000199' },
      clientName: 'Cliente Teste',
      documentCode: 'RFP-2026-0001',
      generatedAt: '2026-12-22T12:00:00.000Z',
      renderableImages: [undatedImage],
    });

    // Sem rodapé HTML duplicado (.doc-footer)
    expect(html).not.toContain('<div class="doc-footer">');
    // Barra de seção sem margin 1.2mm
    expect(html).not.toMatch(/\.ds-card-head\s*\{[^}]*margin:\s*1\.2mm/);
    // Padding interno em .section-body e .ev-well-empty
    expect(html).toMatch(/\.section-body\s*\{[^}]*padding:/);
    expect(html).toMatch(/\.ev-well-empty\s*\{[^}]*padding:/);
    // Fotos sem data: cabeçalho "Fotos sem data" e sem frase automática "Data com N foto(s)"
    expect(html).toContain('Fotos sem data');
    expect(html).not.toContain('Fotos da data sem data vinculada');
    expect(html).not.toContain('Data com 1 foto(s)');
    expect(html).not.toContain('(s)');
    // Nota de transparência de IA preservada
    expect(html).toContain('Nota de transparência (IA)');

    // Word com mesmas palavras
    const wordBuf = await buildPhotographicReportWordBuffer(report, {
      companyIdentity: { razaoSocial: 'Empresa Teste', cnpj: '12345678000199' },
      clientName: 'Cliente Teste',
      documentCode: 'RFP-2026-0001',
      generatedAt: '2026-12-22T12:00:00.000Z',
      renderableImages: [undatedImage],
    });
    const zip = await JSZip.loadAsync(wordBuf);
    const docXml = await zip.file('word/document.xml')!.async('string');
    expect(docXml).toContain('Registro fotográfico');
    expect(docXml).toContain('Fotos sem data');
    expect(docXml).not.toContain('Registros sem data vinculada');
    expect(docXml).not.toContain(
      'Fotos ainda não vinculadas a uma data específica.',
    );
  });

  it('6.7/6.3/4.7: capa do pacote semanal usa Semana 52/2026 sem ISO, CNPJ mascarado e sem (s)', async () => {
    const samplePdf = await PDFDocument.create();
    samplePdf.addPage();
    const sampleBytes = Buffer.from(await samplePdf.save());

    const storage = {
      referenceForExistingObject: jest.fn((key: string) => ({
        tenantId: 'c-1',
        key,
        owner: { resourceType: 'apr', resourceId: 'apr-1' },
        purpose: 'test',
        legacy: false,
      })),
      downloadFileBuffer: jest.fn().mockResolvedValue(sampleBytes),
    } as unknown as DocumentStorageService;

    const service = new DocumentBundleService(storage);
    const { buffer } = await service.buildWeeklyPdfBundle(
      'APR',
      {
        companyName: 'Empresa Teste Ltda',
        companyCnpj: '12345678000199',
        companyLogoUrl: WIDE_PNG_5X1,
        year: 2026,
        week: 52,
      },
      [
        {
          fileKey: 'documents/c-1/apr/final.pdf',
          resourceType: 'apr',
          resourceId: 'apr-1',
          title: 'APR 01',
          date: '2026-12-22',
        },
      ],
    );

    // pdf-lib grava strings WinAnsi como <HEX> Tj dentro dos streams comprimidos
    const loaded = await PDFDocument.load(buffer);
    expect(loaded.getPageCount()).toBe(2);
    const zlib = await import('zlib');
    const raw = buffer.toString('latin1');
    const decodedChunks: string[] = [raw];
    for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
      try {
        const inflated = zlib
          .inflateSync(Buffer.from(m[1], 'latin1'))
          .toString('latin1');
        decodedChunks.push(inflated);
        for (const hexMatch of inflated.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
          decodedChunks.push(
            Buffer.from(hexMatch[1], 'hex').toString('latin1'),
          );
        }
      } catch {
        // stream não comprimido
      }
    }
    const allText = decodedChunks.join('\n');
    expect(allText).toContain('Semana 52/2026');
    expect(allText).not.toContain('Semana ISO');
    expect(allText).not.toContain('SEMANA ISO');
    expect(allText).toContain('12.345.678/0001-99');
    expect(allText).not.toContain('documento(s)');
    expect(allText).toContain('Emitido pelo SGS');
    expect(allText).toContain('Documento eletr');
  });

  it('6.2: rodapé HTML do servidor mantém padding lateral no div externo e border-top no div interno (dentro das margens)', () => {
    const html = buildInstitutionalPdfFooterTemplate({
      code: 'NC-2026-52-A1B2C3D4',
      generatedAt: '23/12/2026 11:47',
      horizontalMarginMm: 15,
    });

    const outerMatch = html.match(
      /^<div\s+style="([^"]+)"[^>]*>([\s\S]*)<\/div>$/,
    );
    expect(outerMatch).not.toBeNull();
    const outerStyle = outerMatch![1];
    const outerInnerHtml = outerMatch![2].trim();

    expect(outerStyle).toMatch(/padding:\s*0\s+15mm/);
    expect(outerStyle).not.toContain('border-top');

    const innerMatch = outerInnerHtml.match(/^<div\s+style="([^"]+)"/);
    expect(innerMatch).not.toBeNull();
    expect(innerMatch![1]).toContain('border-top:0.5pt solid #cbd5e1');

    expect(html).toContain('Emitido pelo SGS');
    expect(html).toContain('Gerado em 23/12/2026 11:47');
    expect(html).toContain('ID NC-2026-52-A1B2C3D4');
    expect(html).toContain('Documento eletrônico SGS');

    const draftHtml = buildInstitutionalPdfFooterTemplate({
      code: 'APR-2026-52-A1B2C3D4',
      generatedAt: '23/12/2026 11:47',
      isDraft: true,
      horizontalMarginMm: 10,
    });
    expect(draftHtml).toContain('padding:0 10mm');
    expect(draftHtml).toContain('Prévia — documento não oficial');
  });
});
