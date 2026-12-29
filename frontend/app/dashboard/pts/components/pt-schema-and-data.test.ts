import { PT_CHECKLIST_CATALOG } from '@/lib/pt-checklist-rules';
import {
  confinadoQuestions,
  eletricoQuestions,
  escavacaoQuestions,
  formatLocalDateTimeInput,
  initialChecklists,
  ptSchema,
  recomendacoesQuestions,
} from './pt-schema-and-data';

describe('pt checklist definitions', () => {
  it('keeps the general recommendations operational and explicit', () => {
    expect(recomendacoesQuestions.map((item) => item.id)).toEqual([
      'direito_recusa_risco_grave',
      'alteracao_invalida_pt',
      'pt_documentos_disponiveis',
      'somente_pessoas_autorizadas',
    ]);
  });

  it('includes critical electrical, confined-space and excavation checks aligned with the latest review', () => {
    expect(eletricoQuestions.some((item) => item.id === 'profissionais_autorizados_nr10')).toBe(
      true,
    );
    expect(confinadoQuestions.some((item) => item.id === 'entrada_sinalizada_controlada')).toBe(
      true,
    );
    expect(escavacaoQuestions.some((item) => item.id === 'responsavel_tecnico_escavacao')).toBe(
      true,
    );
    expect(escavacaoQuestions.find((item) => item.id === 'escoramento_nr18')?.pergunta).toContain(
      '1,25m',
    );
  });
});

describe('ptSchema — campos normativos NR-33/NR-35', () => {
  const buildValidBase = () => ({
    numero: 'PT-001',
    titulo: 'Atividade de manutenção',
    descricao: '',
    status: 'Pendente' as const,
    data_hora_inicio: '2026-06-16T08:00',
    data_hora_fim: '2026-06-16T18:00',
    company_id: 'company-1',
    site_id: 'site-1',
    apr_id: '',
    responsavel_id: 'user-1',
    trabalho_altura: false,
    espaco_confinado: false,
    trabalho_quente: false,
    eletricidade: false,
    escavacao: false,
    ...initialChecklists,
    analise_risco_rapida_checklist: initialChecklists.analise_risco_rapida_checklist.map(
      (item) => ({
        ...item,
        resposta:
          item.id === 'condicao_incomum_detectada' || item.id === 'outra_autorizacao_especifica'
            ? ('Não' as const)
            : ('Sim' as const),
      }),
    ),
    recomendacoes_gerais_checklist: initialChecklists.recomendacoes_gerais_checklist.map(
      (item) => ({
        ...item,
        resposta: 'Ciente' as const,
      }),
    ),
    executantes: ['user-1'],
    analise_risco_rapida_observacoes: '',
  });

  it('aceita PT sem espaço confinado mesmo sem campos de emergência', () => {
    const result = ptSchema.safeParse(buildValidBase());
    expect(result.success).toBe(true);
  });

  it('exige identificação, objetivo, emergência, supervisor de entrada e vigia na PET (NR-33)', () => {
    const result = ptSchema.safeParse({
      ...buildValidBase(),
      espaco_confinado: true,
      trabalho_espaco_confinado_checklist:
        initialChecklists.trabalho_espaco_confinado_checklist.map((item) => ({
          ...item,
          resposta: 'Sim' as const,
        })),
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join('.'));
      expect(paths).toContain('identificacao_espaco_confinado');
      expect(paths).toContain('objetivo_entrada');
      expect(paths).toContain('contato_emergencia');
      expect(paths).toContain('plano_resgate');
      expect(paths).toContain('supervisores_entrada');
      expect(paths).toContain('vigias');
    }
  });

  it('aceita PET com identificação, objetivo, supervisor, vigia distinto do executante e recusa vigia acumular função', () => {
    const checklistOk =
      initialChecklists.trabalho_espaco_confinado_checklist.map((item) => {
        const def = PT_CHECKLIST_CATALOG.trabalho_espaco_confinado_checklist.find(
          (q) => q.id === item.id,
        );
        const resposta =
          item.id === 'espaco_vaporizado_ocorreu'
            ? 'Não'
            : def?.dependsOn
              ? 'Não aplicável'
              : def?.kind === 'hazard'
                ? 'Não'
                : 'Sim';
        return {
          ...item,
          resposta: resposta as 'Sim' | 'Não' | 'Não aplicável',
          ...(def?.dependsOn ? { justificativa: 'Não aplicável' } : {}),
        };
      });

    const okResult = ptSchema.safeParse({
      ...buildValidBase(),
      data_hora_inicio: '2026-06-16T08:00',
      data_hora_fim: '2026-06-16T16:00',
      espaco_confinado: true,
      identificacao_espaco_confinado: 'Tanque TQ-01',
      objetivo_entrada: 'Inspeção interna',
      trabalho_espaco_confinado_checklist: checklistOk,
      contato_emergencia: 'Brigada (11) 99999-0000',
      plano_resgate: 'Equipe própria com tripé e guincho.',
      supervisores_entrada: ['sup-1'],
      vigias: ['vig-1'],
      executantes: ['user-1'],
    });
    expect(okResult.success).toBe(true);

    const overlapResult = ptSchema.safeParse({
      ...buildValidBase(),
      data_hora_inicio: '2026-06-16T08:00',
      data_hora_fim: '2026-06-16T16:00',
      espaco_confinado: true,
      identificacao_espaco_confinado: 'Tanque TQ-01',
      objetivo_entrada: 'Inspeção interna',
      trabalho_espaco_confinado_checklist: checklistOk,
      contato_emergencia: 'Brigada (11) 99999-0000',
      plano_resgate: 'Equipe própria com tripé e guincho.',
      supervisores_entrada: ['sup-1'],
      vigias: ['user-1'],
      executantes: ['user-1'],
    });
    expect(overlapResult.success).toBe(false);
    if (!overlapResult.success) {
      expect(overlapResult.error.issues.some((i) => i.path.includes('vigias'))).toBe(true);
    }
  });

  it('valida ranges das medições atmosféricas, tipo e calibração para novas leituras', () => {
    const base = buildValidBase();
    const reading = {
      id: 'm1',
      hora: '08:30',
      oxigenio: 20.9,
      inflamaveis_lel: 0,
      co: 2,
      h2s: 0,
      instrumento: 'MX6',
      responsavel: 'Fabio',
    };

    expect(ptSchema.safeParse({ ...base, medicoes_atmosfericas: [reading] }).success).toBe(true);

    const invalid = ptSchema.safeParse({
      ...base,
      medicoes_atmosfericas: [{ ...reading, oxigenio: 26 }],
    });
    expect(invalid.success).toBe(false);

    const invalidHora = ptSchema.safeParse({
      ...base,
      medicoes_atmosfericas: [{ ...reading, hora: '25:00' }],
    });
    expect(invalidHora.success).toBe(false);
  });

  it('limita textos e a quantidade de executantes antes do envio', () => {
    const base = buildValidBase();
    const invalid = ptSchema.safeParse({
      ...base,
      numero: 'x'.repeat(81),
      titulo: 'x'.repeat(201),
      descricao: 'x'.repeat(5001),
      executantes: Array.from({ length: 201 }, (_, index) => `user-${index}`),
    });

    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      const paths = invalid.error.issues.map((issue) => issue.path.join('.'));
      expect(paths).toEqual(
        expect.arrayContaining(['numero', 'titulo', 'descricao', 'executantes']),
      );
    }
  });

  it('exige medida de controle em hazard quando Sim e aceita N/A com motivo em item de controle', () => {
    const base = buildValidBase();
    const withUncontrolledHazard = ptSchema.safeParse({
      ...base,
      trabalho_altura: true,
      trabalho_altura_checklist: initialChecklists.trabalho_altura_checklist.map((item) => {
        if (item.id === 'risco_queda_objetos') {
          return { ...item, resposta: 'Sim' as const, justificativa: '' };
        }
        if (item.id === 'desligamento_nr10_realizado') {
          return { ...item, resposta: 'Não aplicável' as const };
        }
        if (item.id === 'proximidade_energia_presente') {
          return { ...item, resposta: 'Não' as const };
        }
        return { ...item, resposta: 'Sim' as const };
      }),
    });

    expect(withUncontrolledHazard.success).toBe(false);
    if (!withUncontrolledHazard.success) {
      const paths = withUncontrolledHazard.error.issues.map((i) => i.path.join('.'));
      expect(paths).toContain('trabalho_altura_checklist.12.justificativa');
    }

    const withControlAndNA = ptSchema.safeParse({
      ...base,
      trabalho_altura: true,
      trabalho_altura_checklist: initialChecklists.trabalho_altura_checklist.map((item) => {
        if (item.id === 'risco_queda_objetos') {
          return {
            ...item,
            resposta: 'Sim' as const,
            justificativa: 'Tela de proteção e rodapé contínuo',
          };
        }
        if (item.id === 'proximidade_energia_presente') {
          return { ...item, resposta: 'Não' as const };
        }
        if (item.id === 'desligamento_nr10_realizado') {
          return { ...item, resposta: 'Não aplicável' as const };
        }
        if (item.id === 'retirada_risco') {
          return {
            ...item,
            resposta: 'Não aplicável' as const,
            justificativa: 'Não há outras equipes sob o ponto de trabalho',
          };
        }
        return { ...item, resposta: 'Sim' as const };
      }),
    });

    expect(withControlAndNA.success).toBe(true);
  });

  it('não exige observações na análise rápida apenas porque item básico está Não', () => {
    const base = buildValidBase();
    const result = ptSchema.safeParse({
      ...base,
      analise_risco_rapida_checklist: base.analise_risco_rapida_checklist.map((item, index) =>
        index === 0 ? { ...item, resposta: 'Não' as const } : item,
      ),
      analise_risco_rapida_observacoes: '',
    });

    expect(result.success).toBe(true);
  });

  it('trata retirada_risco como informativa e proíbe N/A em desligamento_nr10_realizado quando proximidade_energia_presente é Sim', () => {
    const base = buildValidBase();
    const retiradaAsNA = ptSchema.safeParse({
      ...base,
      trabalho_altura: true,
      trabalho_altura_checklist: initialChecklists.trabalho_altura_checklist.map((item) => {
        if (item.id === 'proximidade_energia_presente') {
          return { ...item, resposta: 'Não' as const };
        }
        if (item.id === 'desligamento_nr10_realizado') {
          return { ...item, resposta: 'Não aplicável' as const };
        }
        if (item.id === 'retirada_risco') {
          return { ...item, resposta: 'Não aplicável' as const, justificativa: '' };
        }
        if (item.id === 'risco_queda_objetos') {
          return { ...item, resposta: 'Não' as const };
        }
        return { ...item, resposta: 'Sim' as const };
      }),
    });
    expect(retiradaAsNA.success).toBe(true);

    const invalidDepNa = ptSchema.safeParse({
      ...base,
      trabalho_altura: true,
      trabalho_altura_checklist: initialChecklists.trabalho_altura_checklist.map((item) => {
        if (item.id === 'proximidade_energia_presente') {
          return { ...item, resposta: 'Sim' as const };
        }
        if (item.id === 'desligamento_nr10_realizado') {
          return {
            ...item,
            resposta: 'Não aplicável' as const,
            justificativa: 'Motivo indevido',
          };
        }
        if (item.id === 'risco_queda_objetos') {
          return { ...item, resposta: 'Não' as const };
        }
        return { ...item, resposta: 'Sim' as const };
      }),
    });
    expect(invalidDepNa.success).toBe(false);
    if (!invalidDepNa.success) {
      expect(invalidDepNa.error.issues.map((i) => i.message)).toContain(
        'Este item se aplica porque a atividade está próxima a linhas ou equipamentos energizados.',
      );
    }
  });

  it('permite Não aplicável com motivo apenas em controle_prevencao_incendio e controle_prevencao_derramamento da análise rápida', () => {
    const base = buildValidBase();
    const withValidNA = ptSchema.safeParse({
      ...base,
      analise_risco_rapida_checklist: base.analise_risco_rapida_checklist.map((item) =>
        item.id === 'controle_prevencao_incendio' || item.id === 'controle_prevencao_derramamento'
          ? {
              ...item,
              resposta: 'Não aplicável' as const,
              justificativa: 'Sem risco aplicável nesta atividade',
            }
          : item,
      ),
    });
    expect(withValidNA.success).toBe(true);

    const withNaWithoutReason = ptSchema.safeParse({
      ...base,
      analise_risco_rapida_checklist: base.analise_risco_rapida_checklist.map((item) =>
        item.id === 'controle_prevencao_incendio'
          ? {
              ...item,
              resposta: 'Não aplicável' as const,
              justificativa: '',
            }
          : item,
      ),
    });
    expect(withNaWithoutReason.success).toBe(false);

    const withDisallowedNA = ptSchema.safeParse({
      ...base,
      analise_risco_rapida_checklist: base.analise_risco_rapida_checklist.map((item) =>
        item.id === 'condicoes_ambientais_seguras'
          ? {
              ...item,
              resposta: 'Não aplicável' as const,
              justificativa: 'Tentativa não permitida',
            }
          : item,
      ),
    });
    expect(withDisallowedNA.success).toBe(false);
    if (!withDisallowedNA.success) {
      expect(withDisallowedNA.error.issues.map((i) => i.message)).toContain(
        'Este item não permite "Não aplicável".',
      );
    }
  });

  it('formatLocalDateTimeInput preserva hora local sem deslocar pelo fuso ao ajustar vigência da PET', () => {
    const inicio = new Date(2026, 6, 1, 8, 0, 0, 0);
    const oitoHorasDepois = new Date(inicio.getTime() + 8 * 3_600_000);
    expect(formatLocalDateTimeInput(oitoHorasDepois)).toBe('2026-07-01T16:00');
  });
});
