/**
 * @jest-environment node
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { ALLOWED_API_PREFIXES } from './backend-proxy';

const frontendRoot = path.resolve(__dirname, '../../..');

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) ? [full] : [];
  });
}

/** Chamadas à API com o caminho escrito no próprio código. */
const API_CALL =
  /(?:\b(?:api|refreshClient)\.(?:get|post|put|patch|delete)(?:<[^()]*?>)?\(|buildApiUrl\(|resolvePublicUrl\(|downloadExcel\()\s*(['"`])\/([a-z][a-z0-9-]*)/g;

describe('prefixos aceitos pelo proxy', () => {
  it('cobrem todas as rotas que o frontend chama', () => {
    const used = new Map<string, string>();
    for (const file of [
      ...sourceFiles(path.join(frontendRoot, 'src')),
      ...sourceFiles(path.join(frontendRoot, 'app')),
    ]) {
      for (const match of readFileSync(file, 'utf8').matchAll(API_CALL)) {
        const prefix = match[2];
        if (prefix) used.set(prefix, path.relative(frontendRoot, file));
      }
    }

    // Garante que a varredura continua encontrando as chamadas.
    expect(used.size).toBeGreaterThan(30);
    expect([...used].filter(([prefix]) => !ALLOWED_API_PREFIXES.has(prefix))).toEqual([]);
  });
});
