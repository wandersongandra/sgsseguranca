import {
  HOT_WORK_CONFINED_SPACE_CATEGORY_ERROR,
  PT_CHECKLIST_CATALOG,
  PT_CHECKLIST_FIELDS,
  PtChecklistValidationError,
  classifyPtChecklistItem,
  evaluatePtChecklistReadiness,
  findPtQuestionDefinition,
  isLegacyPtQuestionId,
  normalizeAndValidatePtChecklistsForWrite,
  type PtChecklistFieldName,
  type PtChecklistItemLike,
  type PtChecklistSubjectLike,
} from './pt-checklist-rules';

export function buildAllValidChecklists(
  overrides: Partial<Record<PtChecklistFieldName, PtChecklistItemLike[]>> = {},
): Record<PtChecklistFieldName, PtChecklistItemLike[]> {
  const result = {} as Record<PtChecklistFieldName, PtChecklistItemLike[]>;

  for (const field of PT_CHECKLIST_FIELDS) {
    result[field] = PT_CHECKLIST_CATALOG[field].map((def) => {
      let resposta = 'Sim';
      if (field === 'recomendacoes_gerais_checklist') {
        resposta = 'Ciente';
      } else if (def.kind === 'hazard') {
        resposta = 'Não';
      } else if (def.requiresCategoryOnYes) {
        resposta = 'Não';
      } else if (def.dependsOn) {
        resposta = 'Não aplicável';
      }
      return {
        id: def.id,
        pergunta: def.pergunta,
        ...(def.section ? { section: def.section } : {}),
        ...(def.secao ? { secao: def.secao } : {}),
        resposta,
      };
    });
  }

  return {
    ...result,
    ...overrides,
  };
}

describe('pt-checklist-rules', () => {
  it('chaves compostas distinguem plano_resgate entre altura e trabalho a quente', () => {
    const heightRescue = findPtQuestionDefinition(
      'trabalho_altura_checklist',
      'plano_resgate',
    );
    const hotRescue = findPtQuestionDefinition(
      'trabalho_quente_checklist',
      'plano_resgate',
    );

    expect(heightRescue?.checklist).toBe('trabalho_altura_checklist');
    expect(hotRescue?.checklist).toBe('trabalho_quente_checklist');
    expect(heightRescue?.pergunta).not.toBe(hotRescue?.pergunta);
  });

  it('divide atmosfera_explosiva e proximidade_energia nos checklists novos', () => {
    const hotIds = PT_CHECKLIST_CATALOG.trabalho_quente_checklist.map(
      (q) => q.id,
    );
    expect(hotIds).not.toContain('atmosfera_explosiva');
    expect(hotIds).toContain('atmosfera_explosiva_possivel');
    expect(hotIds).toContain('servico_quente_espaco_confinado');

    const heightIds = PT_CHECKLIST_CATALOG.trabalho_altura_checklist.map(
      (q) => q.id,
    );
    expect(heightIds).not.toContain('proximidade_energia');
    expect(heightIds).toContain('proximidade_energia_presente');
    expect(heightIds).toContain('desligamento_nr10_realizado');

    const confinedIds =
      PT_CHECKLIST_CATALOG.trabalho_espaco_confinado_checklist.map((q) => q.id);
    expect(confinedIds).not.toContain('pt_quente_emitida');
    expect(confinedIds).not.toContain('espaco_vaporizado');
    expect(confinedIds).not.toContain('epi_especial');
    expect(confinedIds).not.toContain('oxigenio_faixa');
    expect(confinedIds).toContain('espaco_vaporizado_ocorreu');
    expect(confinedIds).toContain('espaco_vaporizado_resfriado');
    expect(confinedIds).toContain('epi_especial_disponivel');
    expect(confinedIds).toContain('oxigenio_faixa_nr33');
  });

  describe('classificação kind × resposta', () => {
    it('control: Sim/Ciente libera; Não bloqueia mesmo com justificativa; N/A só com motivo; vazio bloqueia', () => {
      const checklist: PtChecklistFieldName = 'trabalho_eletrico_checklist';
      const item = { id: 'loto', pergunta: 'LOTO' };

      expect(classifyPtChecklistItem(checklist, item).status).toBe(
        'unanswered',
      );
      expect(
        classifyPtChecklistItem(checklist, { ...item, resposta: 'Sim' }).status,
      ).toBe('released');
      expect(
        classifyPtChecklistItem(checklist, {
          ...item,
          resposta: 'Não',
          justificativa: 'Mesmo justificado',
        }).status,
      ).toBe('blocked');
      expect(
        classifyPtChecklistItem(checklist, {
          ...item,
          resposta: 'Não aplicável',
          justificativa: '   ',
        }).status,
      ).toBe('blocked');
      expect(
        classifyPtChecklistItem(checklist, {
          ...item,
          resposta: 'Não aplicável',
          justificativa: 'Sem equipamento energizado no local',
        }).status,
      ).toBe('released');

      expect(
        classifyPtChecklistItem('recomendacoes_gerais_checklist', {
          id: 'direito_recusa_risco_grave',
          resposta: 'Ciente',
        }).status,
      ).toBe('released');
      expect(
        classifyPtChecklistItem('recomendacoes_gerais_checklist', {
          id: 'direito_recusa_risco_grave',
          resposta: 'Não',
        }).status,
      ).toBe('blocked');
    });

    it('hazard: Não libera; Sim só libera com medida de controle no próprio item; N/A só com motivo', () => {
      const checklist: PtChecklistFieldName = 'trabalho_quente_checklist';
      const item = { id: 'atmosfera_explosiva_possivel' };

      expect(classifyPtChecklistItem(checklist, item).status).toBe(
        'unanswered',
      );
      expect(
        classifyPtChecklistItem(checklist, { ...item, resposta: 'Não' }).status,
      ).toBe('released');
      const yesEmpty = classifyPtChecklistItem(checklist, {
        ...item,
        resposta: 'Sim',
        justificativa: '',
      });
      expect(yesEmpty.status).toBe('blocked');
      expect(yesEmpty.controlMeasureLabel).toBe('Medição e medida de controle');

      const yesControlled = classifyPtChecklistItem(checklist, {
        ...item,
        resposta: 'Sim',
        justificativa:
          'Monitoramento contínuo de LEL 0% e exaustão localizada.',
      });
      expect(yesControlled.status).toBe('released');

      expect(
        classifyPtChecklistItem(checklist, {
          ...item,
          resposta: 'Não aplicável',
          justificativa: '',
        }).status,
      ).toBe('blocked');
      expect(
        classifyPtChecklistItem(checklist, {
          ...item,
          resposta: 'Não aplicável',
          justificativa: 'Área aberta sem vapores',
        }).status,
      ).toBe('released');

      // Hazard na análise de risco rápida também exige medida no próprio item quando Sim
      expect(
        classifyPtChecklistItem('analise_risco_rapida_checklist', {
          id: 'condicao_incomum_detectada',
          resposta: 'Sim',
        }).status,
      ).toBe('blocked');
      expect(
        classifyPtChecklistItem('analise_risco_rapida_checklist', {
          id: 'condicao_incomum_detectada',
          resposta: 'Sim',
          justificativa: 'Área reisolada e equipe realinhada',
        }).status,
      ).toBe('released');
      expect(
        classifyPtChecklistItem('analise_risco_rapida_checklist', {
          id: 'condicao_incomum_detectada',
          resposta: 'Não',
        }).status,
      ).toBe('released');
    });

    it('informative: qualquer resposta libera; sem resposta bloqueia (inclui retirada_risco)', () => {
      expect(
        classifyPtChecklistItem('trabalho_altura_checklist', {
          id: 'parte_solo',
        }).status,
      ).toBe('unanswered');

      for (const resposta of ['Sim', 'Não', 'Não aplicável']) {
        expect(
          classifyPtChecklistItem('trabalho_altura_checklist', {
            id: 'parte_solo',
            resposta,
          }).status,
        ).toBe('released');
        expect(
          classifyPtChecklistItem('trabalho_altura_checklist', {
            id: 'retirada_risco',
            resposta,
          }).status,
        ).toBe('released');
      }

      for (const resposta of ['Sim', 'Não']) {
        expect(
          classifyPtChecklistItem('analise_risco_rapida_checklist', {
            id: 'requer_permissao_especifica',
            resposta,
          }).status,
        ).toBe('released');
      }
    });

    it('conditional e optional: segue regra de controle, aceitando N/A com motivo e liberando item optional vazio', () => {
      const checklist: PtChecklistFieldName = 'trabalho_altura_checklist';
      expect(
        classifyPtChecklistItem(checklist, {
          id: 'checklist_telhado',
          resposta: 'Não aplicável',
        }).status,
      ).toBe('blocked');
      expect(
        classifyPtChecklistItem(checklist, {
          id: 'checklist_telhado',
          resposta: 'Não aplicável',
          justificativa: 'Serviço em estrutura interna sem acesso a telhado',
        }).status,
      ).toBe('released');
      expect(
        classifyPtChecklistItem(checklist, {
          id: 'checklist_telhado',
          resposta: 'Não',
        }).status,
      ).toBe('blocked');

      expect(
        classifyPtChecklistItem('trabalho_escavacao_checklist', {
          id: 'estruturas_reforcadas_engenheiro',
        }).status,
      ).toBe('released');
    });
  });

  describe('regras divididas (NR-10 em altura e trabalho a quente em espaço confinado)', () => {
    it('proximidade_energia_presente=Sim torna desligamento_nr10_realizado obrigatório sem exigir justificativa no item pai', () => {
      const itemsById = new Map<string, PtChecklistItemLike>([
        [
          'proximidade_energia_presente',
          { id: 'proximidade_energia_presente', resposta: 'Sim' },
        ],
        ['desligamento_nr10_realizado', { id: 'desligamento_nr10_realizado' }],
      ]);

      expect(
        classifyPtChecklistItem(
          'trabalho_altura_checklist',
          itemsById.get('proximidade_energia_presente'),
          { itemsById },
        ).status,
      ).toBe('released');

      expect(
        classifyPtChecklistItem(
          'trabalho_altura_checklist',
          itemsById.get('desligamento_nr10_realizado'),
          { itemsById },
        ).status,
      ).toBe('unanswered');

      itemsById.set('desligamento_nr10_realizado', {
        id: 'desligamento_nr10_realizado',
        resposta: 'Não',
      });
      expect(
        classifyPtChecklistItem(
          'trabalho_altura_checklist',
          itemsById.get('desligamento_nr10_realizado'),
          { itemsById },
        ).status,
      ).toBe('blocked');

      itemsById.set('desligamento_nr10_realizado', {
        id: 'desligamento_nr10_realizado',
        resposta: 'Não aplicável',
        justificativa: 'Motivo informado não deve liberar quando pai = Sim',
      });
      const naWhenParentSim = classifyPtChecklistItem(
        'trabalho_altura_checklist',
        itemsById.get('desligamento_nr10_realizado'),
        { itemsById },
      );
      expect(naWhenParentSim.status).toBe('blocked');
      expect(naWhenParentSim.blockerReason).toContain(
        'próxima a linhas ou equipamentos energizados',
      );

      itemsById.set('desligamento_nr10_realizado', {
        id: 'desligamento_nr10_realizado',
        resposta: 'Sim',
      });
      expect(
        classifyPtChecklistItem(
          'trabalho_altura_checklist',
          itemsById.get('desligamento_nr10_realizado'),
          { itemsById },
        ).status,
      ).toBe('released');
    });

    it('proximidade_energia_presente=Não aceita desligamento_nr10_realizado como Não aplicável sem motivo extra', () => {
      const itemsById = new Map<string, PtChecklistItemLike>([
        [
          'proximidade_energia_presente',
          { id: 'proximidade_energia_presente', resposta: 'Não' },
        ],
        [
          'desligamento_nr10_realizado',
          { id: 'desligamento_nr10_realizado', resposta: 'Não aplicável' },
        ],
      ]);

      expect(
        classifyPtChecklistItem(
          'trabalho_altura_checklist',
          itemsById.get('desligamento_nr10_realizado'),
          { itemsById },
        ).status,
      ).toBe('released');
    });

    it('servico_quente_espaco_confinado=Sim bloqueia se espaco_confinado=false e libera quando true', () => {
      const blocked = classifyPtChecklistItem(
        'trabalho_quente_checklist',
        { id: 'servico_quente_espaco_confinado', resposta: 'Sim' },
        { pt: { trabalho_quente: true, espaco_confinado: false } },
      );
      expect(blocked.status).toBe('blocked');
      expect(blocked.blockerReason).toBe(
        HOT_WORK_CONFINED_SPACE_CATEGORY_ERROR,
      );

      const allowed = classifyPtChecklistItem(
        'trabalho_quente_checklist',
        { id: 'servico_quente_espaco_confinado', resposta: 'Sim' },
        { pt: { trabalho_quente: true, espaco_confinado: true } },
      );
      expect(allowed.status).toBe('released');

      const noReleased = classifyPtChecklistItem(
        'trabalho_quente_checklist',
        { id: 'servico_quente_espaco_confinado', resposta: 'Não' },
        { pt: { trabalho_quente: true, espaco_confinado: false } },
      );
      expect(noReleased.status).toBe('released');
    });

    it('espaco_vaporizado_ocorreu=Sim exige espaco_vaporizado_resfriado e carrega mensagem própria da dependência', () => {
      const itemsById = new Map<string, PtChecklistItemLike>([
        [
          'espaco_vaporizado_ocorreu',
          { id: 'espaco_vaporizado_ocorreu', resposta: 'Sim' },
        ],
        ['espaco_vaporizado_resfriado', { id: 'espaco_vaporizado_resfriado' }],
      ]);

      expect(
        classifyPtChecklistItem(
          'trabalho_espaco_confinado_checklist',
          itemsById.get('espaco_vaporizado_ocorreu'),
          { itemsById },
        ).status,
      ).toBe('released');
      expect(
        classifyPtChecklistItem(
          'trabalho_espaco_confinado_checklist',
          itemsById.get('espaco_vaporizado_resfriado'),
          { itemsById },
        ).status,
      ).toBe('unanswered');

      itemsById.set('espaco_vaporizado_resfriado', {
        id: 'espaco_vaporizado_resfriado',
        resposta: 'Não aplicável',
        justificativa: 'Tentativa sem esfriar',
      });
      const blockedNa = classifyPtChecklistItem(
        'trabalho_espaco_confinado_checklist',
        itemsById.get('espaco_vaporizado_resfriado'),
        { itemsById },
      );
      expect(blockedNa.status).toBe('blocked');
      expect(blockedNa.blockerReason).toContain(
        'o espaço foi vaporizado antes da entrada',
      );
      expect(blockedNa.blockerReason).not.toContain('NR-10');

      itemsById.set('espaco_vaporizado_ocorreu', {
        id: 'espaco_vaporizado_ocorreu',
        resposta: 'Não',
      });
      expect(
        classifyPtChecklistItem(
          'trabalho_espaco_confinado_checklist',
          itemsById.get('espaco_vaporizado_resfriado'),
          { itemsById },
        ).status,
      ).toBe('released');

      expect(
        classifyPtChecklistItem('trabalho_espaco_confinado_checklist', {
          id: 'epi_especial_disponivel',
          resposta: 'Sim',
        }).status,
      ).toBe('released');
      expect(
        classifyPtChecklistItem('trabalho_espaco_confinado_checklist', {
          id: 'epi_especial_disponivel',
          resposta: 'Não',
        }).status,
      ).toBe('blocked');
    });

    it('trata pt_quente_emitida, espaco_vaporizado, epi_especial e oxigenio_faixa como itens legados legíveis mas bloqueantes para nova aprovação', () => {
      for (const legacyId of [
        'pt_quente_emitida',
        'espaco_vaporizado',
        'epi_especial',
        'oxigenio_faixa',
      ]) {
        expect(
          isLegacyPtQuestionId('trabalho_espaco_confinado_checklist', legacyId),
        ).toBe(true);
        const evaluated = classifyPtChecklistItem(
          'trabalho_espaco_confinado_checklist',
          { id: legacyId, pergunta: 'Pergunta antiga', resposta: 'Sim' },
        );
        expect(evaluated.isLegacy).toBe(true);
        expect(evaluated.status).toBe('blocked');
      }
    });
  });

  describe('evaluatePtChecklistReadiness', () => {
    it('conta apenas categorias marcadas na PT além de recomendações gerais e análise rápida', () => {
      const valid = buildAllValidChecklists({
        trabalho_eletrico_checklist: [],
      });
      const readiness = evaluatePtChecklistReadiness({
        trabalho_altura: true,
        eletricidade: false,
        trabalho_quente: false,
        espaco_confinado: false,
        escavacao: false,
        ...valid,
      });

      expect(readiness.readyForChecklists).toBe(true);
      expect(readiness.unansweredChecklistItems).toBe(0);
      expect(readiness.adverseChecklistItems).toBe(0);
      expect(readiness.hasRapidRiskBlocker).toBe(false);
    });

    it('marca hasRapidRiskBlocker quando item básico é Não, mesmo se houver texto em observações', () => {
      const valid = buildAllValidChecklists();
      valid.analise_risco_rapida_checklist[0] = {
        ...valid.analise_risco_rapida_checklist[0],
        resposta: 'Não',
      };

      const readiness = evaluatePtChecklistReadiness({
        trabalho_altura: false,
        eletricidade: false,
        trabalho_quente: false,
        espaco_confinado: false,
        escavacao: false,
        ...valid,
      });

      expect(readiness.readyForChecklists).toBe(false);
      expect(readiness.hasRapidRiskBlocker).toBe(true);
      expect(readiness.adverseChecklistItems).toBe(1);
    });

    it('bloqueia quando item legado permanece em PT ainda não aprovada', () => {
      const valid = buildAllValidChecklists();
      valid.trabalho_quente_checklist = [
        ...valid.trabalho_quente_checklist,
        {
          id: 'atmosfera_explosiva',
          pergunta: 'Pergunta antiga preservada',
          resposta: 'Sim',
        },
      ];

      const readiness = evaluatePtChecklistReadiness({
        trabalho_quente: true,
        ...valid,
      });

      expect(readiness.readyForChecklists).toBe(false);
      expect(readiness.hasLegacyChecklistItems).toBe(true);
      expect(
        readiness.blockers.some((b) => b.includes('Emita uma nova PT')),
      ).toBe(true);
    });
  });

  describe('normalizeAndValidatePtChecklistsForWrite', () => {
    it('ignora o texto da pergunta enviado pelo navegador e restaura o texto oficial do servidor', () => {
      const normalized = normalizeAndValidatePtChecklistsForWrite({
        isCreate: true,
        incoming: {
          trabalho_altura_checklist: [
            {
              id: 'parte_solo',
              pergunta: 'Texto adulterado pelo navegador',
              resposta: 'Sim',
            },
          ],
        },
      });

      expect(normalized.trabalho_altura_checklist?.[0]?.pergunta).toBe(
        'Parte do trabalho pode ser realizada ao nível do solo?',
      );
    });

    it('rejeita id desconhecido e id legado na criação', () => {
      expect(() =>
        normalizeAndValidatePtChecklistsForWrite({
          isCreate: true,
          incoming: {
            trabalho_altura_checklist: [
              { id: 'inventado', pergunta: 'Qualquer', resposta: 'Sim' },
            ],
          },
        }),
      ).toThrow(PtChecklistValidationError);

      expect(() =>
        normalizeAndValidatePtChecklistsForWrite({
          isCreate: true,
          incoming: {
            trabalho_quente_checklist: [
              {
                id: 'atmosfera_explosiva',
                pergunta: 'Antiga',
                resposta: 'Não',
              },
            ],
          },
        }),
      ).toThrow(PtChecklistValidationError);
    });

    it('aceita id legado em update apenas quando já estava armazenado na PT e preserva o texto armazenado', () => {
      const existingPt: PtChecklistSubjectLike = {
        trabalho_quente_checklist: [
          {
            id: 'atmosfera_explosiva',
            pergunta: 'Texto legado salvo anteriormente',
            resposta: 'Não',
          },
        ],
      };

      const updated = normalizeAndValidatePtChecklistsForWrite({
        isCreate: false,
        existingPt,
        incoming: {
          trabalho_quente_checklist: [
            {
              id: 'atmosfera_explosiva',
              pergunta: 'Tentativa de alterar texto legado',
              resposta: 'Sim',
            },
          ],
        },
      });

      expect(updated.trabalho_quente_checklist?.[0]?.pergunta).toBe(
        'Texto legado salvo anteriormente',
      );

      expect(() =>
        normalizeAndValidatePtChecklistsForWrite({
          isCreate: false,
          existingPt: { trabalho_quente_checklist: [] },
          incoming: {
            trabalho_quente_checklist: [
              {
                id: 'atmosfera_explosiva',
                pergunta: 'Antiga não armazenada antes',
                resposta: 'Não',
              },
            ],
          },
        }),
      ).toThrow(PtChecklistValidationError);
    });

    it('não confunde nomes de propriedade do protótipo como constructor com id legado', () => {
      for (const protoKey of ['constructor', 'toString', '__proto__']) {
        expect(
          isLegacyPtQuestionId('trabalho_altura_checklist', protoKey),
        ).toBe(false);
        expect(
          classifyPtChecklistItem('trabalho_altura_checklist', {
            id: protoKey,
            pergunta: 'Qualquer',
            resposta: 'Sim',
          }).isLegacy,
        ).toBeUndefined();
        expect(() =>
          normalizeAndValidatePtChecklistsForWrite({
            isCreate: true,
            incoming: {
              trabalho_altura_checklist: [
                { id: protoKey, pergunta: 'Qualquer', resposta: 'Sim' },
              ],
            },
          }),
        ).toThrow(PtChecklistValidationError);
      }
    });

    it('analise_risco_rapida_checklist aceita Não aplicável somente em prevenção de incêndio e derramamento', () => {
      expect(
        classifyPtChecklistItem('analise_risco_rapida_checklist', {
          id: 'controle_prevencao_incendio',
          resposta: 'Não aplicável',
        }).status,
      ).toBe('blocked');
      expect(
        classifyPtChecklistItem('analise_risco_rapida_checklist', {
          id: 'controle_prevencao_incendio',
          resposta: 'Não aplicável',
          justificativa: 'Atividade sem risco ou fonte de ignição',
        }).status,
      ).toBe('released');
      expect(
        classifyPtChecklistItem('analise_risco_rapida_checklist', {
          id: 'controle_prevencao_derramamento',
          resposta: 'Não aplicável',
          justificativa: 'Atividade a seco sem produtos químicos',
        }).status,
      ).toBe('released');

      const accepted = normalizeAndValidatePtChecklistsForWrite({
        isCreate: true,
        incoming: {
          analise_risco_rapida_checklist: [
            {
              id: 'controle_prevencao_incendio',
              pergunta: 'Ignorada',
              resposta: 'Não aplicável',
              justificativa: 'Sem carga combustível',
            },
          ],
        },
      });
      expect(accepted.analise_risco_rapida_checklist?.[0]?.resposta).toBe(
        'Não aplicável',
      );

      expect(() =>
        normalizeAndValidatePtChecklistsForWrite({
          isCreate: true,
          incoming: {
            analise_risco_rapida_checklist: [
              {
                id: 'ciente_perigos_riscos',
                pergunta: 'P1',
                resposta: 'Não aplicável',
                justificativa: 'Tentativa indevida',
              },
            ],
          },
        }),
      ).toThrow(PtChecklistValidationError);
    });
  });
});
