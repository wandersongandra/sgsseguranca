import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildPetExtensionPrefill,
  CLOSED_PT_STATUSES,
  computePetAccessState,
  formatCountLabel,
  formatPetAirLimitsSummary,
  getPetAccessTypeLabel,
  getPtReadinessDisplay,
  isClosedPtStatus,
  resolvePetLimits,
} from './pt-display';

describe('pt-display parity', () => {
  it('mantém paridade byte-a-byte com backend/src/modules/pts/pt-display.ts', () => {
    const backendPath = join(
      process.cwd(),
      '..',
      'backend',
      'src',
      'modules',
      'pts',
      'pt-display.ts',
    );
    const frontendPath = join(process.cwd(), 'src', 'lib', 'pt-display.ts');
    const backendSource = readFileSync(backendPath, 'utf8').replace(/\r\n/g, '\n');
    const frontendSource = readFileSync(frontendPath, 'utf8').replace(/\r\n/g, '\n');
    expect(frontendSource).toBe(backendSource);
  });
});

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
      statusLabel: 'Bloqueada',
      releaseLabel: 'Com bloqueios',
      stepPillLabel: 'Há bloqueios de fechamento',
      headline: 'Pendências antes da liberação',
      suppressBlockers: false,
    });

    const ready = getPtReadinessDisplay('Pendente', true);
    expect(ready).toMatchObject({
      isClosed: false,
      ready: true,
      tone: 'success',
      statusLabel: 'Pronta',
      releaseLabel: 'Liberável',
      stepPillLabel: 'Pronta para liberar',
      headline: 'PT pronta para revisão final',
      suppressBlockers: false,
    });
  });

  it('oculta bloqueios e preserva semântica segura para cada status fechado', () => {
    const approved = getPtReadinessDisplay('Aprovada', false);
    expect(approved).toMatchObject({
      isClosed: true,
      ready: true,
      tone: 'success',
      statusLabel: 'Aprovada',
      releaseLabel: 'Aprovada',
      stepPillLabel: 'Aprovada',
      headline: 'PT aprovada',
      suppressBlockers: true,
    });

    const closed = getPtReadinessDisplay('Encerrada', true);
    expect(closed).toMatchObject({
      isClosed: true,
      ready: false,
      tone: 'neutral',
      statusLabel: 'Encerrada',
      releaseLabel: 'Encerrada',
      stepPillLabel: 'Encerrada',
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
      expect(display.statusLabel).toBe('Expirada');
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
      expect(display.statusLabel).toBe('Cancelada');
      expect(display.releaseLabel).toBe('Cancelada');
      expect(display.suppressBlockers).toBe(true);
    }
  });
});

describe('formatPetAirLimitsSummary', () => {
  it('escreve limites NR-33 por extenso com vírgula decimal e aplica limites mais restritivos da empresa', () => {
    expect(formatPetAirLimitsSummary()).toBe(
      'O₂ de 19,5% a 23,0% · inflamáveis abaixo de 10% do LIE · CO até 39 ppm · H₂S até 8 ppm',
    );
    expect(
      formatPetAirLimitsSummary(
        resolvePetLimits({
          petO2MinPercent: 20,
          petO2MaxPercent: 22.5,
          petMaxLelPercent: 5,
          petMaxCoPpm: 25,
          petMaxH2sPpm: 4,
        }),
      ),
    ).toBe('O₂ de 20,0% a 22,5% · inflamáveis abaixo de 5% do LIE · CO até 25 ppm · H₂S até 4 ppm');
  });
});

describe('computePetAccessState & buildPetExtensionPrefill', () => {
  it('computa contagem dentro/fora e pré-preenche b e d corretamente no espelho frontend', () => {
    expect(getPetAccessTypeLabel('abandono')).toBe('Abandono');
    const summary = computePetAccessState([
      {
        id: '1',
        tipo: 'entrada',
        executante_id: 'u1',
        executante: { id: 'u1', nome: 'Operário A' },
        registrado_em: '2026-12-29T12:00:00.000Z',
      },
      {
        id: '2',
        tipo: 'abandono',
        motivo: 'Gás acima do limite',
        registrado_em: '2026-12-29T13:00:00.000Z',
      },
    ]);
    expect(summary.headcount).toBe(1);
    expect(summary.operacaoStatus).toBe('abandono');
    const prefill = buildPetExtensionPrefill([
      {
        id: '1',
        tipo: 'entrada',
        executante_id: 'u1',
        executante: { id: 'u1', nome: 'Operário A' },
        registrado_em: '2026-12-29T12:00:00.000Z',
      },
      {
        id: '2',
        tipo: 'abandono',
        motivo: 'Gás acima do limite',
        registrado_em: '2026-12-29T13:00:00.000Z',
      },
    ]);
    expect(prefill.intervalos_parada_retomada).toContain('Abandono');
    expect(prefill.intervalos_parada_retomada).toContain('Gás acima do limite');
    expect(prefill.intervalos_parada_retomada).not.toContain('em aberto');
    expect(prefill.intervalos_parada_retomada).not.toContain('–');
    expect(summary.hasAbandono).toBe(true);
    expect(prefill.continuidade_e_substituicoes).toContain('Operário A');
  });
});
