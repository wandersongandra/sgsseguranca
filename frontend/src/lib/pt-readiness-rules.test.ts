import {
  getPtReadinessDisplay,
  isPtAnswerAdverse,
  PT_SAFE_NO_QUESTION_IDS,
  summarizePtReadinessAnswers,
} from './pt-readiness-rules';
import { formatRdoValue, formatRiskLevel } from './pdf-system/core/format';

describe('regras de prontidão da PT', () => {
  it('não classifica respostas Sim como adversas', () => {
    const result = summarizePtReadinessAnswers([
      { id: 'colaboradores_aptos', resposta: 'Sim' },
      { id: 'protecao_area', resposta: 'Sim' },
      { id: 'atmosfera_testada_antes', resposta: 'Sim' },
      { id: 'ciente_perigos_riscos', resposta: 'Sim' },
    ]);
    expect(result).toEqual({ unanswered: 0, adverse: 0 });
  });

  it('ignora Não aplicável quando a justificativa está preenchida', () => {
    expect(
      isPtAnswerAdverse({
        id: 'checklist_telhado',
        resposta: 'Não aplicável',
        justificativa: 'A atividade não ocorre em telhado.',
      }),
    ).toBe(false);
  });

  it('mantém Não aplicável sem justificativa como adverso', () => {
    expect(
      summarizePtReadinessAnswers([
        { id: 'checklist_telhado', resposta: 'Não aplicável' },
      ]),
    ).toEqual({ unanswered: 0, adverse: 1 });
  });

  it.each(PT_SAFE_NO_QUESTION_IDS)(
    'trata "Não" como seguro para a pergunta configurada: %s',
    (id) => {
      expect(isPtAnswerAdverse({ id, resposta: 'Não' })).toBe(false);
    },
  );

  it('mantém "Não" adverso quando a pergunta exige Sim', () => {
    expect(
      isPtAnswerAdverse({
        id: 'colaboradores_aptos',
        resposta: 'Não',
      }),
    ).toBe(true);
  });
});

describe('apresentação de prontidão e rótulos de PDF', () => {
  it.each(['Aprovada', 'Encerrada', 'Expirada'])(
    'não exibe Bloqueada ou Com pendências para %s',
    (status) => {
      const display = getPtReadinessDisplay(status, false);
      expect(display.statusLabel).not.toBe('Bloqueada');
      expect(display.releaseLabel).not.toBe('Com pendências');
      expect(display.suppressBlockers).toBe(true);
    },
  );

  it('mantém os rótulos de risco residual em português', () => {
    expect(formatRiskLevel('LOW')).toBe('Baixo');
    expect(formatRiskLevel('MEDIUM')).toBe('Médio');
    expect(formatRiskLevel('HIGH')).toBe('Alto');
    expect(formatRiskLevel('CRITICAL')).toBe('Crítico');
  });

  it('traduz valores operacionais do RDO', () => {
    expect(formatRdoValue('manha')).toBe('Manhã');
    expect(formatRdoValue('paralisacao')).toBe('Paralisação');
  });
});
