import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  applyStandardHeadersAndFooters,
  applyStandardInstitutionalHeader,
  applyStandardWinAnsiFallback,
  createStandardPdfContext,
  formatBrDate,
  PT_PDF_LAYOUT,
  resolveStandardPdfLayout,
} from '../../shared/services/pdf-standard-jspdf';
import {
  drawDdsBlueprint,
  generateOfficialDdsPdf,
  type DdsPdfApprovalFlow,
  type DdsPdfSignatureInput,
  type DdsPdfSource,
} from './dds-official-pdf';

// PNG 50x10 (proporção 5:1) sintético em base64 para validar preservação de proporção
const WIDE_SIGNATURE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADIAAAAKCAIAAAB5dJomAAAAI0lEQVR4nGP4PygBw0A7ADsYdRYpYNRZpIBRZ5ECRp1FCgAAlEvWcDfvsVIAAAAASUVORK5CYII=';

type RecordedAutoTableCall = {
  head?: unknown[][];
  body?: unknown[][];
  tableWidth?: unknown;
  styles?: Record<string, unknown>;
  columnStyles?: Record<string, { cellWidth?: number }>;
  didParseCell?: (data: unknown) => void;
  didDrawCell?: (data: unknown) => void;
};

function createTestDoc() {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  applyStandardWinAnsiFallback(doc);
  const texts: Array<{ page: number; text: string; color: string }> = [];
  const images: Array<{ x: number; y: number; w: number; h: number }> = [];
  const tableCalls: RecordedAutoTableCall[] = [];

  const origText = doc.text.bind(doc) as (...args: unknown[]) => jsPDF;
  doc.text = ((
    text: string | string[],
    x: number,
    y: number,
    options?: unknown,
    transform?: unknown,
  ) => {
    const joined = Array.isArray(text) ? text.join(' ') : String(text);
    texts.push({
      page: doc.getCurrentPageInfo().pageNumber,
      text: joined,
      color: doc.getTextColor(),
    });
    return origText(text, x, y, options, transform);
  }) as jsPDF['text'];

  const origAddImage = doc.addImage.bind(doc) as (...args: unknown[]) => jsPDF;
  doc.addImage = ((...args: unknown[]) => {
    const x = Number(args[2] ?? 0);
    const y = Number(args[3] ?? 0);
    const w = Number(args[4] ?? 0);
    const h = Number(args[5] ?? 0);
    images.push({ x, y, w, h });
    return origAddImage(...args);
  }) as jsPDF['addImage'];

  const spyAutoTable: typeof autoTable = (d, opts) => {
    tableCalls.push(opts as unknown as RecordedAutoTableCall);
    return autoTable(d, opts);
  };

  return { doc, texts, images, tableCalls, spyAutoTable };
}

function buildApprovalFlow(): DdsPdfApprovalFlow {
  return {
    activeCycle: 1,
    steps: [
      {
        level_order: 1,
        title: 'Conferência técnica SST',
        approver_role: 'Técnico de Segurança do Trabalho (TST)',
        status: 'approved',
        decided_at: '2026-03-16T12:00:00.000Z',
        actor_signature_hash: 'c'.repeat(64),
      },
      {
        level_order: 2,
        title: 'Aprovação da engenharia',
        approver_role: 'Engenheiro de Segurança',
        status: 'pending',
        decided_at: null,
        actor_signature_hash: null,
      },
    ],
    events: [
      {
        cycle: 1,
        level_order: 1,
        action: 'approved',
        actor_user_id: 'user-tst',
        actor: { nome: 'Maria Técnica' },
        event_at: '2026-03-16T12:00:00.000Z',
      },
    ],
  };
}

describe('dds-official-pdf (servidor)', () => {
  it('3.1/3.2: usa títulos Tema, Conteúdo, Identificação, remove rastreabilidade e substitui aprovações por tabela única dentro da largura da página', async () => {
    const { doc, texts, tableCalls, spyAutoTable } = createTestDoc();
    const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);
    const layout = resolveStandardPdfLayout(ctx);

    const dds: DdsPdfSource = {
      id: 'dds-1',
      tema: 'Bloqueio LOTO em painéis de média tensão',
      conteudo: 'Conferência de ausência de tensão e cadeado individual.',
      data: '2026-03-16',
      status: 'auditado',
      version: 2,
      company_id: 'company-1',
      site_id: 'site-1',
      facilitador_id: 'user-fac',
      company: {
        razao_social: 'Empresa Sintética Ltda',
        cnpj: '12.345.678/0001-90',
      },
      site: { nome: 'Obra Central' },
      facilitador: { nome: 'Maria Facilitadora' },
      participants: [{ id: 'p-1', nome: 'João Operador', funcao: 'Operador' }],
      final_pdf_hash_sha256: 'a'.repeat(64),
      pdf_generated_at: '2026-03-16T13:00:00.000Z',
      approval_flow: buildApprovalFlow(),
    };

    await drawDdsBlueprint(
      ctx,
      spyAutoTable,
      dds,
      [],
      [],
      'DDS-2026-0001',
      'https://app.sgsseguranca.invalid/validar/DDS-2026-0001?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    );

    const allText = texts.map((t) => t.text).join('\n');
    expect(allText).toContain('TEMA');
    expect(allText).not.toContain('TEMA COMPLETO DO DDS');
    expect(allText).toContain('CONTEÚDO');
    expect(allText).not.toContain('CONTEÚDO DO DDS');
    expect(allText).toContain('IDENTIFICAÇÃO');
    expect(allText).not.toContain('IDENTIFICAÇÃO E CONTEXTO DOCUMENTAL');
    expect(allText).not.toContain('MODELO REUTILIZÁVEL');
    expect(allText).not.toContain('CRIADO EM');
    expect(allText).not.toContain('ÚLTIMA ATUALIZAÇÃO');
    expect(allText).not.toContain('RASTREABILIDADE DO PDF FINAL');
    expect(allText).not.toContain('FLUXO DE APROVAÇÃO RASTREÁVEL');
    expect(allText).not.toContain('ETAPAS DE APROVAÇÃO');
    expect(allText).not.toContain('HISTÓRICO TÉCNICO DE APROVAÇÃO');
    expect(allText).toContain('APROVAÇÕES');

    const approvalTable = tableCalls.find(
      (call) =>
        Array.isArray(call.head?.[0]) &&
        call.head[0].includes('Etapa') &&
        call.head[0].includes('Responsável'),
    );
    expect(approvalTable).toBeDefined();
    expect(approvalTable?.head?.[0]).toEqual([
      'Etapa',
      'Perfil',
      'Status',
      'Responsável',
      'Data e hora',
      'Assinatura',
    ]);
    const colWidths = Object.values(approvalTable?.columnStyles ?? {}).map(
      (s) => s.cellWidth ?? 0,
    );
    expect(colWidths).toEqual([36, 42, 20, 28, 28, 26]);
    expect(colWidths.reduce((sum, w) => sum + w, 0)).toBeLessThanOrEqual(
      layout.contentWidth,
    );
    expect(approvalTable?.body).toEqual([
      [
        'Conferência técnica SST',
        'Técnico de Segurança do Trabalho (TST)',
        'Aprovado',
        'Maria Técnica',
        '16/03/2026 09:00',
        'PIN confirmado',
      ],
      [
        'Aprovação da engenharia',
        'Engenheiro de Segurança',
        'Pendente',
        '-',
        '-',
        '-',
      ],
    ]);

    for (const call of tableCalls) {
      const widths = Object.values(call.columnStyles ?? {}).map(
        (s) => s.cellWidth ?? 0,
      );
      if (widths.length > 0) {
        expect(widths.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(
          layout.contentWidth + 0.01,
        );
      }
    }
  });

  it('3.3/3.4: Lista de presença inline (imagem proporcional, PIN, aceite, LGPD, Não assinou) e bloco final apenas com signatários fora da lista', async () => {
    const { doc, texts, images, tableCalls, spyAutoTable } = createTestDoc();
    const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);

    const dds: DdsPdfSource = {
      id: 'dds-2',
      tema: 'Trabalho em altura',
      conteudo: 'Uso obrigatório de cinto paraquedista.',
      data: '2026-03-16',
      status: 'publicado',
      company_id: 'company-1',
      site_id: 'site-1',
      facilitador_id: 'fac-1',
      company: { razao_social: 'Empresa Sintética Ltda' },
      site: { nome: 'Obra Norte' },
      facilitador: { nome: 'Eng. Facilitador Externo' },
      participants: [
        { id: 'p-drawn', nome: 'Ana Desenho', funcao: 'Eletricista' },
        { id: 'p-pin', nome: 'Bruno PIN', funcao: 'Mecânico' },
        { id: 'p-ack', nome: 'Carla Aceite', funcao: 'Técnica' },
        { id: 'p-lgpd', nome: 'Titular excluído (LGPD)', funcao: 'Auxiliar' },
        { id: 'p-nosig', nome: 'Diego Sem Assinatura', funcao: 'Montador' },
      ],
    };

    const signatures: DdsPdfSignatureInput[] = [
      {
        id: 's-1',
        user_id: 'p-drawn',
        type: 'drawn',
        signature_data: WIDE_SIGNATURE_PNG,
        user: { nome: 'Ana Desenho', funcao: 'Eletricista' },
        signed_at: '2026-03-16T11:00:00.000Z',
      },
      {
        id: 's-2',
        user_id: 'p-pin',
        type: 'hmac',
        signature_data: 'd'.repeat(64),
        signature_hash: 'd'.repeat(64),
        user: { nome: 'Bruno PIN', funcao: 'Mecânico' },
        signed_at: '2026-03-16T11:05:00.000Z',
      },
      {
        id: 's-3',
        user_id: 'p-ack',
        type: 'acknowledgement',
        signature_data: null,
        user: { nome: 'Carla Aceite', funcao: 'Técnica' },
        signed_at: '2026-03-16T11:10:00.000Z',
      },
      {
        id: 's-4',
        user_id: 'p-lgpd',
        type: 'drawn',
        signature_data: null,
        user: { nome: 'Titular excluído (LGPD)', funcao: 'Auxiliar' },
        signed_at: '2026-03-16T11:15:00.000Z',
      },
      {
        id: 's-fac',
        user_id: 'fac-1',
        type: 'hmac',
        signature_data: 'e'.repeat(64),
        signature_hash: 'e'.repeat(64),
        user: { nome: 'Eng. Facilitador Externo', funcao: 'Engenheiro SST' },
        signed_at: '2026-03-16T11:20:00.000Z',
      },
    ];

    await drawDdsBlueprint(
      ctx,
      spyAutoTable,
      dds,
      signatures,
      [],
      'DDS-2026-0002',
      'https://app.sgsseguranca.invalid/validar/DDS-2026-0002?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    );

    const attendanceTable = tableCalls.find(
      (call) =>
        Array.isArray(call.head?.[0]) && call.head[0].includes('Assinatura'),
    );
    expect(attendanceTable).toBeDefined();
    expect(attendanceTable?.head?.[0]).toEqual([
      '#',
      'Nome',
      'Função',
      'Assinatura',
      'Data e hora',
    ]);
    const widths = Object.values(attendanceTable?.columnStyles ?? {}).map(
      (s) => s.cellWidth ?? 0,
    );
    expect(widths).toEqual([10, 64, 44, 34, 28]);
    expect(attendanceTable?.styles?.minCellHeight).toBeGreaterThanOrEqual(8.6);
    expect(attendanceTable?.styles?.valign).toBe('middle');

    expect(attendanceTable?.body).toEqual([
      [1, 'Ana Desenho', 'Eletricista', '', '16/03/2026 08:00'],
      [2, 'Bruno PIN', 'Mecânico', 'PIN confirmado', '16/03/2026 08:05'],
      [3, 'Carla Aceite', 'Técnica', 'Aceite eletrônico', '16/03/2026 08:10'],
      [
        4,
        'Titular excluído (LGPD)',
        'Auxiliar',
        'Assinatura registrada',
        '16/03/2026 08:15',
      ],
      [5, 'Diego Sem Assinatura', 'Montador', 'Não assinou', '-'],
    ]);

    const sigImages = images.filter(
      (img) => !(Math.abs(img.w - 23) < 0.5 && Math.abs(img.h - 23) < 0.5),
    );
    expect(sigImages.length).toBe(1);
    const sigImg = sigImages[0];
    expect(sigImg.w).toBeLessThanOrEqual(28.01);
    expect(sigImg.h).toBeLessThanOrEqual(7.01);
    expect(sigImg.w / sigImg.h).toBeCloseTo(5, 1);

    const notSignedDraw = texts.find((t) => t.text.includes('Não assinou'));
    expect(notSignedDraw).toBeDefined();
    // jsPDF serializa [185, 28, 28] como #b81c1c (arredondamento de 3 casas decimais)
    expect(notSignedDraw?.color.toLowerCase()).toBe('#b81c1c');

    const allText = texts.map((t) => t.text).join('\n');
    expect(allText).toContain('LISTA DE PRESENÇA (5)');
    expect(allText).toContain('RESPONSABILIDADES E ASSINATURAS');
    expect(allText).toContain('FACILITADOR');
    expect(allText).toContain('Eng. Facilitador Externo');
    expect(texts.filter((t) => t.text.includes('Ana Desenho')).length).toBe(1);
    expect(texts.filter((t) => t.text.includes('Bruno PIN')).length).toBe(1);
  });

  it('3.3: quando ninguém assinou, Lista de presença exibe apenas #, Nome e Função', async () => {
    const { doc, tableCalls, spyAutoTable } = createTestDoc();
    const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);

    const dds: DdsPdfSource = {
      id: 'dds-3',
      tema: 'DDS rascunho',
      conteudo: 'Conteúdo inicial.',
      data: '2026-03-16',
      status: 'rascunho',
      company_id: 'company-1',
      site_id: 'site-1',
      facilitador_id: 'fac-1',
      company: { razao_social: 'Empresa Sintética Ltda' },
      site: { nome: 'Obra Sul' },
      facilitador: { nome: 'Facilitador' },
      participants: [
        { id: 'p-1', nome: 'Participante 1', funcao: 'Operador' },
        { id: 'p-2', nome: 'Participante 2', funcao: 'Técnico' },
      ],
    };

    await drawDdsBlueprint(ctx, spyAutoTable, dds, [], [], 'DDS-2026-0003', '');

    const attendanceTable = tableCalls.find(
      (call) => Array.isArray(call.head?.[0]) && call.head[0][0] === '#',
    );
    expect(attendanceTable?.head?.[0]).toEqual(['#', 'Nome', 'Função']);
    expect(attendanceTable?.body).toEqual([
      [1, 'Participante 1', 'Operador'],
      [2, 'Participante 2', 'Técnico'],
    ]);
  });

  it('8.2: DDS com equipe grande (25 pessoas, nome/função longos, 2 aprovações) cabe em 2 páginas', async () => {
    const { doc, spyAutoTable } = createTestDoc();
    const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);
    const layout = resolveStandardPdfLayout(ctx);

    const participants = Array.from({ length: 25 }, (_, i) => ({
      id: `p-${i + 1}`,
      nome:
        i === 0
          ? 'Alexsandro Maximiliano Figueiredo de Albuquerque Cavalcanti Junior'
          : `Colaborador Sintético ${String(i + 1).padStart(2, '0')}`,
      funcao:
        i === 0
          ? 'Técnico Especialista em Manutenção Elétrica de Subestações Industriais'
          : 'Eletricista Industrial',
    }));

    const signatures: DdsPdfSignatureInput[] = participants
      .slice(0, 22)
      .map((p, idx) => ({
        id: `sig-${idx + 1}`,
        user_id: p.id,
        type:
          idx % 3 === 0 ? 'hmac' : idx % 3 === 1 ? 'drawn' : 'acknowledgement',
        signature_data:
          idx % 3 === 0
            ? 'f'.repeat(64)
            : idx % 3 === 1
              ? WIDE_SIGNATURE_PNG
              : null,
        signature_hash: idx % 3 === 0 ? 'f'.repeat(64) : null,
        user: { nome: p.nome, funcao: p.funcao },
        signed_at: '2026-03-16T11:00:00.000Z',
      }));

    const dds: DdsPdfSource = {
      id: 'dds-large',
      tema: 'Bloqueio de energias perigosas e trabalho em equipe de grande porte',
      conteudo:
        'Revisão das etapas de bloqueio, etiquetagem, teste de energia zero e conferência coletiva de EPIs.',
      data: '2026-03-16',
      status: 'auditado',
      company_id: 'company-1',
      site_id: 'site-1',
      facilitador_id: 'fac-1',
      company: {
        razao_social: 'Empresa Sintética Ltda',
        cnpj: '12.345.678/0001-90',
      },
      site: { nome: 'Unidade Industrial Norte' },
      facilitador: { nome: 'Eng. Facilitador' },
      participants,
      approval_flow: buildApprovalFlow(),
    };

    const headerOptions = {
      title: 'DIÁLOGO DIÁRIO DE SEGURANÇA',
      code: 'DDS-2026-LARGE',
      isDocumentNumber: false,
      date: formatBrDate('2026-03-16'),
      dateLabel: 'Data',
      status: 'Auditado',
      version: '1',
      companyName: 'Empresa Sintética Ltda',
      margin: layout.margin,
      contentWidth: layout.contentWidth,
      variant: 'pt' as const,
    };
    ctx.y = applyStandardInstitutionalHeader(ctx, headerOptions);

    await drawDdsBlueprint(
      ctx,
      spyAutoTable,
      dds,
      signatures,
      [],
      'DDS-2026-LARGE',
      'https://app.sgsseguranca.invalid/validar/DDS-2026-LARGE?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    );
    applyStandardHeadersAndFooters(ctx, headerOptions, {
      code: 'DDS-2026-LARGE',
      generatedAt: '16/03/2026 09:00',
      skipHeader: true,
    });

    expect(doc.getNumberOfPages()).toBe(2);
  });

  it('traduz códigos de perfil aprovador (SUPER_ADMIN) no fluxo do DDS', async () => {
    const { doc, spyAutoTable, tableCalls } = createTestDoc();
    const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);
    const flow = buildApprovalFlow();
    flow.steps[0] = {
      ...flow.steps[0],
      approver_role: 'SUPER_ADMIN',
    };

    const dds: DdsPdfSource = {
      id: 'dds-role',
      tema: 'DDS Perfil',
      conteudo: 'Conteúdo',
      data: '2026-03-16T08:00:00.000Z',
      status: 'auditado',
      company_id: 'company-1',
      site_id: 'site-1',
      facilitador_id: 'fac-1',
      company: { razao_social: 'Empresa Teste' },
      site: { nome: 'Obra Centro' },
      facilitador: { nome: 'Maria' },
      participants: [],
      approval_flow: flow,
    };

    await drawDdsBlueprint(ctx, spyAutoTable, dds, [], [], 'DDS-ROLE', '');

    const approvalTable = tableCalls.find(
      (call) =>
        Array.isArray(call.head?.[0]) && call.head[0].includes('Perfil'),
    );
    expect(approvalTable?.body?.[0]?.[1]).toBe('Super Administrador');
  });

  it('golden: gera PDFs auditáveis com 5, 30, 100 e 300 participantes sintéticos', async () => {
    for (const participantCount of [5, 30, 100, 300]) {
      const participants = Array.from(
        { length: participantCount },
        (_, index) => ({
          id: `synthetic-user-${String(index + 1).padStart(3, '0')}`,
          nome: `Participante sintético ${String(index + 1).padStart(3, '0')}`,
          funcao: index % 2 === 0 ? 'Operador' : 'Supervisor',
        }),
      );
      const signatures: DdsPdfSignatureInput[] = participants.map(
        (participant, index) => ({
          id: `synthetic-signature-${String(index + 1).padStart(3, '0')}`,
          user_id: participant.id,
          user: { nome: participant.nome, funcao: participant.funcao },
          signature_data: 'synthetic-signature-evidence',
          type: 'digital',
          signed_at: '2026-08-16T12:00:00.000Z',
          created_at: '2026-08-16T12:00:00.000Z',
        }),
      );
      const dds: DdsPdfSource = {
        id: `synthetic-dds-${participantCount}-2026-08-16`,
        tema: 'Prevenção de quedas, bloqueio e comunicação de riscos',
        conteudo:
          'Fixture sintética para validar paginação, assinatura, governança e legibilidade do PDF.',
        data: '2026-08-16',
        status: 'auditado',
        company_id: '00000000-0000-4000-8000-000000000001',
        site_id: '00000000-0000-4000-8000-000000000002',
        facilitador_id: 'synthetic-facilitator',
        participants,
        participant_count: participants.length,
        document_code: `DDS-2026-08-16-${participantCount}`,
        final_pdf_hash_sha256: 'a'.repeat(64),
        pdf_generated_at: '2026-08-16T12:10:00.000Z',
        site: { nome: 'Obra sintética de testes' },
        facilitador: { nome: 'Facilitador sintético' },
        company: { razao_social: 'SGS Loadtest Synthetic' },
      };

      const { buffer, filename } = await generateOfficialDdsPdf(
        dds,
        signatures,
        [],
        {
          code: dds.document_code ?? undefined,
          validationUrl: `https://app.sgsseguranca.invalid/validar/${dds.document_code}?token=synthetic-token`,
          isDraft: false,
          generatedAt: '2026-08-16T12:10:00.000Z',
        },
      );

      expect(filename).toMatch(/^DDS_.*\.pdf$/);
      expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(buffer.length).toBeGreaterThan(5_000);
    }
  }, 120_000);

  it('rascunho desenha marca d’água RASCUNHO sem QR e final exige validationUrl', async () => {
    const texts: string[] = [];
    const { buffer } = await generateOfficialDdsPdf(
      {
        id: 'dds-draft',
        tema: 'DDS em rascunho',
        conteudo: 'Texto inicial.',
        data: '2026-08-16',
        status: 'rascunho',
        company: { razao_social: 'Empresa Sintética' },
        site: { nome: 'Obra A' },
        facilitador: { nome: 'Facilitador' },
        participants: [],
      },
      [],
      [],
      {
        code: 'DDS-2026-DRAFT',
        isDraft: true,
        generatedAt: '2026-08-16T12:00:00.000Z',
        onDocCreated: (doc) => {
          const orig = doc.text.bind(doc) as (...args: unknown[]) => jsPDF;
          doc.text = ((...args: unknown[]) => {
            const text = args[0] as string | string[];
            texts.push(Array.isArray(text) ? text.join(' ') : String(text));
            return orig(...args);
          }) as jsPDF['text'];
        },
      },
    );

    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(texts.some((t) => t.includes('RASCUNHO'))).toBe(true);
    expect(texts.some((t) => t.includes('NÃO É DOCUMENTO OFICIAL'))).toBe(true);

    await expect(
      generateOfficialDdsPdf(
        { id: 'dds-final', tema: 'Final', status: 'auditado' },
        [],
        [],
        { isDraft: false, validationUrl: '' },
      ),
    ).rejects.toThrow(/URL de validação pública obrigatória/i);
  });

  it('Onda C1 Variante B — DDS: renderiza 100% da fixture, sem reticências, código consistente e URL legível dentro da caixa', async () => {
    type RecordedDraw = {
      lines: string[];
      x: number;
      y: number;
      fontSize: number;
    };
    const draws: RecordedDraw[] = [];
    let recordedDoc: jsPDF | null = null;

    const code = 'DDS-2026-C1-AAAA-BBBB-CCCC';
    const url = `https://sgsseguranca.example.com/validar/${code}?module=dds`;
    const dds: DdsPdfSource = {
      id: 'dds-c1-001',
      tema: 'Bloqueio LOTO e trabalho em altura >= 2m -> verificação ✓',
      conteudo:
        'Conferência de linha de vida e bloqueio elétrico antes do turno.',
      data: '2026-06-10',
      status: 'auditado',
      company_id: 'comp-1',
      site_id: 'site-1',
      facilitador_id: 'user-1',
      version: 2,
      company: {
        razao_social:
          'INDUSTRIA SINTETICA ALPHA LTDA · CNPJ 12.345.678/0001-90',
        cnpj: '12.345.678/0001-90',
      },
      site: { nome: 'Unidade Sintética Norte' },
      facilitador: { nome: 'Eng. Marina Alves' },
      participants: [
        { id: 'p1', nome: 'Carlos Eduardo Silva', funcao: 'Eletricista' },
        { id: 'p2', nome: 'Fernanda Costa', funcao: 'Técnica de Campo' },
      ],
      final_pdf_hash_sha256: 'a'.repeat(64),
      pdf_generated_at: '2026-06-10T10:00:00.000Z',
    };
    const sigs: DdsPdfSignatureInput[] = [
      {
        user_id: 'p1',
        type: 'digital',
        signature_data: null,
        user: { nome: 'Carlos Eduardo Silva', funcao: 'Eletricista' },
        signed_at: '2026-06-10T08:15:00.000Z',
      },
    ];

    await generateOfficialDdsPdf(dds, sigs, [], {
      code,
      validationUrl: url,
      finalPdfHash: 'a'.repeat(64),
      generatedAt: '2026-06-10T10:00:00.000Z',
      onDocCreated: (doc) => {
        recordedDoc = doc;
        const origText = doc.text.bind(doc) as (...args: unknown[]) => jsPDF;
        doc.text = ((...args: unknown[]) => {
          const text = args[0] as string | string[];
          const x = Number(args[1] ?? 0);
          const y = Number(args[2] ?? 0);
          const lines = Array.isArray(text) ? text.map(String) : [String(text)];
          draws.push({
            lines,
            x,
            y,
            fontSize: doc.getFontSize(),
          });
          return origText(...args);
        }) as jsPDF['text'];
      },
    });

    expect(recordedDoc).not.toBeNull();
    const doc = recordedDoc!;
    const layout = resolveStandardPdfLayout(
      createStandardPdfContext(doc, PT_PDF_LAYOUT),
    );
    const boxRightEdge = layout.margin + layout.contentWidth;

    const text = draws
      .flatMap((d) => d.lines)
      .join(' ')
      .replace(/\s+/g, ' ');
    expect(text).toContain(`Código: ${code}`);
    expect(text).not.toContain(`Nº ${code}`);
    expect(text).toContain('INDUSTRIA SINTETICA ALPHA LTDA');
    expect(text).not.toContain('INDUSTRIA SINTETICA ALPHA LTDA · CNPJ');
    expect(text).toContain('Eng. Marina Alves');
    expect(text).toContain('Carlos Eduardo Silva');
    expect(text).toContain('Fernanda Costa');
    expect(text.replace(/\s+/g, '')).toContain('a'.repeat(64));
    expect(text).not.toContain('...');
    expect(text).not.toContain('…');

    expect(text).toContain(code);
    const compactUrl = url.replace(/\s+/g, '');
    expect(text.replace(/\s+/g, '')).toContain(compactUrl);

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
  });
});
