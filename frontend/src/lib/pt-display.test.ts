import {
  CLOSED_PT_STATUSES,
  formatCountLabel,
  getPtReadinessDisplay,
  isClosedPtStatus,
} from './pt-display';

describe('formatCountLabel', () => {
  it('formata singular e plural corretamente para 0, 1 e 2', () => {
    expect(
      formatCountLabel(0, 'item de checklist sem resposta', 'itens de checklist sem resposta'),
    ).toBe('0 itens de checklist sem resposta');
    expect(
      formatCountLabel(1, 'item de checklist sem resposta', 'itens de checklist sem resposta'),
    ).toBe('1 item de checklist sem resposta');
    expect(
      formatCountLabel(2, 'item de checklist sem resposta', 'itens de checklist sem resposta'),
    ).toBe('2 itens de checklist sem resposta');

    expect(formatCountLabel(0, 'assinatura pendente', 'assinaturas pendentes')).toBe(
      '0 assinaturas pendentes',
    );
    expect(formatCountLabel(1, 'assinatura pendente', 'assinaturas pendentes')).toBe(
      '1 assinatura pendente',
    );
    expect(formatCountLabel(2, 'assinatura pendente', 'assinaturas pendentes')).toBe(
      '2 assinaturas pendentes',
    );

    expect(formatCountLabel(0, 'bloqueio', 'bloqueios')).toBe('0 bloqueios');
    expect(formatCountLabel(1, 'bloqueio', 'bloqueios')).toBe('1 bloqueio');
    expect(formatCountLabel(2, 'bloqueio', 'bloqueios')).toBe('2 bloqueios');
  });
});

describe('isClosedPtStatus', () => {
  it('identifica apenas os status encerrados de PT', () => {
    for (const status of CLOSED_PT_STATUSES) {
      expect(isClosedPtStatus(status)).toBe(true);
    }
    expect(isClosedPtStatus('Pendente')).toBe(false);
    expect(isClosedPtStatus(null)).toBe(false);
    expect(isClosedPtStatus(undefined)).toBe(false);
  });
});

describe('getPtReadinessDisplay', () => {
  it('mantém Pendente com prontidão e bloqueios inalterados', () => {
    const blocked = getPtReadinessDisplay('Pendente', false);
    expect(blocked).toMatchObject({
      isClosed: false,
      ready: false,
      tone: 'warning',
      releaseLabel: 'Bloqueada',
      tableLabel: 'Com bloqueios',
      headline: 'Há bloqueios de fechamento',
      suppressBlockers: false,
    });

    const ready = getPtReadinessDisplay('Pendente', true);
    expect(ready).toMatchObject({
      isClosed: false,
      ready: true,
      tone: 'success',
      releaseLabel: 'Pronta',
      tableLabel: 'Liberável',
      headline: 'Pronta para liberar',
      suppressBlockers: false,
    });
  });

  it('oculta bloqueios e preserva semântica segura para cada status fechado', () => {
    const approved = getPtReadinessDisplay('Aprovada', false);
    expect(approved).toMatchObject({
      isClosed: true,
      ready: true,
      tone: 'success',
      releaseLabel: 'Aprovada',
      tableLabel: 'Aprovada',
      headline: 'PT aprovada',
      suppressBlockers: true,
    });

    const closed = getPtReadinessDisplay('Encerrada', true);
    expect(closed).toMatchObject({
      isClosed: true,
      ready: false,
      tone: 'neutral',
      releaseLabel: 'Encerrada',
      tableLabel: 'Encerrada',
      headline: 'PT encerrada',
      suppressBlockers: true,
    });

    const expiredWhenReady = getPtReadinessDisplay('Expirada', true);
    const expiredWhenNotReady = getPtReadinessDisplay('Expirada', false);
    for (const display of [expiredWhenReady, expiredWhenNotReady]) {
      expect(display.isClosed).toBe(true);
      expect(display.ready).toBe(false);
      expect(display.tone).toBe('warning');
      expect(display.tone).not.toBe('success');
      expect(display.releaseLabel).toBe('Expirada');
      expect(display.suppressBlockers).toBe(true);
    }

    const cancelledWhenReady = getPtReadinessDisplay('Cancelada', true);
    const cancelledWhenNotReady = getPtReadinessDisplay('Cancelada', false);
    for (const display of [cancelledWhenReady, cancelledWhenNotReady]) {
      expect(display.isClosed).toBe(true);
      expect(display.ready).toBe(false);
      expect(display.tone).toBe('danger');
      expect(display.tone).not.toBe('success');
      expect(display.releaseLabel).toBe('Cancelada');
      expect(display.suppressBlockers).toBe(true);
    }
  });
});
