import { jsPDF } from 'jspdf';
import { generateOfficialArrPdf } from './arr-official-pdf';
import {
  STANDARD_PDF,
  wrapTextToWidth,
  wrapUrlToWidth,
} from '../../shared/services/pdf-standard-jspdf';
import { ArrStatus, type Arr } from './entities/arr.entity';
import { extractPdfText } from '../../../test/helpers/pdf-text';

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

describe('generateOfficialArrPdf (Onda C1 Variante B — T1 e critérios de aceite)', () => {
  it('renderiza 100% da fixture ARR na Variante B sem reticências, com URL completa e sem estouro de largura', async () => {
    const code = 'ARR-2026-C1-AAAA-BBBB-CCCC';
    const validationUrl = `https://app.sgsseguranca.com.br/validar/${code}?token=AAAA-BBBB-CCCC-DDDD&module=arr`;
    const hash = 'c'.repeat(64);
    const arr = {
      id: 'arr-be-t1-001',
      titulo: 'ARR Manutenção Elétrica Painel 440V',
      descricao: 'Inspeção termográfica >= 60C -> bloqueio LOTO ✓.',
      data: '2026-06-15',
      status: ArrStatus.TRATADA,
      company_id: 'comp-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      frente_trabalho: 'Subestação Principal',
      atividade_principal: 'Abertura de cubículo desenergizado',
      condicao_observada: 'Cabo com isolação ressecada.',
      risco_identificado: 'Arco elétrico e choque.',
      nivel_risco: 'alto',
      probabilidade: 'media',
      severidade: 'grave',
      controles_imediatos: 'Bloqueio e aterramento temporário.',
      acao_recomendada: 'Substituir chicote de potência.',
      epi_epc_aplicaveis: 'Vestimenta ATPV, luva isolante e tapete dielétrico.',
      observacoes: 'Sem desvios após teste de ausência de tensão.',
      document_code: code,
      final_pdf_hash_sha256: hash,
      pdf_generated_at: new Date('2026-06-15T14:00:00.000Z'),
      updated_at: new Date('2026-06-15T13:55:00.000Z'),
      company: {
        razao_social: 'EMPRESA SINTETICA ARR LTDA · CNPJ 12.345.678/0001-90',
        cnpj: '12.345.678/0001-90',
      },
      site: { nome: 'Planta Industrial Norte' },
      responsavel: { nome: 'Eng. Marcos Teixeira' },
      emitted_by: { nome: 'Eng. Marcos Teixeira' },
      participants: [
        { nome: 'Diego Santana', funcao: 'Eletricista Industrial' },
      ],
    } as unknown as Arr;

    const { captured, restore } = captureJsPdfTextCalls();
    try {
      const pdfBuffer = await generateOfficialArrPdf(
        arr,
        code,
        validationUrl,
        '2026-06-15T14:00:00.000Z',
      );
      expect(pdfBuffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');

      const allText = captured.join(' ');
      const compact = allText.replace(/\s+/g, '');

      expect(allText).toContain(`Código: ${code}`);
      expect(allText).not.toContain(`Nº ${code}`);
      expect(allText).toContain('EMPRESA SINTETICA ARR LTDA');
      expect(allText).not.toContain('EMPRESA SINTETICA ARR LTDA · CNPJ');
      expect(allText).toContain('Abertura de cubículo desenergizado');
      expect(allText).toContain('Diego Santana');
      expect(allText).toContain('>= 60C -> bloqueio LOTO OK.');
      expect(compact).toContain(hash);
      expect(compact).toContain(validationUrl);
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
      probe.setFont('helvetica', 'bold');
      probe.setFontSize(8.2);
      for (const line of wrapTextToWidth(probe, `Código: ${code}`, textMaxW)) {
        expect(probe.getTextWidth(line)).toBeLessThanOrEqual(textMaxW + 0.5);
      }
      probe.setFont('helvetica', 'normal');
      probe.setFontSize(6.8);
      expect(allText).toContain('CNPJ');
      expect(allText).toContain('NÍVEL DE RISCO');
      expect(allText).not.toContain('CRITICIDADE');
      expect(allText).toContain('Alto');
      expect(allText).toContain('Data: 15/06/2026');
      expect(allText).not.toContain('00:00:00');
      const wrappedUrl = wrapUrlToWidth(probe, validationUrl, 52);
      expect(wrappedUrl.join('')).toBe(validationUrl);
      expect(wrappedUrl.some((line) => line.includes(code))).toBe(true);
      for (let i = 0; i < wrappedUrl.length; i += 1) {
        expect(probe.getTextWidth(wrappedUrl[i])).toBeLessThanOrEqual(52.5);
        if (i < wrappedUrl.length - 1) {
          const endsAtSlash = wrappedUrl[i].endsWith('/');
          const nextStartsAtQuery =
            wrappedUrl[i + 1].startsWith('?') ||
            wrappedUrl[i + 1].startsWith('&');
          expect(endsAtSlash || nextStartsAtQuery).toBe(true);
        }
      }
    } finally {
      restore();
    }
  });

  it('divide linhas de metadados muito longas em múltiplas páginas sem travar o loop (P1)', async () => {
    const longTitle = Array.from(
      { length: 70 },
      (_, idx) => `L${idx + 1}`,
    ).join('\n');
    const arr = {
      id: 'arr-be-long-001',
      titulo: longTitle,
      descricao: 'Teste de paginação de metadado longo.',
      data: '2026-06-15',
      status: ArrStatus.TRATADA,
      company_id: 'comp-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      atividade_principal: 'Inspeção',
      condicao_observada: 'Normal',
      risco_identificado: 'Baixo',
      nivel_risco: 'baixo',
      probabilidade: 'baixa',
      severidade: 'leve',
      controles_imediatos: 'Padrão',
      participants: [],
    } as unknown as Arr;

    const pdfBuffer = await generateOfficialArrPdf(
      arr,
      'ARR-2026-LONG-001',
      'https://app.sgsseguranca.com.br/validar/ARR-2026-LONG-001?module=arr',
      '2026-06-15T14:00:00.000Z',
    );
    expect(pdfBuffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('ARR arquivada exibe Nível de risco calculado apenas de nivel_risco e nunca Criticidade: Arquivado', async () => {
    const buffer = await generateOfficialArrPdf(
      {
        id: 'arr-archived-1',
        titulo: 'ARR Arquivada Teste',
        status: ArrStatus.ARQUIVADA,
        nivel_risco: 'alto',
        probabilidade: 'alta',
        severidade: 'grave',
        data: '2026-12-18',
        frente_trabalho: 'Frente A',
        atividade_principal: 'Soldagem',
        updated_at: '2026-12-18T12:00:00.000Z',
        company: {
          razao_social: 'EMPRESA SINTETICA LTDA',
          cnpj: '12345678000199',
        },
        site: { nome: 'Obra Norte' },
        responsavel: { nome: 'Tecnico' },
        participants: [],
      } as unknown as Parameters<typeof generateOfficialArrPdf>[0],
      'ARR-2026-ARCH',
      'https://app.sgsseguranca.com.br/validar/ARR-2026-ARCH',
      '2026-12-18T12:00:00.000Z',
    );
    const text = await extractPdfText(buffer);
    expect(text).toContain('Arquivada');
    expect(text).not.toContain('Arquivado');
    expect(text).not.toContain('CRITICIDADE');
  });
});
