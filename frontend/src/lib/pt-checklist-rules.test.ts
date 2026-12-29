import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  HOT_WORK_CONFINED_SPACE_CATEGORY_ERROR,
  PT_CHECKLIST_CATALOG,
  classifyPtChecklistItem,
  evaluatePtChecklistReadiness,
  isLegacyPtQuestionId,
} from './pt-checklist-rules';

describe('pt-checklist-rules (frontend mirror & parity)', () => {
  it('mantém paridade exata com as regras canônicas do servidor', () => {
    const backendPath = join(
      process.cwd(),
      '..',
      'backend',
      'src',
      'modules',
      'pts',
      'pt-checklist-rules.ts',
    );
    const frontendPath = join(process.cwd(), 'src', 'lib', 'pt-checklist-rules.ts');

    const backendSource = readFileSync(backendPath, 'utf8').replace(/\r\n/g, '\n');
    const frontendSource = readFileSync(frontendPath, 'utf8').replace(/\r\n/g, '\n');

    expect(frontendSource).toBe(backendSource);
  });

  it('classifica hazard, control, informative, conditional e regras divididas no frontend', () => {
    expect(
      classifyPtChecklistItem('trabalho_altura_checklist', {
        id: 'risco_queda_objetos',
        resposta: 'Sim',
        justificativa: '',
      }).status,
    ).toBe('blocked');

    expect(
      classifyPtChecklistItem('trabalho_altura_checklist', {
        id: 'risco_queda_objetos',
        resposta: 'Não',
      }).status,
    ).toBe('released');

    expect(
      classifyPtChecklistItem('trabalho_eletrico_checklist', {
        id: 'instrucoes_especiais',
        resposta: 'Não',
      }).status,
    ).toBe('released');

    expect(
      classifyPtChecklistItem(
        'trabalho_quente_checklist',
        { id: 'servico_quente_espaco_confinado', resposta: 'Sim' },
        { pt: { trabalho_quente: true, espaco_confinado: false } },
      ).blockerReason,
    ).toBe(HOT_WORK_CONFINED_SPACE_CATEGORY_ERROR);

    expect(isLegacyPtQuestionId('trabalho_altura_checklist', 'constructor')).toBe(false);
    expect(
      classifyPtChecklistItem('trabalho_altura_checklist', {
        id: 'retirada_risco',
        resposta: 'Não',
      }).status,
    ).toBe('released');
    expect(
      classifyPtChecklistItem('analise_risco_rapida_checklist', {
        id: 'controle_prevencao_incendio',
        resposta: 'Não aplicável',
        justificativa: 'Sem inflamáveis no local',
      }).status,
    ).toBe('released');
  });

  it('observações preenchidas não limpam bloqueio da análise de risco rápida', () => {
    const valid = Object.fromEntries(
      Object.entries(PT_CHECKLIST_CATALOG).map(([field, defs]) => [
        field,
        defs.map((def) => ({
          id: def.id,
          pergunta: def.pergunta,
          ...(def.section ? { section: def.section } : {}),
          ...(def.secao ? { secao: def.secao } : {}),
          resposta:
            field === 'recomendacoes_gerais_checklist'
              ? 'Ciente'
              : def.kind === 'hazard' || def.requiresCategoryOnYes
                ? 'Não'
                : def.dependsOn
                  ? 'Não aplicável'
                  : 'Sim',
        })),
      ]),
    );

    valid.analise_risco_rapida_checklist![0] = {
      ...valid.analise_risco_rapida_checklist![0]!,
      resposta: 'Não',
    };

    const readiness = evaluatePtChecklistReadiness({
      ...valid,
    });
    expect(readiness.hasRapidRiskBlocker).toBe(true);
    expect(readiness.readyForChecklists).toBe(false);
  });
});
