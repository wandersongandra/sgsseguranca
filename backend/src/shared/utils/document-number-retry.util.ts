/**
 * Server-generated document numbers (RDO, CAT, service order) are computed as
 * "highest existing + 1" and guarded by a unique index per company. Requests
 * that run at the same time compute the same value; the losers recompute and
 * try again. Without a pause they retried in lockstep and collided again, so
 * a burst of five simultaneous emissions already exhausted three attempts.
 * A short random wait that grows with the attempt spreads the retries: a burst
 * of N requests settles in about N rounds.
 */
export const DOCUMENT_NUMBER_MAX_ATTEMPTS = 8;

/** Wait before retry `attempt` (1-based): between 1x and 3x of 15 ms * attempt. */
export function documentNumberRetryDelayMs(
  attempt: number,
  random: () => number = Math.random,
): number {
  const base = 15 * Math.max(1, attempt);
  return Math.round(base + random() * base * 2);
}

export function waitBeforeDocumentNumberRetry(attempt: number): Promise<void> {
  return new Promise((resolve) =>
    setTimeout(resolve, documentNumberRetryDelayMs(attempt)),
  );
}
