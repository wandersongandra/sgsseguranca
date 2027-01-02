import type { InternalAxiosRequestConfig } from "axios";
import { createStableId } from "./stable-id";

export const IDEMPOTENCY_HEADER_NAME = "x-idempotency-key" as const;

/** Endereços em que um POST repetido criaria um segundo registro. */
const CREATES_RECORD = new RegExp(
  "^/(?:" +
    [
      "(?:activities|aprs|arrs|audits|cats|checklists|corrective-actions|dds|dids|epi-assignments|epis|machines|medical-exams|nonconformities|photographic-reports|pts|rdos|risks|service-orders|sites|tools|trainings|users)",
      "expenses/reports(?:/[^/]+/(?:items|advances))?",
      "pts/[^/]+/(?:acessos|atmospheric-readings)",
    ].join("|") +
    ")$",
);
const MAX_UNANSWERED = 20;

type SubmissionConfig = InternalAxiosRequestConfig & { submission?: string };

/** Conteúdo enviado → chave, enquanto não se sabe se o servidor gravou. */
const unanswered = new Map<string, string>();

/**
 * Quando a resposta se perde (queda do sinal, tempo esgotado), a pessoa salva
 * de novo sem saber que já gravou. O mesmo conteúdo, no mesmo endereço, leva a
 * mesma chave até o servidor responder, e não cria outro registro.
 */
export function attachSubmissionKey(
  config: SubmissionConfig,
  path: string,
  companyId: unknown,
): void {
  if (
    config.method?.toLowerCase() !== "post" ||
    !CREATES_RECORD.test(path) ||
    config.headers.has(IDEMPOTENCY_HEADER_NAME) ||
    config.data instanceof FormData
  ) {
    return;
  }

  const submission = JSON.stringify([companyId, path, config.data]);
  const key = unanswered.get(submission) ?? createStableId();
  unanswered.delete(submission);
  unanswered.set(submission, key);
  const [oldest] = unanswered.keys();
  if (unanswered.size > MAX_UNANSWERED && oldest) unanswered.delete(oldest);

  config.submission = submission;
  config.headers.set(IDEMPOTENCY_HEADER_NAME, key);
}

/** O servidor disse se gravou ou recusou: o próximo envio é outro registro. */
export function settleSubmission(
  { submission }: SubmissionConfig,
  status: number | undefined,
  code?: string,
): void {
  const stillUnknown =
    !status ||
    status >= 500 ||
    status === 401 ||
    code === "IDEMPOTENCY_IN_PROGRESS";
  if (submission && !stillUnknown) unanswered.delete(submission);
}
