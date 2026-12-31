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

  it('direciona todas as recusas PET (NR-33) para as etapas corretas sem misturar seções', () => {
    expect(
      inferPtFocusTarget('PET exige a identificação do espaço confinado (NR-33 item 33.5.6, a).'),
    ).toBe('basic-info');
    expect(
      inferPtFocusTarget('PET exige o objetivo da entrada no espaço confinado (NR-33 item 33.5.6, b).'),
    ).toBe('basic-info');
    expect(
      inferPtFocusTarget('A validade inicial da PET não pode exceder a jornada de 8h configurada pela empresa (NR-33).'),
    ).toBe('basic-info');
    expect(
      inferPtFocusTarget('A validade total da PET não pode ultrapassar 24 horas (NR-33 item 33.5.12.1.1).'),
    ).toBe('basic-info');

    expect(
      inferPtFocusTarget('PET exige perigos e medidas de controle definidos na APR vinculada ou na própria permissão (NR-33 item 33.5.6, c-d).'),
    ).toBe('risk-analysis');

    expect(
      inferPtFocusTarget('PET exige ao menos um supervisor de entrada vinculado (NR-33 item 33.5.6, f).'),
    ).toBe('team');
    expect(
      inferPtFocusTarget('PET exige ao menos um vigia vinculado (NR-33 item 33.5.6, f).'),
    ).toBe('team');
    expect(inferPtFocusTarget('1 supervisor de entrada sem assinatura')).toBe('team');
    expect(inferPtFocusTarget('2 vigias sem assinatura')).toBe('team');
    expect(inferPtFocusTarget('1 vigia listado também como executante autorizado na PET (vedado pela NR-33)')).toBe('team');
    expect(inferPtFocusTarget('1 pessoa na PET sem ASO válido com resultado "apto"')).toBe('team');
    expect(inferPtFocusTarget('2 pessoas na PET sem treinamento NR-33 válido até o término da permissão')).toBe('team');

    expect(
      inferPtFocusTarget('PET sem leitura atmosférica inicial registrada pelo supervisor de entrada (NR-33).'),
    ).toBe('checklists');
    expect(
      inferPtFocusTarget('Medição atmosférica inicial expirada: realize nova medição até 30 minutos antes da liberação.'),
    ).toBe('checklists');
    expect(
      inferPtFocusTarget('Última leitura atmosférica fora dos limites NR-33: CO (50 ppm) acima do permitido.'),
    ).toBe('checklists');
    expect(
      inferPtFocusTarget('PET em espaço confinado exige plano de resgate e contato de emergência (NR-33).'),
    ).toBe('checklists');
    expect(
      inferPtFocusTarget(
        'Não é possível encerrar a PET enquanto houver 2 trabalhadores dentro do espaço confinado.',
      ),
    ).toBe('team');
    expect(
      inferPtFocusTarget(
        'Apenas vigias ou supervisores de entrada listados nesta PET podem registrar entradas, saídas e ocorrências.',
      ),
    ).toBe('team');
  });
});
