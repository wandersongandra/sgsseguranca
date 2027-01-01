import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const sourceRoots = [join(process.cwd(), 'app'), join(process.cwd(), 'src')];
/** Tira o dia (10) ou o dia com hora (16) do texto em UTC. */
const utcTextPattern =
  /toISOString\s*\(\s*\)\s*\.\s*(?:slice\s*\(\s*0\s*,\s*1[06]\s*\)|split\s*\(\s*["']T["']\s*\)\s*\[\s*0\s*\])/;

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filePath = join(directory, entry.name);
    if (entry.isDirectory()) return listSourceFiles(filePath);
    if (!/\.(?:ts|tsx)$/.test(entry.name) || /\.(?:test|spec)\.(?:ts|tsx)$/.test(entry.name)) {
      return [];
    }
    return [filePath];
  });
}

describe('datas e horas que o usuário vê', () => {
  it('não saem do texto em UTC', () => {
    const violations = sourceRoots.flatMap((root) =>
      listSourceFiles(root).flatMap((filePath) => {
        const source = readFileSync(filePath, 'utf8');
        return utcTextPattern.test(source) ? [relative(process.cwd(), filePath)] : [];
      }),
    );

    expect(violations).toEqual([]);
  });
});
