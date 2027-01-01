import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const sourceRoots = [join(process.cwd(), 'app'), join(process.cwd(), 'src')];
const dateOnlyUtcPattern =
  /toISOString\s*\(\s*\)\s*\.\s*(?:slice\s*\(\s*0\s*,\s*10\s*\)|split\s*\(\s*["']T["']\s*\)\s*\[\s*0\s*\])/;

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filePath = join(directory, entry.name);
    if (entry.isDirectory()) return listSourceFiles(filePath);
    if (
      !/\.(?:ts|tsx)$/.test(entry.name) ||
      /\.(?:test|spec)\.(?:ts|tsx)$/.test(entry.name)
    ) {
      return [];
    }
    return [filePath];
  });
}

describe('civil date source guard', () => {
  it('does not derive a civil date from UTC ISO serialization', () => {
    const violations = sourceRoots.flatMap((root) =>
      listSourceFiles(root).flatMap((filePath) => {
        const source = readFileSync(filePath, 'utf8');
        return dateOnlyUtcPattern.test(source)
          ? [relative(process.cwd(), filePath)]
          : [];
      }),
    );

    expect(violations).toEqual([]);
  });
});
