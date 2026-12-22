import type { PhotographicReportResponse } from './photographic-reports.types';
import {
  PhotographicReportAreaStatus,
  PhotographicReportShift,
  PhotographicReportStatus,
  PhotographicReportTone,
} from './entities/photographic-report.entity';
import { buildPhotographicReportHtml } from './photographic-reports.renderer';

function buildReport(): PhotographicReportResponse {
  return {
    id: 'report-synthetic-001',
    company_id: 'company-synthetic-001',
    client_id: null,
    project_id: null,
    client_name: 'Cliente Sintético',
    project_name: 'Obra Sintética Norte',
    unit_name: 'Unidade Sintética',
    location: 'Setor de testes',
    activity_type: 'Inspeção de segurança',
    report_tone: PhotographicReportTone.TECNICO,
    area_status: PhotographicReportAreaStatus.AREA_CONTROLADA,
    shift: PhotographicReportShift.DIURNO,
    start_date: '2026-12-18',
    end_date: '2026-12-18',
    start_time: '07:00',
    end_time: '17:00',
    responsible_name: 'Pessoa Fictícia 01',
    responsible_registration_type: null,
    responsible_registration_number: null,
    responsible_registration_state: null,
    art_number: null,
    contractor_company: 'Empresa Fictícia de Teste',
    applicable_nrs: null,
    inspection_methodology: null,
    scope_and_limitations: null,
    general_observations: null,
    ai_summary: null,
    final_conclusion: null,
    status: PhotographicReportStatus.AGUARDANDO_ANALISE,
    created_by: null,
    created_at: '2026-12-18T10:00:00.000Z',
    updated_at: '2026-12-18T10:00:00.000Z',
    day_count: 0,
    image_count: 0,
    export_count: 0,
    last_exported_at: null,
    verification_code: 'RFP-SINTETICO-001',
    final_pdf_hash_sha256: null,
    pdf_generated_at: null,
    days: [],
    images: [],
    exports: [],
  };
}

describe('buildPhotographicReportHtml layout', () => {
  it('reserva a margem do rodapé do Chromium e mantém a URL legível sob o QR', () => {
    const validationUrl = 'https://sgs.test.invalid/validar/RFP-SINTETICO-001';
    const html = buildPhotographicReportHtml(buildReport(), {
      companyIdentity: {
        razaoSocial: 'Empresa Fictícia de Teste',
        cnpj: null,
      },
      clientName: 'Cliente Sintético',
      documentCode: 'RFP-SINTETICO-001',
      generatedAt: '2026-12-18T10:00:00.000Z',
      validation: {
        url: validationUrl,
        qrDataUri: 'data:image/png;base64,c3ludGhldGlj',
      },
      signatures: [],
    });

    expect(html).toContain('@page { size: A4 portrait; margin: 0 0 18mm; }');
    expect(html).toMatch(
      /<div class="gov-qr-caption">[\s\S]*?<\/div>\s*<\/div>\s*<\/div>\s*<div class="gov-qr-url">https:\/\/sgs\.test\.invalid\/validar\/RFP-SINTETICO-001<\/div>/,
    );
    expect(html).toContain('.ds-card--keep {');
    expect(html).toMatch(/\.ds-card-head\s*\{[\s\S]*?break-after:\s*avoid;/);
    expect(html).toMatch(/\.meta-cell\s*\{[\s\S]*?break-inside:\s*avoid;/);
    expect(html).toMatch(
      /<section class="ds-card ds-card--keep">\s*<div class="ds-card-head">[\s\S]*?Responsável técnico/,
    );
    expect(html).toMatch(
      /<section class="ds-card ds-card--keep">\s*<div class="ds-card-head">[\s\S]*?Resumo de não conformidades/,
    );
  });
});
