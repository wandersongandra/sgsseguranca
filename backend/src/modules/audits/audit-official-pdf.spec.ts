import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  applyStandardInstitutionalHeader,
  createStandardPdfContext,
  formatBrDate,
  PT_PDF_LAYOUT,
} from '../../shared/services/pdf-standard-jspdf';
import {
  buildAuditPdfFilename,
  drawAuditBlueprint,
  generateOfficialAuditPdf,
  type AuditPdfSource,
} from './audit-official-pdf';
import { buildAuditDocumentCode } from './audit-document-code';

type TextCall = {
  page: number;
  text: string;
};

function createRecordingDoc() {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const calls: TextCall[] = [];
  const origText: (...args: unknown[]) => jsPDF = doc.text.bind(doc) as (
    ...args: unknown[]
  ) => jsPDF;

  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => {
    const page = doc.getCurrentPageInfo().pageNumber;
    const joined = Array.isArray(text) ? text.join(' ') : String(text);
    calls.push({ page, text: joined });
    return origText(text, x, y, options, transform);
  }) as typeof doc.text;

  return { doc, calls };
}

function allPrintedText(calls: TextCall[]): string {
  return calls
    .map((c) => c.text)
    .join(' ')
    .replace(/\s+/g, ' ');
}

function decodePdfLatin1(buffer: Buffer): string {
  return buffer.toString('latin1');
}

function normalizeForAssertion(raw: string): string {
  return raw
    .replace(/\\([()\\])/g, '$1')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function assertDraftNeverClaimsValid(buffer: Buffer): void {
  const decoded = decodePdfLatin1(buffer);
  const normalized = normalizeForAssertion(decoded);
  expect(normalized).toContain('rascunho');
  expect(normalized).not.toContain('qr code gerado na emissao');
  expect(normalized).not.toContain('/validar/');
  expect(normalized).not.toContain('?token=');
  expect(normalized).not.toContain('documento valido');
}

const PNG_1X1_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO6Xg8kAAAAASUVORK5CYII=';

const WEBP_DATA_URL =
  'data:image/webp;base64,UklGRjYAAABXRUJQVlA4ICoAAACQAQCdASoIAAgAAsBMJaACdLoAA5gA/u2QP4hd7G2//PTP62/j/xkAAAA=';

describe('audit-official-pdf', () => {
  it('inclui as seções completas do formulário no PDF final (migrado de auditBlueprint.test.ts)', async () => {
    const { doc, calls } = createRecordingDoc();
    const audit: AuditPdfSource = {
      id: 'audit-1',
      titulo: 'Auditoria HSE',
      data_auditoria: '2026-05-10',
      tipo_auditoria: 'Interna',
      company_id: 'company-1',
      site_id: 'site-1',
      auditor_id: 'user-1',
      site: { nome: 'Obra Central' },
      auditor: { nome: 'Maria Técnica' },
      representantes_empresa: 'João, Ana',
      caracterizacao: {
        cnae: '71.20-1-00',
        grau_risco: '3',
        num_trabalhadores: 42,
        turnos: 'Diurno',
        atividades_principais: 'Inspeção de campo',
      },
      objetivo: 'Verificar conformidade',
      escopo: 'Processos críticos',
      metodologia: 'Inspeção documental',
      referencias: ['NR-1', 'NR-12'],
      documentos_avaliados: ['PGR', 'PCMSO'],
      checklist_respostas: [
        {
          sectionTitle: 'APR / PT / DDS',
          question:
            'A APR é preenchida antes do início das atividades críticas?',
          requirement: 'NR-01 / Procedimento APR',
          criticality: 'alta',
          answer: 'nao',
          observation: 'APR aberta somente após início da atividade.',
          evidences: [
            {
              id: 'evidence-1',
              fileName: 'apr-campo.png',
              mimeType: 'image/png',
              size: 1200,
              dataUrl: PNG_1X1_DATA_URL,
              capturedAt: '2026-05-10T10:00:00.000Z',
            },
          ],
        },
      ],
      resultados_conformidades: ['Treinamento em dia'],
      resultados_nao_conformidades: [
        {
          descricao: 'Ausência de bloqueio',
          requisito: 'NR-12',
          evidencia: 'Foto 1',
          classificacao: 'Grave',
        },
      ],
      resultados_observacoes: ['Sinalização parcial'],
      resultados_oportunidades: ['Reforçar DDS'],
      avaliacao_riscos: [
        {
          perigo: 'Queda',
          classificacao: 'Alta',
          impactos: 'Lesão',
          medidas_controle: 'Linha de vida',
        },
      ],
      plano_acao: [
        {
          item: '1',
          acao: 'Corrigir bloqueio',
          responsavel: 'Carlos',
          prazo: '20/05/2026',
          status: 'Aberto',
        },
      ],
      conclusao: 'Aprovada com ressalvas',
    };

    const { buffer } = await generateOfficialAuditPdf(audit, {
      code: 'AUD-1',
      validationUrl: 'https://example.com/validar/AUD-1',
      isDraft: false,
      generatedAt: '2026-05-10T12:00:00.000Z',
      docFactory: () => doc,
    });

    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const text = allPrintedText(calls);
    const upper = text.toUpperCase();
    expect(upper).toContain('CARACTERIZAÇÃO OPERACIONAL');
    expect(upper).toContain('DOCUMENTOS AVALIADOS');
    expect(upper).toContain('AVALIAÇÃO DE RISCOS');
    expect(upper).toContain('CHECKLIST DE AUDITORIA (SIM/NÃO/N/A)');
    expect(text).toContain('NR-01 / Procedimento APR');
    expect(text).toContain('Alta');
    expect(upper).toContain('EVIDÊNCIAS FOTOGRÁFICAS DO CHECKLIST');
    expect(upper).toContain('NÃO CONFORMIDADES IDENTIFICADAS');
    expect(upper).toContain('PLANO DE AÇÃO');
    expect(text).toContain('AUD-1');
  });

  it('rascunho nunca afirma ser documento válido (migrado de draftGenerators.test.ts)', async () => {
    const { buffer } = await generateOfficialAuditPdf(
      {
        id: 'audit-real-1',
        titulo: 'Auditoria Interna SST',
        data_auditoria: '2026-05-22',
        tipo_auditoria: 'Interna',
        company_id: 'company-1',
        company: { id: 'company-1', razao_social: 'Empresa Sintética Ltda' },
        site: { id: 'site-1', nome: 'Obra Central' },
        auditor: { nome: 'Auditor Sintético' },
      },
      {
        code: 'AUD-2026-21-AUDIT-RE',
        isDraft: true,
        generatedAt: '2026-05-22T12:00:00.000Z',
        // Sem compressão, para o texto do arquivo poder ser lido abaixo.
        docFactory: () => createRecordingDoc().doc,
      },
    );

    expect(buffer.length).toBeGreaterThan(0);
    assertDraftNeverClaimsValid(buffer);
  });

  it('compara o prazo do plano de ação com o dia de Brasília, e não com o do servidor', async () => {
    const colorOfDueDate = async (prazo: string) => {
      const { doc } = createRecordingDoc();
      const colors: string[] = [];
      const write = doc.text.bind(doc) as (...args: unknown[]) => jsPDF;
      doc.text = ((text: string | string[], ...rest: unknown[]) => {
        if ([text].flat().join('') === prazo) colors.push(doc.getTextColor());
        return write(text, ...rest);
      }) as typeof doc.text;
      await generateOfficialAuditPdf(
        {
          id: 'audit-1',
          titulo: 'Auditoria',
          data_auditoria: '2026-05-01',
          plano_acao: [{ item: '1', acao: 'Corrigir', prazo }],
        },
        {
          code: 'AUD-1',
          isDraft: true,
          // 22h do dia 10 em Brasília; no servidor já é dia 11.
          generatedAt: '2026-05-11T01:00:00.000Z',
          docFactory: () => doc,
        },
      );
      return colors;
    };

    const warning = '#b45f13';
    const danger = '#b81c1c';
    expect(await colorOfDueDate('10/05/2026')).toEqual([warning]);
    expect(await colorOfDueDate('09/05/2026')).toEqual([danger]);
  });

  it('imprime também a foto em WebP', async () => {
    const { doc } = createRecordingDoc();
    const addImage = jest.spyOn(doc, 'addImage');
    await generateOfficialAuditPdf(
      {
        id: 'audit-1',
        titulo: 'Auditoria',
        data_auditoria: '2026-05-01',
        checklist_respostas: [
          {
            sectionTitle: 'EPI',
            question: 'Usa capacete?',
            answer: 'nao',
            evidences: [{ fileName: 'foto.webp', dataUrl: WEBP_DATA_URL }],
          },
        ],
      },
      { code: 'AUD-1', isDraft: true, docFactory: () => doc },
    );

    expect(addImage).toHaveBeenCalledTimes(1);
    expect(addImage.mock.results[0].type).toBe('return');
  });

  it('gera Auditoria final sem watermark de rascunho por default e exige validationUrl (migrado de governedDraftDefaults.test.ts)', async () => {
    await expect(
      generateOfficialAuditPdf(
        {
          id: 'audit-1',
          titulo: 'Auditoria Interna',
          data_auditoria: '2026-05-05',
        },
        { code: 'AUD-2026-19-AUDIT-1' },
      ),
    ).rejects.toThrow('URL de validação pública obrigatória');

    const { doc, calls } = createRecordingDoc();
    await generateOfficialAuditPdf(
      {
        id: 'audit-1',
        titulo: 'Auditoria Interna',
        data_auditoria: '2026-05-05',
        company_id: 'company-1',
        company: { id: 'company-1', razao_social: 'Empresa Demo' },
        site: { id: 'site-1', nome: 'Obra Central' },
      },
      {
        code: 'AUD-2026-19-AUDIT-1',
        validationUrl: 'https://example.com/validar/AUD-2026-AUDIT1',
        generatedAt: '2026-05-05T12:00:00.000Z',
        docFactory: () => doc,
      },
    );

    const text = allPrintedText(calls);
    expect(text).not.toContain('RASCUNHO');
    expect(text).toContain('Emitido');
  });

  it('renderiza CNPJ, status, acentos e não usa termos banidos (migrado de c2VariantB.t1.test.ts)', async () => {
    const { doc, calls } = createRecordingDoc();
    await generateOfficialAuditPdf(
      {
        id: 'aud-1',
        titulo: 'Auditoria Interna NR-1',
        data_auditoria: '2026-05-10',
        tipo_auditoria: 'Interna',
        company_id: 'emp-1',
        company: {
          razao_social: 'EMPRESA SINTÉTICA LTDA',
          cnpj: '12.345.678/0001-99',
        },
        site_id: 'site-1',
        site: { nome: 'Obra Norte' },
        auditor_id: 'usr-1',
        auditor: { nome: 'Auditor Sintético' },
        resultados_nao_conformidades: [
          {
            descricao: 'Falta de bloqueio',
            requisito: 'NR-12',
            evidencia: 'Inspeção local',
            classificacao: 'Alta',
          },
        ],
        plano_acao: [],
      },
      {
        code: 'AUD-2026-001',
        validationUrl: 'https://app.sgsseguranca.com.br/validar/AUD-2026-001',
        generatedAt: '2026-05-10T12:00:00.000Z',
        docFactory: () => doc,
      },
    );

    const text = allPrintedText(calls);
    expect(text).toContain('12.345.678/0001-99');
    expect(text).toContain('Emitido');
    expect(text).toContain('Falta de bloqueio');
    expect(text).not.toContain('CRITICIDADE');
    expect(text).not.toContain('VALIDADE');
    expect(text).toContain('Interna');
    expect(text).toContain(formatBrDate('2026-05-10'));
  });

  it('nunca renderiza IDs internos ou UUIDs crus em Empresa ou Obra (migrado de c2VariantB.t1.test.ts)', async () => {
    const rawUuid = '550e8400-e29b-41d4-a716-446655440000';
    const rawSiteUuid = '660e8400-e29b-41d4-a716-446655440111';
    const { doc, calls } = createRecordingDoc();
    const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);

    await drawAuditBlueprint(
      ctx,
      autoTable,
      {
        id: 'aud-raw-id',
        titulo: 'Auditoria sem razão social',
        data_auditoria: '2026-05-10',
        tipo_auditoria: 'Interna',
        company_id: 'EMP-001',
        company: { razao_social: rawUuid },
        site_id: 'SITE-001',
        site: { nome: rawSiteUuid },
        auditor_id: 'USR-001',
        auditor: { nome: 'Auditor Teste' },
        resultados_nao_conformidades: [],
        plano_acao: [],
      },
      'AUD-2026-RAW',
      'https://app.sgsseguranca.com.br/validar/AUD-2026-RAW',
    );

    const printed = allPrintedText(calls);
    expect(printed).not.toContain('EMP-001');
    expect(printed).not.toContain('SITE-001');
    expect(printed).not.toContain(rawUuid);
    expect(printed).not.toContain(rawSiteUuid);
  });

  it('cabe em 2 páginas com bloco de verificação na página 2 (migrado de c2VariantB.t1.test.ts)', async () => {
    const { doc, calls } = createRecordingDoc();
    const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);
    ctx.y = applyStandardInstitutionalHeader(ctx, {
      title: 'RELATÓRIO DE AUDITORIA DE SST',
      code: 'AUD-2026-001',
      isDocumentNumber: false,
      date: '20/12/2026',
      dateLabel: 'Data',
      status: 'Emitido',
      version: '1',
      companyName: 'Empresa Fictícia de Teste',
      variant: 'pt',
    });

    await drawAuditBlueprint(
      ctx,
      autoTable,
      {
        id: 'aud-homolog-001',
        titulo: 'Auditoria interna de SST',
        data_auditoria: '2026-12-20T00:00:00.000Z',
        tipo_auditoria: 'Interna',
        company_id: 'EMP-001',
        company: {
          razao_social: 'Empresa Fictícia de Teste',
          cnpj: '12.345.678/0001-99',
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
      },
      'AUD-2026-001',
      'https://app.sgsseguranca.com.br/validar/AUD-2026-001',
    );

    expect(doc.getNumberOfPages()).toBe(2);
    const verificationOnPage2 = calls.some(
      (c) =>
        c.page === 2 &&
        c.text.toUpperCase().includes('VALIDAÇÃO E AUTENTICIDADE'),
    );
    expect(verificationOnPage2).toBe(true);
  });

  it('gera código e nome de arquivo determinísticos', () => {
    expect(
      buildAuditDocumentCode('aud-homolog-001', '2026-12-20T00:00:00.000Z'),
    ).toBe('AUD-2026-51-AUD-HOMO');
    expect(buildAuditPdfFilename('Auditoria interna SST', '2026-12-20')).toBe(
      'AUDITORIA_AUDITORIA-INTERNA-SST_20-12-2026.pdf',
    );
  });

  it('usa o ano ISO compartilhado no limite de 2026/2027', () => {
    expect(buildAuditDocumentCode('audit-iso53abc', '2027-01-01')).toBe(
      'AUD-2026-53-AUDIT-IS',
    );
  });

  it.each([
    {
      data_auditoria: '2024-12-30',
      code: 'AUD-2025-01-AUDIT-IS',
    },
    {
      data_auditoria: '2026-12-28T01:00:00.000Z',
      code: 'AUD-2026-52-AUDIT-IS',
    },
    {
      data_auditoria: '2026-12-28T03:30:00.000Z',
      code: 'AUD-2026-53-AUDIT-IS',
    },
  ])(
    'usa a data civil ou o instante de São Paulo em $data_auditoria',
    ({ data_auditoria, code }) => {
      expect(buildAuditDocumentCode('audit-iso53abc', data_auditoria)).toBe(
        code,
      );
    },
  );
});
