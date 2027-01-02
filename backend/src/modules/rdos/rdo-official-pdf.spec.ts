import { jsPDF } from 'jspdf';
import {
  buildRdoDocumentCode,
  generateOfficialRdoPdf,
  maskCpfForPdf,
  type RdoPdfSource,
} from './rdo-official-pdf';
import { extractPdfText } from '../../../test/helpers/pdf-text';

const ONE_PIXEL_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO6Xg8kAAAAASUVORK5CYII=';

type RecordedDraw = {
  lines: string[];
  x: number;
  y: number;
  fontSize: number;
  color: string;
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
      color: doc.getTextColor(),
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

function buildActivityPhotoReference(
  fileKey = 'documents/company-1/rdo-activity-photos/rdo-1/photo.jpg',
) {
  return `gst:rdo-activity-photo:${Buffer.from(
    JSON.stringify({
      v: 1,
      kind: 'governed-storage',
      scope: 'activity',
      fileKey,
      originalName: 'photo.jpg',
      mimeType: 'image/jpeg',
      uploadedAt: '2026-03-16T10:00:00.000Z',
      sizeBytes: 2048,
    }),
    'utf8',
  ).toString('base64url')}`;
}

const baseRdo: RdoPdfSource = {
  id: 'abcdef12-3456-7890-abcd-ef1234567890',
  numero: 'RDO-202603-001',
  data: '2026-03-16',
  status: 'aprovado',
  company_id: 'company-1',
  company: { razao_social: 'Gandra Tecnologia' },
  site_id: 'site-1',
  site: { nome: 'Obra Alta Floresta' },
  responsavel_id: 'user-1',
  responsavel: { nome: 'Carlos Silva' },
  clima_manha: 'ensolarado',
  clima_tarde: 'nublado',
  houve_acidente: false,
  houve_paralisacao: false,
  mao_de_obra: [],
  equipamentos: [],
  materiais_recebidos: [],
  servicos_executados: [],
  ocorrencias: [],
};

describe('generateOfficialRdoPdf', () => {
  it('alinha o document code do RDO com o padrao ISO usado no registry', () => {
    expect(buildRdoDocumentCode(baseRdo.id, baseRdo.data)).toBe(
      'RDO-2026-12-ABCDEF12',
    );
  });

  it.each([
    ['2027-01-01', 'RDO-2026-53-ABCDEF12'],
    ['2021-01-01', 'RDO-2020-53-ABCDEF12'],
    ['2024-12-30', 'RDO-2025-01-ABCDEF12'],
  ])('usa ISO year/week para %s', (date, expected) => {
    expect(buildRdoDocumentCode('abcdef12', date)).toBe(expected);
  });

  it('interpreta Date como instante na função de código', () => {
    expect(
      buildRdoDocumentCode('abcdef12', new Date('2027-01-04T00:00:00.000Z')),
    ).toBe('RDO-2026-53-ABCDEF12');
  });

  it('converte a coluna PostgreSQL DATE antes de gerar o código do PDF', async () => {
    const result = await generateOfficialRdoPdf(
      {
        ...baseRdo,
        data: new Date('2027-01-04T00:00:00.000Z'),
      },
      { isDraft: true },
    );

    expect(result.documentCode).toBe('RDO-2027-01-ABCDEF12');
  });

  it('mascara CPF de assinaturas antes de inserir no PDF', () => {
    expect(maskCpfForPdf('123.456.789-09')).toBe('***.***.***-09');
    expect(maskCpfForPdf('12345678909')).toBe('***.***.***-09');
    expect(maskCpfForPdf('valor-invalido')).toBe('-');
  });

  it('gera o PDF do RDO sem quebrar e com filename esperado', async () => {
    const photoRef = buildActivityPhotoReference();
    const resolveActivityPhotoDataUrl = jest
      .fn()
      .mockResolvedValue(ONE_PIXEL_PNG_DATA_URL);

    const result = await generateOfficialRdoPdf(
      {
        ...baseRdo,
        servicos_executados: [
          {
            descricao: 'Concretagem da laje',
            percentual_concluido: 80,
            fotos: [photoRef],
          },
        ],
      },
      {
        isDraft: false,
        validationUrl:
          'https://sgs.test.invalid/validar/RDO-2026-12-ABCDEF12?token=' +
          'A'.repeat(43),
        resolveActivityPhotoDataUrl,
        generatedAt: '2026-03-16T12:00:00.000Z',
      },
    );

    expect(result.filename).toContain('RDO_RDO-202603-001_16-03-2026.pdf');
    expect(result.buffer.length).toBeGreaterThan(100);
    expect(result.buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(resolveActivityPhotoDataUrl).toHaveBeenCalledWith(0, 0, photoRef);
  });

  it('falha na emissão oficial quando uma foto governada nao pode ser resolvida', async () => {
    await expect(
      generateOfficialRdoPdf(
        {
          ...baseRdo,
          servicos_executados: [
            {
              descricao: 'Concretagem da laje',
              percentual_concluido: 80,
              fotos: [buildActivityPhotoReference()],
            },
          ],
        },
        {
          isDraft: false,
          resolveActivityPhotoDataUrl: jest
            .fn()
            .mockRejectedValue(new Error('foto indisponivel')),
          generatedAt: '2026-03-16T12:00:00.000Z',
        },
      ),
    ).rejects.toThrow(/Evidência fotográfica/i);
  });

  it('signature blocks never print a full CPF (RDO masks signature CPF as ***.***.***-XX)', async () => {
    const syntheticFullCpf = '120.261.217-29';
    const result = await generateOfficialRdoPdf(
      {
        ...baseRdo,
        numero: 'RDO-202605-001',
        data: '2026-05-22',
        company: { razao_social: 'Empresa Sintética Ltda' },
        site: { nome: 'Obra Central' },
        assinatura_responsavel: JSON.stringify({
          nome: 'Responsável Sintético 02',
          cpf: syntheticFullCpf,
          signed_at: '2026-05-22T14:00:00.000Z',
        }),
        assinatura_engenheiro: JSON.stringify({
          nome: 'Responsável Sintético 03',
          cpf: '12026121729',
          signed_at: '2026-05-22T14:15:00.000Z',
        }),
      },
      {
        isDraft: false,
        validationUrl: 'https://sgs.test.invalid/validar/RDO-2026-21-ABCDEF12',
        generatedAt: '2026-05-22T14:20:00.000Z',
      },
    );

    const decoded = await extractPdfText(result.buffer);
    expect(decoded).toContain('Responsável Sintético 03');
    expect(decoded).toContain('***.***.***-29');
    expect(decoded).not.toContain(syntheticFullCpf);
    expect(decoded).not.toContain('12026121729');
  });

  it('RDO (C1 T1): cabeçalho usa Nº igual ao corpo (rdo.numero), sem reticências e URL legível', async () => {
    const { doc, draws } = createRecordedDoc();
    const code = 'RDO-2026-24-AAAA-BBBB';
    const url = `https://sgsseguranca.example.com/validar/${code}`;
    const rdo: RdoPdfSource = {
      id: 'rdo-c1-001',
      numero: 'RDO-2026-042',
      data: '2026-06-13',
      status: 'aprovado',
      version: 1,
      company_id: 'comp-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      clima_manha: 'ensolarado',
      clima_tarde: 'nublado',
      temperatura_min: 18,
      temperatura_max: 27,
      condicao_terreno: 'Seco e estável',
      houve_acidente: false,
      houve_paralisacao: false,
      mao_de_obra: [
        { funcao: 'Pedreiro', quantidade: 4, turno: 'Diurno', horas: 8 },
      ],
      equipamentos: [
        {
          nome: 'Betoneira 400L',
          quantidade: 1,
          horas_trabalhadas: 6,
          horas_ociosas: 2,
        },
      ],
      materiais_recebidos: [
        {
          descricao: 'Cimento CP-II',
          unidade: 'sc',
          quantidade: 30,
          fornecedor: 'Fornecedor Delta',
        },
      ],
      servicos_executados: [
        {
          descricao: 'Concretagem de base',
          percentual_concluido: 100,
          observacao: 'Concluído',
        },
      ],
      ocorrencias: [],
      observacoes: 'Jornada sem desvios.',
      programa_servicos_amanha: 'Cura úmida e desforma.',
      company: { razao_social: 'OBRAS SINTETICAS DELTA LTDA' },
      site: { nome: 'Canteiro Central', cidade: 'Campinas', estado: 'SP' },
      responsavel: { nome: 'Eng. Ricardo Nunes' },
    };

    await generateOfficialRdoPdf(rdo, {
      code,
      validationUrl: url,
      isDraft: false,
      generatedAt: '2026-06-13T21:00:00.000Z',
      docFactory: () => doc,
    });

    const text = joinedText(draws);
    expect(text).toContain('Nº RDO-2026-042');
    expect(text).not.toContain(`Nº ${code}`);
    expect(text).toContain('Concretagem de base');
    expect(text).toContain('Betoneira 400L');
    expect(text).not.toContain('...');
    expect(text).not.toContain('…');
    assertVerificationFitsAndHasUrl(doc, draws, code, url, 15 + 180);
  });

  it('4.2/4.7 RDO: remove síntese/criticidade/contadores duplicados, colore acidente/paralisação, usa rótulos de turno/ocorrência e sem (s)/(es)', async () => {
    const { doc, draws } = createRecordedDoc();
    const rdo: RdoPdfSource = {
      id: 'rdo-42',
      numero: 'RDO-2026-001',
      data: '2026-12-20',
      status: 'aprovado',
      company_id: 'c-1',
      company: {
        razao_social: 'Construtora Teste',
        cnpj: '12.345.678/0001-90',
      },
      site: { nome: 'Obra Norte', cidade: 'Campinas', estado: 'SP' },
      responsavel: { nome: 'Eng. Responsável' },
      clima_manha: 'ensolarado',
      clima_tarde: 'chuvoso',
      houve_acidente: true,
      houve_paralisacao: true,
      motivo_paralisacao: 'Chuva forte',
      mao_de_obra: [
        { funcao: 'Eletricista', quantidade: 3, turno: 'manha', horas: 8 },
      ],
      equipamentos: [
        {
          nome: 'Guindaste',
          quantidade: 1,
          horas_trabalhadas: 6,
          horas_ociosas: 2,
        },
      ],
      materiais_recebidos: [
        {
          descricao: 'Cabo',
          unidade: 'm',
          quantidade: 50,
          fornecedor: 'Fornecedor A',
        },
      ],
      servicos_executados: [
        { descricao: 'Passagem de cabos', percentual_concluido: 100 },
      ],
      ocorrencias: [
        {
          tipo: 'paralisacao',
          descricao: 'Interrupção por chuva',
          hora: '14:00',
        },
      ],
      observacoes: 'Sem pendências.',
      programa_servicos_amanha: 'Testes elétricos.',
    };

    await generateOfficialRdoPdf(rdo, {
      code: 'RDO-2026-51-AAAABBBB',
      validationUrl:
        'https://app.sgsseguranca.invalid/validar/RDO-2026-51-AAAABBBB?token=' +
        'A'.repeat(43),
      isDraft: false,
      generatedAt: '2026-12-20T21:00:00.000Z',
      docFactory: () => doc,
    });

    const text = draws.map((d) => d.lines.join(' ')).join('\n');
    expect(text).not.toContain('SÍNTESE OPERACIONAL DO DIA');
    expect(text).not.toContain('CRITICIDADE');
    expect(text).not.toMatch(/^TRABALHADORES$/m);
    expect(text).not.toMatch(/^EQUIPAMENTOS$/m);
    expect(text).not.toMatch(/^MATERIAIS RECEBIDOS$/m);
    expect(text).not.toMatch(/^SERVIÇOS EXECUTADOS$/m);
    expect(text).not.toMatch(/^FOTOS EM ATIVIDADES$/m);
    expect(text).not.toMatch(/^OCORRÊNCIAS$/m);
    expect(text).toContain('Manhã');
    expect(text).toContain('Paralisação');
    expect(text).not.toContain('(s)');
    expect(text).not.toContain('(es)');

    const simDraws = draws.filter((d) => d.lines.join(' ').trim() === 'Sim');
    const colors = simDraws.map((d) => d.color.toLowerCase());
    expect(colors).toContain('#b81c1c');
    expect(colors).toContain('#b45208');
  });

  it('rascunho exibe marca RASCUNHO e nunca afirma validade oficial', async () => {
    const result = await generateOfficialRdoPdf(
      {
        ...baseRdo,
        status: 'rascunho',
      },
      {
        isDraft: true,
        generatedAt: '2026-03-16T12:00:00.000Z',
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
