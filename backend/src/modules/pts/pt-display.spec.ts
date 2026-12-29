import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  formatCountLabel,
  getPtReadinessDisplay,
  isClosedPtStatus,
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
  });
});
