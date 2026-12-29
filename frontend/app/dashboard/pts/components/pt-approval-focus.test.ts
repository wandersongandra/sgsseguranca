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
});
