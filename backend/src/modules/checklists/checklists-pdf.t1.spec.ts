import { jsPDF } from 'jspdf';
import { ChecklistsService } from './checklists.service';
import type { Checklist } from './entities/checklist.entity';
import {
  STANDARD_PDF,
  wrapUrlToWidth,
} from '../../shared/services/pdf-standard-jspdf';

function captureJsPdfTextCalls(): {
  captured: string[];
  restore: () => void;
} {
  const captured: string[] = [];
  const api = jsPDF.API;
  const listener = function (this: jsPDF) {
    const origText = this.text.bind(this) as (
      text: string | string[],
      ...rest: unknown[]
    ) => jsPDF;
    this.text = ((text: string | string[], ...rest: unknown[]) => {
      if (Array.isArray(text)) {
        for (const item of text) captured.push(String(item));
      } else {
        captured.push(String(text));
      }
      return origText(text, ...rest);
    }) as jsPDF['text'];
  };
  const entry: [string, (this: jsPDF) => void] = ['initialized', listener];
  api.events.push(entry);
  return {
    captured,
    restore: () => {
      const idx = api.events.indexOf(entry);
      if (idx >= 0) api.events.splice(idx, 1);
    },
  };
}

describe('ChecklistsService.generatePdf (Onda C1 Variante B — T1 e critérios de aceite)', () => {
  const originalFrontendUrl = process.env.FRONTEND_URL;
  const originalNextPublicAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  const originalAppUrl = process.env.APP_URL;

  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://app.sgs.example';
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;
  });

  afterEach(() => {
    if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = originalFrontendUrl;
    if (originalNextPublicAppUrl === undefined)
      delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = originalNextPublicAppUrl;
    if (originalAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = originalAppUrl;
  });

  it('renderiza 100% da fixture Checklist na Variante B, título Assinaturas único, URL completa e sem estouro', async () => {
    const service = Object.create(
      ChecklistsService.prototype,
    ) as ChecklistsService;

    Object.assign(service, {
      documentGovernanceService: {
        getFinalDocumentCode: jest.fn().mockResolvedValue(null),
      },
      documentStorageService: {
        downloadFileBuffer: jest.fn(),
        referenceForExistingObject: jest.fn(),
      },
      publicValidationGrantService: {
        issueToken: jest.fn().mockResolvedValue('AAAA-BBBB-CCCC-DDDD'),
      },
      signaturesService: {
        findByDocument: jest.fn().mockResolvedValue([
          {
            id: 'sig-1',
            type: 'digital',
            user: { nome: 'Eng. Paula Ribeiro' },
            signed_at: new Date('2026-06-16T09:30:00.000Z'),
            created_at: new Date('2026-06-16T09:30:00.000Z'),
            signature_data: null,
          },
        ]),
      },
      logger: { error: jest.fn(), warn: jest.fn() },
    });

    const checklist = {
      id: 'chk-be-t1-001',
      titulo: 'Checklist de Inspeção de Guindaste',
      descricao: 'Verificação pré-operacional >= 10t -> aprovação ✓.',
      categoria: 'Içamento',
      periodicidade: 'Diário',
      equipamento: 'Guindaste Móvel 50t',
      data: new Date('2026-06-16T08:00:00.000Z'),
      status: 'Conforme',
      company_id: 'comp-1',
      site_id: 'site-1',
      company: {
        razao_social: 'EMPRESA SINTETICA CHK LTDA · CNPJ 12.345.678/0001-90',
        cnpj: '12.345.678/0001-90',
      },
      site: { nome: 'Pátio de Cargas Sul' },
      inspetor: { nome: 'Eng. Paula Ribeiro' },
      itens: [
        {
          topico_id: 'top-1',
          topico_titulo: 'Freios e cabos',
          topico_descricao:
            'Conferir desgaste de lona e integridade dos cabos de aço.',
          ordem_item: 1,
          item: 'Cabo de aço sem fios rompidos?',
          tipo_resposta: 'sim_nao',
          status: 'sim',
          observacao: 'Inspeção visual aprovada.',
        },
      ],
    } as unknown as Checklist;

    const { captured, restore } = captureJsPdfTextCalls();
    try {
      const pdfBuffer = await service.generatePdf(checklist);
      expect(pdfBuffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');

      const allText = captured.join(' ');
      const compact = allText.replace(/\s+/g, '');

      const assinaturasHeadings = captured.filter(
        (s) => s.trim().toUpperCase() === 'RESPONSABILIDADES E ASSINATURAS',
      );
      expect(assinaturasHeadings).toHaveLength(1);

      expect(allText).toContain('EMPRESA SINTETICA CHK LTDA');
      expect(allText).not.toContain('EMPRESA SINTETICA CHK LTDA · CNPJ');
      expect(allText).toContain(
        'Conferir desgaste de lona e integridade dos cabos de aço.',
      );
      expect(allText).toContain('Cabo de aço sem fios rompidos?');
      expect(allText).toContain('>= 10t -> aprovação OK.');
      expect(allText).toContain('Eng. Paula Ribeiro');
      expect(allText).toContain('ASSINATURA ELETRÔNICA');
      expect(allText).not.toContain('ASSINATURA DIGITAL');
      expect(allText).toContain('Emitido pelo SGS');
      expect(allText).toContain('Documento eletrônico SGS');
      expect(allText).toContain('ID CHK-');
      expect(captured.map((s) => s.trim().toUpperCase())).not.toContain(
        'DIGITAL',
      );
      expect(captured.map((s) => s.trim().toUpperCase())).not.toContain(
        'DRAWN',
      );
      expect(compact).toContain('https://app.sgs.example/validar/CHK-');
      expect(compact).toContain('token=AAAA-BBBB-CCCC-DDDD');
      expect(compact).not.toContain('app.sgsseguranca.com.br');
      expect(allText).not.toContain('...');
      expect(allText).not.toContain('…');

      const probe = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      });
      const textMaxW =
        STANDARD_PDF.margin +
        STANDARD_PDF.contentWidth -
        (STANDARD_PDF.margin + 4 + 24 + 5) -
        4;
      probe.setFont('helvetica', 'normal');
      probe.setFontSize(6.8);
      expect(allText).toContain('CNPJ');
      expect(allText).toContain('CRITICIDADE');
      expect(allText).not.toContain('VALIDADE');
      expect(allText).not.toContain('Nao Conforme');
      const sampleUrl =
        'https://app.sgsseguranca.com.br/validar/CHK-2026-0001?token=AAAA-BBBB-CCCC-DDDD&module=checklist';
      const urlMaxW = Math.min(textMaxW, 52);
      const urlLines = wrapUrlToWidth(probe, sampleUrl, urlMaxW);
      expect(urlLines.join('')).toBe(sampleUrl);
      expect(urlLines.some((line) => line.includes('CHK-2026-0001'))).toBe(
        true,
      );
      for (const line of urlLines) {
        expect(probe.getTextWidth(line)).toBeLessThanOrEqual(52.5);
      }
    } finally {
      restore();
    }
  });

  it('6.1: assinatura por PIN (hmac) imprime PIN CONFIRMADO sem registrar erro de imagem', async () => {
    const loggerError = jest.fn();
    const service = Object.create(
      ChecklistsService.prototype,
    ) as ChecklistsService;

    Object.assign(service, {
      documentGovernanceService: {
        getFinalDocumentCode: jest.fn().mockResolvedValue(null),
      },
      documentStorageService: {
        downloadFileBuffer: jest.fn(),
        referenceForExistingObject: jest.fn(),
      },
      publicValidationGrantService: {
        issueToken: jest.fn().mockResolvedValue('B'.repeat(43)),
      },
      signaturesService: {
        findByDocument: jest.fn().mockResolvedValue([
          {
            id: 'sig-pin-1',
            type: 'hmac',
            user: { nome: 'Carlos PIN', funcao: 'Inspetor SST' },
            signed_at: new Date('2026-12-22T12:00:00.000Z'),
            created_at: new Date('2026-12-22T12:00:00.000Z'),
            signature_data: 'a1b2c3d4'.repeat(8),
            signature_hash: 'a1b2c3d4'.repeat(8),
          },
        ]),
      },
      logger: { error: loggerError, warn: jest.fn() },
    });

    const checklist = {
      id: 'chk-be-pin-001',
      titulo: 'Checklist PIN',
      data: new Date('2026-12-22T08:00:00.000Z'),
      status: 'Conforme',
      company_id: 'comp-1',
      site_id: 'site-1',
      company: { razao_social: 'EMPRESA PIN LTDA', cnpj: '12345678000199' },
      site: { nome: 'Obra Norte' },
      inspetor: { nome: 'Carlos PIN' },
      itens: [
        {
          ordem_item: 1,
          item: 'Bloqueio instalado?',
          tipo_resposta: 'sim_nao',
          status: 'sim',
          observacao: 'Ok',
        },
      ],
    } as unknown as Checklist;

    const { captured, restore } = captureJsPdfTextCalls();
    try {
      await service.generatePdf(checklist);
      const allText = captured.join(' ');
      expect(loggerError).not.toHaveBeenCalled();
      expect(allText).toContain('PIN CONFIRMADO');
      expect(allText).toContain('A1B2C3D4');
      expect(allText).toContain('ASSINATURA ELETRÔNICA POR PIN');
      expect(allText).toContain('12.345.678/0001-99');
    } finally {
      restore();
    }
  });

  it('falha com erro claro quando a origem pública não está configurada', async () => {
    delete process.env.FRONTEND_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;

    const service = Object.create(
      ChecklistsService.prototype,
    ) as ChecklistsService;
    Object.assign(service, {
      documentGovernanceService: {
        getFinalDocumentCode: jest.fn().mockResolvedValue(null),
      },
      documentStorageService: {
        downloadFileBuffer: jest.fn(),
        referenceForExistingObject: jest.fn(),
      },
      publicValidationGrantService: {
        issueToken: jest.fn().mockResolvedValue('tok-123'),
      },
      signaturesService: {
        findByDocument: jest.fn().mockResolvedValue([]),
      },
      logger: { error: jest.fn(), warn: jest.fn() },
    });

    await expect(
      service.generatePdf({
        id: 'chk-no-origin',
        titulo: 'Checklist Sem Origem',
        data: new Date('2026-12-22T08:00:00.000Z'),
        status: 'Conforme',
        company_id: 'comp-1',
        company: { razao_social: 'EMPRESA LTDA' },
        itens: [],
      } as unknown as Checklist),
    ).rejects.toThrow(/origem pública/i);
  });
});
