import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { jsPDF } from 'jspdf';

function listSourceFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const filePath = join(root, entry.name);
    if (entry.isDirectory()) return listSourceFiles(filePath);
    if (!/\.(?:ts|tsx)$/.test(entry.name)) return [];
    if (/\.(?:spec|test)\.(?:ts|tsx)$/.test(entry.name)) return [];
    return [filePath];
  });
}

function productionJsPdfOptions(): Array<{
  filePath: string;
  options: string;
}> {
  const repositoryRoot = resolve(__dirname, '../../../../');
  const sourceRoots = [
    join(repositoryRoot, 'backend/src'),
    join(repositoryRoot, 'frontend/src'),
  ];
  const instances: Array<{ filePath: string; options: string }> = [];
  const pattern = /new\s+jsPDF\s*\(\s*\{([\s\S]*?)\}\s*\)/g;

  for (const sourceRoot of sourceRoots) {
    for (const filePath of listSourceFiles(sourceRoot)) {
      const source = readFileSync(filePath, 'utf8');
      for (const match of source.matchAll(pattern)) {
        instances.push({ filePath, options: match[1] ?? '' });
      }
    }
  }

  return instances;
}

describe('PDF compression contract', () => {
  it('every production jsPDF instance explicitly enables compression', () => {
    const missingCompression = productionJsPdfOptions().filter(
      ({ options }) => !/\bcompress\s*:\s*true\b/.test(options),
    );

    expect(missingCompression).toEqual([]);
  });

  it('compress:true reduces the size of a repeated-content PDF', () => {
    const buildSize = (compress: boolean) => {
      const doc = new jsPDF({ unit: 'pt', format: 'a4', compress });
      for (let page = 0; page < 12; page += 1) {
        for (let line = 0; line < 55; line += 1) {
          doc.text(
            `Linha repetida de conteúdo operacional para medir compressão ${line % 10}`,
            36,
            42 + line * 13,
          );
        }
        if (page < 11) doc.addPage();
      }
      const output = doc.output('arraybuffer');
      return output.byteLength;
    };

    expect(buildSize(true)).toBeLessThan(buildSize(false));
  });
});
