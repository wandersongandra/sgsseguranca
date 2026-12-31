import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  applyStandardWinAnsiFallback,
  createStandardPdfContext,
  extractCompanyCnpj,
  PT_PDF_LAYOUT,
  resolveStandardPdfLayout,
} from '../../shared/services/pdf-standard-jspdf';
import {
  drawChecklistBlueprint,
  formatChecklistDocumentStatus,
  generateOfficialChecklistPdf,
  type ChecklistPdfSource,
} from './checklist-official-pdf';

type RecordedDraw = {
  lines: string[];
  x: number;
  y: number;
  fontSize: number;
  color: string;
};

type RecordedAutoTableCall = {
  body?: unknown[][];
  columnStyles?: Record<string, { cellWidth?: number }>;
};

function attachRecorder(doc: jsPDF) {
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
      color: doc.getTextColor(),
    });
    return origText(text, x, y, options, transform);
  }) as jsPDF['text'];
  return draws;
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
    if (d.x > 150) continue; // right-aligned footer/header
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

describe('checklist-official-pdf (servidor)', () => {
  it('mantém o tipo Sim / Não / N/A legível na coluna correspondente (cellWidth 30)', async () => {
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });
    applyStandardWinAnsiFallback(doc);
    const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);
    const tableCalls: RecordedAutoTableCall[] = [];
    const spyAutoTable: typeof autoTable = (d, opts) => {
      tableCalls.push(opts as unknown as RecordedAutoTableCall);
      return autoTable(d, opts);
    };

    await drawChecklistBlueprint(
      ctx,
      spyAutoTable,
      {
        data: '2026-12-18',
        status: 'aberto',
        itens: [
          {
            item: 'Barreira de proteção instalada',
            tipo_resposta: 'sim_nao_na',
            status: 'sim',
            observacao: 'Conferida',
          },
        ],
      },
      [],
      'CHK-SINTETICO',
      'https://sgs.test.invalid/validar/CHK-SINTETICO',
    );

    expect(tableCalls).toHaveLength(1);
    expect(tableCalls[0].body?.[0]?.[1]).toBe('Sim / Não / N/A');
    expect(tableCalls[0].columnStyles?.[1]?.cellWidth).toBe(30);
  });

  it('emite PDF final real sem marca d’água RASCUNHO por padrão e exige validationUrl', async () => {
    let draws: RecordedDraw[] = [];
    const result = await generateOfficialChecklistPdf(
      {
        id: 'checklist-1',
        titulo: 'Checklist PEMT Final',
        data: '2026-05-15',
        status: 'Conforme',
        company_id: 'company-1',
        site_id: 'site-1',
        inspetor_id: 'user-1',
        itens: [
          {
            item: 'Os cabos foram verificados e estao em perfeito estado?',
            status: 'sim',
          },
        ],
        company: { razao_social: 'Empresa Demo' },
        site: { nome: 'Obra Central' },
      },
      [],
      {
        code: 'CHK-2026-TESTE0001',
        validationUrl: 'https://example.com/validate/CHK-2026-TESTE0001',
        generatedAt: '2026-05-15T11:30:00.000Z',
        onDocCreated: (doc) => {
          draws = attachRecorder(doc);
        },
      },
    );

    expect(result.filename).toMatch(/^CHECKLIST_.*\.pdf$/);
    expect(result.buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const text = joinedText(draws);
    expect(text).toContain('CHECKLIST DE INSPEÇÃO');
    expect(text).toContain('Código: CHK-2026-TESTE0001');
    expect(text).toContain('Conforme');
    expect(text).not.toContain('RASCUNHO');
    expect(text).not.toContain('NÃO É DOCUMENTO OFICIAL');

    await expect(
      generateOfficialChecklistPdf(
        { id: 'checklist-1', titulo: 'Checklist Final', status: 'Conforme' },
        [],
        { isDraft: false, validationUrl: '' },
      ),
    ).rejects.toThrow(/URL de validação pública obrigatória/i);
  });

  it('rascunho desenha marca d’água RASCUNHO sem QR oficial', async () => {
    let draws: RecordedDraw[] = [];
    const { buffer } = await generateOfficialChecklistPdf(
      {
        id: 'chk-draft-1',
        titulo: 'Checklist Rascunho',
        data: '2026-05-15',
        status: 'Pendente',
        company: { razao_social: 'Empresa Sintética' },
        site: { nome: 'Obra Norte' },
        itens: [],
      },
      [],
      {
        code: 'CHK-2026-DRAFT1',
        isDraft: true,
        generatedAt: '2026-05-15T10:00:00.000Z',
        onDocCreated: (doc) => {
          draws = attachRecorder(doc);
        },
      },
    );

    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const text = joinedText(draws);
    expect(text).toContain('RASCUNHO');
    expect(text).toContain('NÃO É DOCUMENTO OFICIAL');
  });

  it('Onda C1 Variante B — Checklist: renderiza 100% da fixture, tabelas full-width, sem reticências e URL legível', async () => {
    let draws: RecordedDraw[] = [];
    let recordedDoc: jsPDF | null = null;
    const code = 'CHK-2026-C1-AAAA-BBBB-CCCC';
    const url = `https://sgsseguranca.example.com/validar/${code}`;
    const checklist: ChecklistPdfSource = {
      id: 'chk-c1-001',
      titulo: 'Checklist de Inspeção PEMT',
      descricao: 'Verificação pré-operacional de plataforma elevatória.',
      categoria: 'Equipamentos',
      periodicidade: 'Diário',
      equipamento: 'PEMT Tesoura 12m',
      data: '2026-06-14',
      status: 'Conforme',
      company_id: 'comp-1',
      site_id: 'site-1',
      inspetor_id: 'user-1',
      company: { razao_social: 'SERVICOS SINTETICOS EPSILON LTDA' },
      site: { nome: 'Unidade Oeste' },
      inspetor: { nome: 'Juliana Mendes' },
      topicos: [
        {
          titulo: 'Sistemas de segurança',
          itens: [
            {
              ordem_item: 1,
              item: 'Botão de emergência operacional?',
              tipo_resposta: 'sim_nao',
              status: 'sim',
              observacao: 'Testado em solo e no cesto.',
            },
          ],
        },
      ],
    };

    await generateOfficialChecklistPdf(checklist, [], {
      code,
      validationUrl: url,
      generatedAt: '2026-06-14T09:00:00.000Z',
      onDocCreated: (doc) => {
        recordedDoc = doc;
        draws = attachRecorder(doc);
      },
    });

    expect(recordedDoc).not.toBeNull();
    const doc = recordedDoc!;
    const layout = resolveStandardPdfLayout(
      createStandardPdfContext(doc, PT_PDF_LAYOUT),
    );
    const text = joinedText(draws);
    expect(text).toContain(`Código: ${code}`);
    expect(text).not.toContain(`Nº ${code}`);
    expect(text).toContain('Botão de emergência operacional?');
    expect(text).toContain('Juliana Mendes');
    expect(text).not.toContain('...');
    expect(text).not.toContain('…');
    assertVerificationFitsAndHasUrl(
      doc,
      draws,
      code,
      url,
      layout.margin + layout.contentWidth,
    );
  });

  it('Onda C1 — preserva CNPJ dedicado, Criticidade, ausência de Validade, rótulos acentuados, cores semânticas e Data sem 00:00:00', async () => {
    expect(
      extractCompanyCnpj(
        'Empresa Teste Ltda · CNPJ 30.261.217/0001-16',
        undefined,
      ),
    ).toBe('30.261.217/0001-16');
    expect(formatChecklistDocumentStatus('Nao Conforme')).toBe('Não Conforme');

    let draws: RecordedDraw[] = [];
    const code = 'CHK-2026-NC-001';
    const url = `https://app.sgsseguranca.com.br/validar/${code}?token=AAAA-BBBB-CCCC-DDDD`;
    const checklist: ChecklistPdfSource = {
      id: 'chk-nc-1',
      titulo: 'Checklist de Conformidade',
      descricao: 'Verificação com pendência.',
      categoria: 'Segurança',
      periodicidade: 'Diário',
      data: '2026-12-20',
      status: 'Nao Conforme',
      company_id: 'comp-1',
      site_id: 'site-1',
      inspetor_id: 'user-1',
      company: {
        razao_social: 'EMPRESA TESTE LTDA · CNPJ 30.261.217/0001-16',
      },
      site: { nome: 'Unidade Sul' },
      inspetor: { nome: 'Carlos Souza' },
      topicos: [
        {
          titulo: 'Bloqueio',
          itens: [
            {
              ordem_item: 1,
              item: 'Cadeado aplicado?',
              tipo_resposta: 'sim_nao',
              status: 'nao',
              observacao: 'Ausente.',
            },
            {
              ordem_item: 2,
              item: 'Etiqueta instalada?',
              tipo_resposta: 'sim_nao',
              status: 'sim',
              observacao: 'Ok.',
            },
          ],
        },
      ],
    };

    await generateOfficialChecklistPdf(checklist, [], {
      code,
      validationUrl: url,
      generatedAt: '2026-12-20T10:00:00.000Z',
      onDocCreated: (doc) => {
        draws = attachRecorder(doc);
      },
    });

    const text = joinedText(draws);
    expect(text).toContain('CNPJ');
    expect(text).toContain('30.261.217/0001-16');
    expect(text).toContain('CRITICIDADE');
    expect(text).toContain('Alta');
    expect(text).not.toContain('VALIDADE');
    expect(text).toContain('20/12/2026');
    expect(text).toContain('Data: 20/12/2026');
    expect(text).not.toContain('00:00:00');
    expect(text).toContain('Não Conforme');
    expect(text).not.toContain('Nao Conforme');

    // Espelho exato de operationalTheme (jsPDF arredonda RGB para 3 casas):
    // danger [185,28,28] -> #b81c1c, success [27,94,62] -> #1b5e3d
    const colors = draws.map((d) => d.color.toLowerCase());
    expect(colors).toContain('#b81c1c');
    expect(colors).toContain('#1b5e3d');
  });
});
