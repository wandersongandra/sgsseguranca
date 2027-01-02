import { ModulesContainer } from '@nestjs/core';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HealthController } from '../../src/modules/health/health.controller';
import { describeFlows, useFlowKit } from './flow-kit';

const SRC = join(__dirname, '../../src');

/** Classe → campos do construtor marcados com `@Optional()`. */
function optionalDependencies(dir = SRC, found = new Map<string, string[]>()) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      optionalDependencies(path, found);
      continue;
    }
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) {
      continue;
    }
    const source = readFileSync(path, 'utf8');
    for (const match of source.matchAll(
      /@Optional\(\)(?:(?!@Optional\(\))[\s\S])*?(?:private|protected|public)\s+(?:readonly\s+)?(\w+)\??:/g,
    )) {
      const className = [
        ...source.slice(0, match.index).matchAll(/class (\w+)/g),
      ].at(-1)?.[1];
      if (className) {
        found.set(className, [...(found.get(className) ?? []), match[1]]);
      }
    }
  }
  return found;
}

describeFlows('Fluxos — saúde do sistema', () => {
  const kit = useFlowKit('saude');

  /**
   * A verificação de saúde respondia que as filas estavam em ordem sem nunca
   * consultá-las: o módulo não as recebia, e o `@Optional()` escondia isso.
   */
  it('a verificação de saúde consulta as filas de e-mail e de PDF', async () => {
    const queues = kit.getService(HealthController) as unknown as {
      mailQueue?: { name: string; getWaitingCount: () => Promise<number> };
      pdfQueue?: { name: string; getWaitingCount: () => Promise<number> };
    };

    expect(queues.mailQueue?.name).toBe('mail');
    expect(queues.pdfQueue?.name).toBe('pdf-generation');
    await expect(queues.mailQueue?.getWaitingCount()).resolves.toEqual(
      expect.any(Number),
    );
  });

  it('nenhuma dependência opcional falta com o sistema completo', () => {
    const optional = optionalDependencies();
    expect(optional.size).toBeGreaterThan(15);

    const missing = new Set<string>();
    const seen = new Set<string>();
    const modules = kit.getService<ModulesContainer>(ModulesContainer);
    for (const module of modules.values()) {
      for (const group of [
        module.providers,
        module.controllers,
        module.injectables,
      ]) {
        for (const wrapper of group.values()) {
          const instance = wrapper.instance as Record<string, unknown> | null;
          const className = instance?.constructor?.name ?? '';
          for (const field of optional.get(className) ?? []) {
            seen.add(className);
            if (!instance?.[field]) missing.add(`${className}.${field}`);
          }
        }
      }
    }

    expect([...missing]).toEqual([]);
    expect(seen.size).toBe(optional.size);
  });
});
