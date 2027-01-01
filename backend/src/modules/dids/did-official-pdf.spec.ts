import { jsPDF } from 'jspdf';
import {
  buildDidDocumentCode,
  buildDidPdfFilename,
  generateOfficialDidPdf,
  type DidPdfSource,
} from './did-official-pdf';
import { extractPdfText } from '../../../test/helpers/pdf-text';

type RecordedDraw = {
  lines: string[];
  x: number;
  y: number;
  fontSize: number;
};

function createRecordedDoc() {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const draws: RecordedDraw[] = [];
  const origText = doc.text.bind(doc) as (...args: unknown[]) => jsPDF;
  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => {
    const lines = Array.isArray(text) ? text.map(String) : [String(text)];
    draws.push({
      lines,
      x,
      y,
      fontSize: doc.getFontSize(),
    });
    return origText(text, x, y, options, transform);
  }) as jsPDF['text'];
  return { doc, draws };
}

function joinedText(draws: RecordedDraw[]): string {
  return draws
    .flatMap((d) => d.lines)
    .join(' ')
    .replace(/\s+/g, ' ');
}

function assertVerificationFitsAndHasUrl(
  doc: jsPDF,
  draws: RecordedDraw[],
  code: string,
  validationUrl: string,
  boxRightEdge: number,
) {
  const all = joinedText(draws);
  expect(all).toContain(code);
  const compactUrl = validationUrl.replace(/\s+/g, '');
  expect(all.replace(/\s+/g, '')).toContain(compactUrl);

  const verificationDraws = draws.filter((d) =>
    d.lines.some((line) => line.includes(code) || line.includes('https://')),
  );
  expect(verificationDraws.length).toBeGreaterThan(0);

  for (const d of verificationDraws) {
    if (d.x > 150) continue;
    doc.setFontSize(d.fontSize);
    for (const line of d.lines) {
      if (line.includes('https://')) {
        expect(d.fontSize).toBeGreaterThanOrEqual(6.5);
      }
      const w = doc.getTextWidth(line);
      expect(d.x + w).toBeLessThanOrEqual(boxRightEdge + 0.5);
    }
  }
}

describe('generateOfficialDidPdf', () => {
  it('alinha o document code e o filename do DID com o registry', () => {
    expect(
      buildDidDocumentCode({
        id: 'did-1234abcd',
        titulo: 'Alinhamento Turno Manhã',
        data: '2026-06-11',
      }),
    ).toBe('DID-2026-1234ABCD');
    expect(
      buildDidPdfFilename('Alinhamento Turno Manhã', '2026-06-11'),
    ).toContain('DID_Alinhamento_Turno_Manha_11-06-2026.pdf');
  });

  it('organiza o PDF do DID na Variante B com identificação, contexto do turno e participantes', async () => {
    const { doc, draws } = createRecordedDoc();
    const code = 'DID-2026-DID1';
    const url = 'https://example.com/validar/DID-2026-DID1?module=did';
    const did: DidPdfSource = {
      id: 'did-1',
      titulo: 'DID turno manhã',
      descricao: 'Alinhamento inicial da frente de montagem.',
      data: '2026-07-03',
      turno: 'manha',
      frente_trabalho: 'Galpão 02',
      atividade_principal: 'Montagem de estrutura metálica',
      atividades_planejadas: 'Conferir pontos de içamento e iniciar montagem.',
      riscos_operacionais: 'Carga suspensa e circulação de veículos.',
      controles_planejados: 'Isolar área, reforçar spotter e checklist.',
      epi_epc_aplicaveis: 'Capacete, luva, óculos e cones.',
      observacoes: 'Reforçar comunicação por rádio.',
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      status: 'executado',
      created_at: '2026-07-03T07:00:00.000Z',
      updated_at: '2026-07-03T07:20:00.000Z',
      company: { razao_social: 'Empresa Teste' },
      site: { nome: 'Obra Norte' },
      responsavel: { nome: 'Maria Técnica' },
      participants: [
        { id: 'user-1', nome: 'João', funcao: 'Montador' },
        { id: 'user-2', nome: 'Ana', funcao: 'Sinaleira' },
      ],
    };

    const result = await generateOfficialDidPdf(did, {
      code,
      validationUrl: url,
      isDraft: false,
      generatedAt: '2026-07-03T10:30:00.000Z',
      docFactory: () => doc,
    });

    expect(result.buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const text = joinedText(draws);
    expect(text).toContain('IDENTIFICAÇÃO E CONTEXTO DO TURNO');
    expect(text).toContain(code);
    expect(text).toContain('Galpão 02');
    expect(text).toContain('Maria Técnica');
    expect(text).toContain('ATIVIDADE PRINCIPAL DO TURNO');
    expect(text).toContain('Montagem de estrutura metálica');
    expect(text).toContain('PARTICIPANTES (2)');
    expect(text).toContain('João');
    expect(text).toContain('Montador');
    expect(text).toContain('Ana');
    expect(text).toContain('Sinaleira');
    expect(text).toContain('AUTENTICIDADE E VERIFICAÇÃO');
  });

  it('DID (C1 T1): renderiza 100% da fixture, sem reticências, código consistente e URL legível dentro da caixa', async () => {
    const { doc, draws } = createRecordedDoc();
    const code = 'DID-2026-C1-AAAA-BBBB-CCCC';
    const url = `https://sgsseguranca.example.com/validar/${code}?module=did`;
    const did: DidPdfSource = {
      id: 'did-c1-001',
      titulo: 'Alinhamento Turno Manhã — Montagem Estrutural',
      descricao: 'Briefing operacional de abertura de frente.',
      data: '2026-06-11',
      turno: 'manha',
      frente_trabalho: 'Galpão Logístico 03',
      atividade_principal: 'Içamento de vigas metálicas',
      atividades_planejadas:
        'Inspeção de cintas e posicionamento de guindaste.',
      riscos_operacionais: 'Carga suspensa e prensamento.',
      controles_planejados: 'Isolamento perimetral e sinaleiro dedicado.',
      epi_epc_aplicaveis: 'Capacete, luva de vaqueta, cones e cerquite.',
      observacoes: 'Paralisar em caso de vento >= 40 km/h.',
      status: 'executado',
      company_id: 'comp-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      created_at: '2026-06-11T07:00:00.000Z',
      updated_at: '2026-06-11T07:15:00.000Z',
      company: { razao_social: 'CONSTRUTORA SINTETICA BETA LTDA' },
      site: { nome: 'Obra Leste' },
      responsavel: { nome: 'João Pedro Martins' },
      participants: [{ id: 'u1', nome: 'Lucas Ferreira', funcao: 'Rigger' }],
    };

    await generateOfficialDidPdf(did, {
      code,
      validationUrl: url,
      isDraft: false,
      generatedAt: '2026-06-11T10:30:00.000Z',
      docFactory: () => doc,
    });

    const text = joinedText(draws);
    expect(text).toContain(`Código: ${code}`);
    expect(text).not.toContain(`Nº ${code}`);
    expect(text).toContain('CONSTRUTORA SINTETICA BETA LTDA');
    expect(text).toContain('Içamento de vigas metálicas');
    expect(text).toContain('Lucas Ferreira');
    expect(text).not.toContain('...');
    expect(text).not.toContain('…');
    assertVerificationFitsAndHasUrl(doc, draws, code, url, 15 + 180);
  });

  it('rascunho exibe marca RASCUNHO e nunca afirma validade oficial', async () => {
    const result = await generateOfficialDidPdf(
      {
        id: 'did-draft-1',
        titulo: 'DID rascunho',
        data: '2026-06-11',
        status: 'rascunho',
        company: { razao_social: 'Empresa Sintética Ltda' },
        participants: [],
      },
      {
        isDraft: true,
        generatedAt: '2026-06-11T10:30:00.000Z',
      },
    );

    const decoded = (await extractPdfText(result.buffer))
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    expect(decoded).toContain('rascunho');
    expect(decoded).not.toContain('documento final valido');
    expect(decoded).not.toContain('documento valido');
  });
});
