import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  formatCountLabel,
  formatPetAirLimitsSummary,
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
});
