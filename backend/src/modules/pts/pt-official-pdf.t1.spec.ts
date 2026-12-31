import { jsPDF } from 'jspdf';
import {
  generateOfficialPtPdf,
  type PtPdfSignatureInput,
  type PtPdfSource,
} from './pt-official-pdf';

function createSyntheticPtFixture(
  overrides: Partial<PtPdfSource> = {},
): PtPdfSource {
  return {
    id: 'pt-pilot-t1-001',
    numero: 'PT-PILOT-T1-2026',
    titulo: 'Manutenção de rede aérea em altura ≥ 6m',
    descricao:
      'Troca de isoladores e verificação de linha de vida com bloqueio elétrico → conferência final ✓.',
    data_hora_inicio: '2026-04-10T08:00:00.000Z',
    data_hora_fim: '2026-04-10T17:00:00.000Z',
    status: 'Encerrada',
    company_id: 'company-pilot-1',
    site_id: 'site-pilot-1',
    responsavel_id: 'user-resp-1',
    apr_id: 'apr-pilot-1',
    apr: { numero: 'APR-2026-099' },
    company: {
      razao_social: 'EMPRESA SINTÉTICA LTDA',
      cnpj: '12.345.678/0001-90',
    },
    site: { nome: 'Unidade Industrial Sintética Norte' },
    responsavel: { nome: 'Eng. Carlos Alberto Pereira' },
    executantes: [
      {
        id: 'exec-1',
        nome: 'Marcos Vinícius Lima',
        funcao: 'Eletricista de Alta Tensão',
      },
      {
        id: 'exec-2',
        nome: 'Rafael Souza Costa',
        funcao: 'Montador Industrial',
      },
    ],
    trabalho_altura: true,
    espaco_confinado: false,
    trabalho_quente: false,
    eletricidade: true,
    escavacao: false,
    initial_risk: 'HIGH',
    residual_risk: 'LOW',
    probability: 3,
    severity: 4,
    exposure: 2,
    control_evidence: true,
    control_description:
      'Isolamento físico da área e bloqueio LOTO conferido ⚠️.',
    contato_emergencia: 'Brigada interna — ramal 1930',
    ponto_encontro: 'Portaria Principal — Pátio Sul',
    vigia_nome: 'Lucas Henrique Dias',
    epis_obrigatorios: ['Cinto paraquedista', 'Detector multigás'],
    plano_resgate:
      'Tripé de resgate com guincho manual e equipe treinada NR-33.',
    analise_risco_rapida_checklist: [
      {
        pergunta: 'Área isolada e sinalizada?',
        secao: 'basica',
        resposta: 'Sim',
      },
    ],
    analise_risco_rapida_observacoes: 'Monitoramento contínuo O2 ≤ 23.5%.',
    recomendacoes_gerais_checklist: [
      {
        id: 'rec-1',
        pergunta: 'Todos os EPIs inspecionados?',
        resposta: 'Sim',
        justificativa: 'Conferido antes do turno',
      },
    ],
    trabalho_altura_checklist: [
      {
        id: 'alt-1',
        pergunta: 'Ponto de ancoragem certificado?',
        resposta: 'Sim',
        justificativa: 'Laudo válido até 2027',
      },
    ],
    trabalho_eletrico_checklist: [
      {
        id: 'ele-1',
        pergunta: 'Desenergização e aterramento temporário?',
        resposta: 'Sim',
      },
    ],
    trabalho_espaco_confinado_checklist: [
      {
        id: 'ec-1',
        pergunta: 'Monitoramento contínuo ativo?',
        resposta: 'Sim',
      },
    ],
    medicoes_atmosfericas: [
      {
        id: 'med-1',
        tipo: 'inicial',
        hora: '08:15',
        oxigenio: 20.9,
        inflamaveis_lel: 0,
        co: 1,
        h2s: 0,
        instrumento: 'Detector MX6-PILOT',
        calibracao_valida_ate: '2027-06-01',
        responsavel: 'Téc. Segurança Pilot',
      },
    ],
    encerrado_por: { nome: 'Eng. Carlos Alberto Pereira' },
    data_hora_real_fim: '2026-04-10T16:45:00.000Z',
    condicao_area_encerramento:
      'Área limpa, desenergização revertida e liberada.',
    observacoes_encerramento: 'Atividade concluída sem desvios.',
    auditado_por_id: 'auditor-1',
    auditado_por: { nome: 'Auditora Helena Gomes' },
    data_auditoria: '2026-04-10',
    resultado_auditoria: 'Conforme',
    notas_auditoria: 'Documentação e sinalização atendem procedimento.',
    ...overrides,
  };
}

function createSyntheticSignatures(): PtPdfSignatureInput[] {
  return [
    {
      id: 'sig-resp',
      user_id: 'user-resp-1',
      type: 'drawn',
      signature_data:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      signed_at: '2026-04-10T07:50:00.000Z',
      user: { nome: 'Eng. Carlos Alberto Pereira', funcao: 'Responsável' },
    },
  ];
}

async function renderPtAndCollectText(
  pt: PtPdfSource,
  signatures: PtPdfSignatureInput[],
  validationUrl: string,
  draft: boolean,
): Promise<{ text: string; pages: number }> {
  const drawnChunks: string[] = [];
  let pageCount = 0;

  await generateOfficialPtPdf(pt, signatures, {
    code: String(pt.numero),
    validationCode: String(pt.numero),
    validationUrl,
    isDraft: draft,
    logoDataUrl: null,
    generatedAt: '2026-04-10T17:05:00.000Z',
    onDocCreated: (doc: jsPDF) => {
      const baseText = doc.text.bind(doc) as (
        text: string | string[],
        x: number,
        y: number,
        options?: unknown,
        transform?: unknown,
      ) => jsPDF;
      doc.text = ((
        text: string | string[],
        x: number,
        y: number,
        options?: unknown,
        transform?: unknown,
      ) => {
        const items = Array.isArray(text) ? text : [String(text)];
        drawnChunks.push(...items.map((item) => String(item)));
        return baseText(text, x, y, options, transform);
      }) as jsPDF['text'];

      const originalOutput = doc.output.bind(doc) as (
        ...args: Parameters<jsPDF['output']>
      ) => ReturnType<jsPDF['output']>;
      doc.output = ((...args: Parameters<jsPDF['output']>) => {
        pageCount = doc.getNumberOfPages();
        return originalOutput(...args);
      }) as jsPDF['output'];
    },
  });

  return {
    text: drawnChunks.join(' ').replace(/\s+/g, ' ').trim(),
    pages: pageCount,
  };
}

describe('T1 & T5 PT Pilot Fidelity (server generator)', () => {
  it('preserva todos os valores da fixture sintética, URL completa de verificação e aplica fallback WinAnsi sem mutar a entrada', async () => {
    const pt = createSyntheticPtFixture();
    const originalSnapshot = JSON.stringify(pt);
    const signatures = createSyntheticSignatures();
    const validationUrl =
      'https://app.sgs.example/validar/PT-PILOT-T1-2026?token=AAAA-BBBB-CCCC-DDDD';

    const { text, pages } = await renderPtAndCollectText(
      pt,
      signatures,
      validationUrl,
      false,
    );

    expect(pages).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(pt)).toBe(originalSnapshot);

    const expectedValues = [
      'PERMISSÃO DE TRABALHO',
      'EMPRESA SINTÉTICA LTDA',
      '12.345.678/0001-90',
      'PT-PILOT-T1-2026',
      'Manutenção de rede aérea em altura >= 6m',
      'conferência final OK.',
      'Unidade Industrial Sintética Norte',
      'Eng. Carlos Alberto Pereira',
      'APR-2026-099',
      'Marcos Vinícius Lima',
      'Eletricista de Alta Tensão',
      'Rafael Souza Costa',
      'Montador Industrial',
      'Isolamento físico da área e bloqueio LOTO conferido ?.',
      'Brigada interna - ramal 1930',
      'Portaria Principal - Pátio Sul',
      'Lucas Henrique Dias',
      'Tripé de resgate com guincho manual e equipe treinada NR-33.',
      'Monitoramento contínuo O2 <= 23.5%.',
      'Ponto de ancoragem certificado?',
      'Laudo válido até 2027',
      'Área limpa, desenergização revertida e liberada.',
      'Atividade concluída sem desvios.',
      'Emitido pelo SGS',
      'Página 1 de',
    ];

    for (const value of expectedValues) {
      expect(text).toContain(value);
    }

    const compactText = text.replace(/\s+/g, '');
    expect(compactText).toContain(validationUrl);
  });

  it('renderiza PET NR-33 completa com título PET, equipes, medições inicial/durante, prorrogação e motivo de encerramento', async () => {
    const pet = createSyntheticPtFixture({
      espaco_confinado: true,
      identificacao_espaco_confinado: 'Tanque TQ-07 Subterrâneo',
      objetivo_entrada: 'Inspeção de revestimento interno e válvulas',
      data_hora_inicio: '2026-04-10T12:00:00.000Z',
      data_hora_fim: '2026-04-10T20:00:00.000Z',
      aprovado_por_id: 'user-resp-1',
      aprovado_por: { nome: 'Eng. Carlos Alberto Pereira' },
      aprovado_em: '2026-04-10T11:50:00.000Z',
      motivo_encerramento: 'Atividades concluídas',
      supervisores_entrada: [
        {
          id: 'user-resp-1',
          nome: 'Eng. Carlos Alberto Pereira',
          funcao: 'Engenheiro de Segurança do Trabalho',
        },
      ],
      vigias: [
        {
          id: 'vig-1',
          nome: 'Lucas Henrique Dias',
          funcao: 'Técnico em Segurança',
        },
      ],
      medicoes_atmosfericas: [
        {
          id: 'med-1',
          tipo: 'inicial',
          hora: '08:40',
          registrado_em: '2026-04-10T11:40:00.000Z',
          oxigenio: 20.9,
          inflamaveis_lel: 0,
          co: 1,
          h2s: 0,
          instrumento: 'Detector MX6-PILOT',
          calibracao_valida_ate: '2027-06-01',
          medido_por_id: 'user-resp-1',
          responsavel: 'Eng. Carlos Alberto Pereira',
        },
        {
          id: 'med-2',
          tipo: 'durante',
          hora: '15:30',
          registrado_em: '2026-04-10T18:30:00.000Z',
          oxigenio: 20.8,
          inflamaveis_lel: 0,
          co: 0,
          h2s: 0,
          instrumento: 'Detector MX6-PILOT',
          calibracao_valida_ate: '2027-06-01',
          medido_por_id: 'user-resp-1',
          responsavel: 'Eng. Carlos Alberto Pereira',
        },
      ],
      prorrogacoes: [
        {
          id: 'pror-1',
          prorrogado_por_id: 'user-resp-1',
          prorrogado_por: {
            nome: 'Eng. Carlos Alberto Pereira',
            funcao: 'Engenheiro de Segurança do Trabalho',
          },
          data_hora_fim_anterior: '2026-04-10T20:00:00.000Z',
          nova_data_hora_fim: '2026-04-10T22:00:00.000Z',
          mesmas_atividades_e_riscos: true,
          intervalos_parada_retomada: 'Intervalo 12h-13h com saída da equipe',
          mesmos_trabalhadores_vigias_supervisores: true,
          continuidade_e_substituicoes: 'Sem substituições na equipe nominal',
          monitoramento_continuo_atmosfera: true,
          presenca_continua_vigia: true,
          medidas_prevencao_reavaliadas: true,
          leitura_id: 'med-2',
          created_at: '2026-04-10T18:30:00.000Z',
        },
      ],
      acessos: [
        {
          id: 'acc-t1-1',
          pt_id: 'pt-t1-1',
          tipo: 'entrada',
          executante_id: 'user-exec-1',
          executante: {
            id: 'user-exec-1',
            nome: 'João Carlos Almeida',
            funcao: 'Caldeireiro',
          },
          registrado_por_id: 'vig-1',
          registrado_por: {
            id: 'vig-1',
            nome: 'Lucas Henrique Dias',
            funcao: 'Técnico em Segurança',
          },
          observacao: 'Entrada inicial verificada',
          registrado_em: '2026-04-10T12:05:00.000Z',
        },
        {
          id: 'acc-t1-2',
          pt_id: 'pt-t1-1',
          tipo: 'parada',
          motivo: 'Intervalo 12h-13h',
          registrado_por_id: 'vig-1',
          registrado_por: {
            id: 'vig-1',
            nome: 'Lucas Henrique Dias',
            funcao: 'Técnico em Segurança',
          },
          registrado_em: '2026-04-10T15:00:00.000Z',
        },
        {
          id: 'acc-t1-3',
          pt_id: 'pt-t1-1',
          tipo: 'retomada',
          observacao: 'Reavaliação concluída',
          registrado_por_id: 'user-resp-1',
          registrado_por: {
            id: 'user-resp-1',
            nome: 'Eng. Carlos Alberto Pereira',
            funcao: 'Engenheiro de Segurança do Trabalho',
          },
          registrado_em: '2026-04-10T16:00:00.000Z',
        },
        {
          id: 'acc-t1-4',
          pt_id: 'pt-t1-1',
          tipo: 'saida',
          executante_id: 'user-exec-1',
          executante: {
            id: 'user-exec-1',
            nome: 'João Carlos Almeida',
            funcao: 'Caldeireiro',
          },
          registrado_por_id: 'vig-1',
          registrado_por: {
            id: 'vig-1',
            nome: 'Lucas Henrique Dias',
            funcao: 'Técnico em Segurança',
          },
          observacao: 'Saída final antes do encerramento',
          registrado_em: '2026-04-10T21:40:00.000Z',
        },
      ],
    });
    const signatures: PtPdfSignatureInput[] = [
      ...createSyntheticSignatures(),
      {
        id: 'sig-vigia',
        user_id: 'vig-1',
        type: 'drawn',
        signature_data:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        signed_at: '2026-04-10T11:45:00.000Z',
        user: { nome: 'Lucas Henrique Dias', funcao: 'Técnico em Segurança' },
      },
    ];
    const validationUrl =
      'https://app.sgs.example/validar/PT-PILOT-T1-2026?token=PET-TOKEN-NR33';

    const { text } = await renderPtAndCollectText(
      pet,
      signatures,
      validationUrl,
      false,
    );

    for (const expected of [
      'PERMISSÃO DE ENTRADA E TRABALHO (PET)',
      'Emissão: 10/04/2026 08:50',
      'Tanque TQ-07 Subterrâneo',
      'Inspeção de revestimento interno e válvulas',
      'SUPERVISORES DE ENTRADA (1)',
      'VIGIAS DESIGNADOS (1)',
      'Lucas Henrique Dias',
      'Detector MX6-PILOT',
      '10/04/2026 08:40',
      '20,9',
      'O2 de 19,5% a 23,0%',
      'inflamáveis abaixo de 10% do LIE',
      'PRORROGAÇÕES DA PET (NR-33 ITEM 33.5.12.1)',
      'de 10/04/2026 17:00 até 10/04/2026 19:00',
      'Intervalo 12h-13h com saída da equipe',
      'APROVADO POR',
      'Eng. Carlos Alberto Pereira',
      'CONTROLE DE ENTRADAS E SAÍDAS (NR-33)',
      'RESUMO DE FECHAMENTO DE ACESSOS (NR-33)',
      'Contagem final no espaço confinado: 0 trabalhadores',
      'MOTIVO DO ENCERRAMENTO (NR-33)',
      'Atividades concluídas',
      'Confira esta PET pelo QR Code ou pelo link.',
    ]) {
      expect(text).toContain(expected);
    }

    expect(text).not.toContain('VIGIA NR-33');
    expect(text).not.toContain('APROVADO POR (ID)');
    expect(text).not.toContain('user-resp-1');
    expect(text).not.toContain('med-2');
    expect(text).not.toContain('<= 39 ppm');

    const { text: draftPetText } = await renderPtAndCollectText(
      {
        ...pet,
        status: 'Pendente',
        aprovado_em: undefined,
        aprovado_por: undefined,
        aprovado_por_id: undefined,
      },
      [],
      validationUrl,
      true,
    );
    expect(draftPetText).toContain('PERMISSÃO DE ENTRADA E TRABALHO (PET)');
    expect(draftPetText).toContain('RASCUNHO');
  });

  it('renderiza marca d agua RASCUNHO e rodape nao oficial no modo rascunho sem URL nem QR', async () => {
    const pt = createSyntheticPtFixture();
    const { text } = await renderPtAndCollectText(
      { ...pt, status: 'Pendente' },
      [],
      'https://app.sgs.example/validar/PT-PILOT-T1-2026?token=SHOULD-NOT-APPEAR',
      true,
    );

    expect(text).toContain('RASCUNHO');
    expect(text).toContain('PT-PILOT-T1-2026');
    expect(text).toContain('EMPRESA SINTÉTICA LTDA');
    expect(text).toContain(
      'Rascunho, sem validade como documento oficial. O QR Code de verificação é gerado na emissão oficial.',
    );
    expect(text).toContain('Prévia - documento não oficial');
    expect(text).not.toContain('SHOULD-NOT-APPEAR');
    expect(text).not.toContain('Status: Documento final válido');
  });
});
