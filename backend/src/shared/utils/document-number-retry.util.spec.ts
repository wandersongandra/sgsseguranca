import {
  DOCUMENT_NUMBER_MAX_ATTEMPTS,
  documentNumberRetryDelayMs,
} from './document-number-retry.util';

describe('document number retry', () => {
  it('cresce com a tentativa e fica entre 1x e 3x da base', () => {
    expect(documentNumberRetryDelayMs(1, () => 0)).toBe(15);
    expect(documentNumberRetryDelayMs(1, () => 1)).toBe(45);
    expect(documentNumberRetryDelayMs(4, () => 0)).toBe(60);
    expect(documentNumberRetryDelayMs(4, () => 1)).toBe(180);
  });

  it('limita a espera total a pouco mais de um segundo', () => {
    let worstCase = 0;
    for (
      let attempt = 1;
      attempt < DOCUMENT_NUMBER_MAX_ATTEMPTS;
      attempt += 1
    ) {
      worstCase += documentNumberRetryDelayMs(attempt, () => 1);
    }
    expect(worstCase).toBeLessThanOrEqual(1_300);
  });
});
