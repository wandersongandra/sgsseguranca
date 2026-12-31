import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildPetExtensionPrefill,
  computePetAccessState,
  formatCountLabel,
  formatPetAirLimitsSummary,
  getPetAccessTypeLabel,
  getPtReadinessDisplay,
  isClosedPtStatus,
  resolvePetLimits,
} from './pt-display';

describe('pt-display (backend mirror & parity)', () => {
  it('mantém paridade byte-a-byte com frontend/src/lib/pt-display.ts', () => {
    const backendPath = join(
      process.cwd(),
      'src',
      'modules',
      'pts',
      'pt-display.ts',
    );
    const frontendPath = join(
      process.cwd(),
      '..',
      'frontend',
      'src',
      'lib',
      'pt-display.ts',
    );

    const backendSource = readFileSync(backendPath, 'utf8').replace(
      /\r\n/g,
      '\n',
    );
    const frontendSource = readFileSync(frontendPath, 'utf8').replace(
      /\r\n/g,
      '\n',
    );

    expect(backendSource).toBe(frontendSource);
  });

  it('formata singular/plural e status encerrados no backend', () => {
    expect(formatCountLabel(1, 'bloqueio', 'bloqueios')).toBe('1 bloqueio');
    expect(formatCountLabel(2, 'bloqueio', 'bloqueios')).toBe('2 bloqueios');
    expect(isClosedPtStatus('Encerrada')).toBe(true);
    expect(isClosedPtStatus('Pendente')).toBe(false);
    expect(getPtReadinessDisplay('Expirada', true).ready).toBe(false);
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
    ).toBe(
      'O₂ de 20,0% a 22,5% · inflamáveis abaixo de 5% do LIE · CO até 25 ppm · H₂S até 4 ppm',
    );
  });

  it('calcula headcount, intervalos e pré-preenchimento de prorrogação ignorando eventos corrigidos', () => {
    expect(getPetAccessTypeLabel('saida')).toBe('Saída');
    expect(getPetAccessTypeLabel('correcao')).toBe('Correção');

    const empty = computePetAccessState([]);
    expect(empty.headcount).toBe(0);
    expect(empty.operacaoStatus).toBe('aberta');
    expect(buildPetExtensionPrefill([])).toEqual({
      intervalos_parada_retomada: '',
      continuidade_e_substituicoes: '',
    });

    const timeline = [
      {
        id: '1',
        tipo: 'entrada' as const,
        executante_id: 'u1',
        executante: { id: 'u1', nome: 'Trabalhador Um', funcao: 'Soldador' },
        registrado_em: '2026-12-29T12:05:00.000Z',
      },
      {
        id: '2',
        tipo: 'entrada' as const,
        executante_id: 'u2',
        executante: {
          id: 'u2',
          nome: 'Trabalhador Dois',
          funcao: 'Caldeireiro',
        },
        registrado_em: '2026-12-29T12:07:00.000Z',
      },
      {
        id: '3',
        tipo: 'correcao' as const,
        referencia_acesso_id: '2',
        motivo: 'Lançamento duplicado',
        registrado_em: '2026-12-29T12:08:00.000Z',
      },
      {
        id: '4',
        tipo: 'parada' as const,
        motivo: 'Almoço da equipe',
        registrado_em: '2026-12-29T15:00:00.000Z',
      },
      {
        id: '5',
        tipo: 'retomada' as const,
        registrado_em: '2026-12-29T16:00:00.000Z',
      },
    ];
    const summary = computePetAccessState(timeline);
    expect(summary.headcount).toBe(1);
    expect(summary.dentro).toHaveLength(1);
    expect(summary.dentro[0].executante_id).toBe('u1');
    expect(summary.operacaoStatus).toBe('aberta');
    expect(summary.intervalosParadaRetomada).toEqual([
      {
        tipo: 'parada',
        inicio_em: '2026-12-29T15:00:00.000Z',
        fim_em: '2026-12-29T16:00:00.000Z',
        motivo: 'Almoço da equipe',
        duracao_minutos: 60,
      },
    ]);
    expect(summary.correctionByTargetId.get('2')?.motivo).toBe(
      'Lançamento duplicado',
    );

    const prefill = buildPetExtensionPrefill(timeline);
    expect(prefill.intervalos_parada_retomada).toContain('Parada');
    expect(prefill.intervalos_parada_retomada).toContain('12:00');
    expect(prefill.intervalos_parada_retomada).toContain('13:00');
    expect(prefill.intervalos_parada_retomada).toContain('Almoço da equipe');
    expect(prefill.continuidade_e_substituicoes).toContain(
      '1 entrada registrada',
    );
    expect(prefill.continuidade_e_substituicoes).toContain('Trabalhador Um');
    expect(prefill.continuidade_e_substituicoes).not.toContain(
      'Trabalhador Dois',
    );
  });
});
