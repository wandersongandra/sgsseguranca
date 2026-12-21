/**
 * Regras únicas de leitura de respostas da PT.
 *
 * Um "Não" só é considerado seguro quando a pergunta verifica a ausência de
 * uma condição adicional. Todos os demais "Não" continuam adversos e exigem
 * revisão/justificativa. "Não aplicável" só deixa de ser adverso quando há
 * justificativa preenchida.
 */
export type PtReadinessAnswer = {
  id?: string | null;
  resposta?: string | null;
  justificativa?: string | null;
};

export const PT_SAFE_NO_QUESTION_IDS = [
  // "Existe risco de queda de materiais/objetos de altura?"
  'risco_queda_objetos',
  // "Este trabalho requer uma permissão específica/verificação dupla...?"
  'requer_permissao_especifica',
  // "Houve mudança de cenário, interferência ou condição incomum...?"
  'condicao_incomum_detectada',
  // "Existe interface com outra operação, sistema ou energia...?"
  'outra_autorizacao_especifica',
] as const;

const PT_SAFE_NO_QUESTION_ID_SET = new Set<string>(PT_SAFE_NO_QUESTION_IDS);

export function normalizePtAnswer(value?: string | null): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function isPtAnswerAdverse(item: PtReadinessAnswer): boolean {
  const answer = normalizePtAnswer(item.resposta);

  if (!answer || answer === 'sim' || answer === 'ciente') {
    return false;
  }

  if (answer === 'nao aplicavel') {
    return !String(item.justificativa ?? '').trim();
  }

  if (answer === 'nao') {
    return !item.id || !PT_SAFE_NO_QUESTION_ID_SET.has(item.id);
  }

  return false;
}

export function summarizePtReadinessAnswers<T extends PtReadinessAnswer>(
  items: readonly T[],
  optionalIds: ReadonlySet<string> = new Set<string>(),
) {
  return items.reduce(
    (summary, item) => {
      if (!item.resposta) {
        if (!item.id || !optionalIds.has(item.id)) {
          summary.unanswered += 1;
        }
        return summary;
      }

      if (isPtAnswerAdverse(item)) {
        summary.adverse += 1;
      }

      return summary;
    },
    { unanswered: 0, adverse: 0 },
  );
}

export type PtReadinessDisplay = {
  ready: boolean;
  statusLabel: string;
  releaseLabel: string;
  headline: string;
  description: string;
  suppressBlockers: boolean;
};

export function getPtReadinessDisplay(
  status: string | null | undefined,
  ready: boolean,
): PtReadinessDisplay {
  switch (status) {
    case 'Aprovada':
      return {
        ready: true,
        statusLabel: 'Aprovada',
        releaseLabel: 'Aprovada',
        headline: 'PT aprovada',
        description: 'A PT foi aprovada e não possui pendências de liberação.',
        suppressBlockers: true,
      };
    case 'Encerrada':
      return {
        ready: true,
        statusLabel: 'Encerrada',
        releaseLabel: 'Encerrada',
        headline: 'PT encerrada',
        description: 'A PT foi encerrada; o histórico operacional está preservado.',
        suppressBlockers: true,
      };
    case 'Expirada':
      return {
        ready: true,
        statusLabel: 'Expirada',
        releaseLabel: 'Expirada',
        headline: 'PT expirada',
        description: 'A validade da PT terminou; o histórico operacional está preservado.',
        suppressBlockers: true,
      };
    default:
      return {
        ready,
        statusLabel: ready ? 'Pronta' : 'Bloqueada',
        releaseLabel: ready ? 'Sem bloqueios críticos' : 'Com pendências',
        headline: ready ? 'PT pronta para revisão final' : 'Pendências antes da liberação',
        description: ready
          ? 'Os dados principais, os checklists críticos e as assinaturas mínimas já estão consistentes.'
          : 'Use este painel para identificar rapidamente o que ainda impede uma liberação segura da atividade.',
        suppressBlockers: false,
      };
  }
}
