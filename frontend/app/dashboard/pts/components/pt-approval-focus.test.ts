import {
  HOT_WORK_CONFINED_SPACE_CATEGORY_ERROR,
  PT_CHECKLIST_CATALOG,
  PT_CHECKLIST_FIELDS,
  PT_CHECKLIST_TITLES,
} from '@/lib/pt-checklist-rules';
import {
  PT_BLOCKER_KEY_TO_FOCUS,
  buildPtEditFocusHref,
  inferPtFocusTarget,
} from './pt-approval-focus';

describe('pt-approval-focus', () => {
  it('resolve chaves estáveis de bloqueio sem depender de texto humano', () => {
    expect(PT_BLOCKER_KEY_TO_FOCUS.unanswered_checklist).toBe('checklists');
    expect(PT_BLOCKER_KEY_TO_FOCUS.adverse_checklist).toBe('checklists');
    expect(PT_BLOCKER_KEY_TO_FOCUS.rapid_risk).toBe('risk-analysis');
    expect(PT_BLOCKER_KEY_TO_FOCUS.pending_signatures).toBe('team');
    expect(PT_BLOCKER_KEY_TO_FOCUS.company).toBe('basic-info');

    expect(inferPtFocusTarget('unanswered_checklist')).toBe('checklists');
    expect(inferPtFocusTarget('rapid_risk')).toBe('risk-analysis');
    expect(inferPtFocusTarget('pending_signatures')).toBe('team');
    expect(inferPtFocusTarget('site')).toBe('basic-info');
  });

  it('mapeia corretamente os novos textos no singular e no plural', () => {
    expect(inferPtFocusTarget('1 item de checklist sem resposta.')).toBe('checklists');
    expect(inferPtFocusTarget('3 itens de checklist sem resposta.')).toBe('checklists');
    expect(inferPtFocusTarget('1 resposta bloqueante exige revisão ou justificativa.')).toBe(
      'checklists',
    );
    expect(inferPtFocusTarget('10 respostas bloqueantes exigem revisão ou justificativa.')).toBe(
      'checklists',
    );
    expect(inferPtFocusTarget('1 assinatura pendente dos executantes selecionados.')).toBe('team');
    expect(inferPtFocusTarget('2 assinaturas pendentes dos executantes selecionados.')).toBe(
      'team',
    );
    expect(
      inferPtFocusTarget(
        'Há 1 resposta bloqueante na análise rápida. Defina ação corretiva ou responda "Não" se não houver perigo.',
      ),
    ).toBe('risk-analysis');
  });

  it('prioriza o foco explícito no buildPtEditFocusHref', () => {
    expect(buildPtEditFocusHref('pt-1', 'texto qualquer desconhecido', 'risk-analysis')).toBe(
      '/dashboard/pts/edit/pt-1?focus=risk-analysis',
    );
    expect(buildPtEditFocusHref('pt-1', '2 assinaturas pendentes')).toBe(
      '/dashboard/pts/edit/pt-1?focus=team',
    );
  });

  it('direciona todos os formatos de recusa do servidor para o catálogo inteiro com 0 erros de seção', () => {
    const mismatches: Array<{
      field: string;
      id: string;
      reason: string;
      expected: string;
      actual: string;
    }> = [];

    for (const field of PT_CHECKLIST_FIELDS) {
      const title = PT_CHECKLIST_TITLES[field];
      const expected = field === 'analise_risco_rapida_checklist' ? 'risk-analysis' : 'checklists';

      for (const question of PT_CHECKLIST_CATALOG[field]) {
        const measureLabel = question.controlMeasureLabel ?? 'Medida de controle';
        const reasons = [
          `${title}: "${question.pergunta}" ainda não foi respondida.`,
          `${title}: "${question.pergunta}" respondida como "Não".`,
          `${title}: "${question.pergunta}" marcada como "Sim" sem informar "${measureLabel}".`,
          `${title}: informe o motivo para "Não aplicável" em "${question.pergunta}".`,
          `${title}: "Não aplicável" não é permitido para "${question.pergunta}".`,
          `${title}: resposta inválida para "${question.pergunta}".`,
          `${title}: "${question.pergunta}" se aplica porque a atividade está próxima a linhas ou equipamentos energizados.`,
        ];

        for (const reason of reasons) {
          const actual = inferPtFocusTarget(reason);
          if (actual !== expected) {
            mismatches.push({
              field,
              id: question.id,
              reason,
              expected,
              actual,
            });
          }
        }
      }
    }

    expect(mismatches).toEqual([]);
  });

  it('direciona recusas de equipe e categoria para as seções corretas', () => {
    expect(inferPtFocusTarget('1 executante sem assinatura')).toBe('team');
    expect(inferPtFocusTarget('2 trabalhadores com treinamento obrigatório vencido')).toBe('team');
    expect(inferPtFocusTarget(HOT_WORK_CONFINED_SPACE_CATEGORY_ERROR)).toBe('risk-analysis');
    expect(buildPtEditFocusHref('pt-1', HOT_WORK_CONFINED_SPACE_CATEGORY_ERROR)).toBe(
      '/dashboard/pts/edit/pt-1?focus=risk-analysis',
    );
  });
});
