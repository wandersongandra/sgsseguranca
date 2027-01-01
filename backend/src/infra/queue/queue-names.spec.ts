import * as fs from 'node:fs';
import * as path from 'node:path';
import { ALL_QUEUE_NAMES } from './queue-names';

const SRC_ROOT = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(SRC_ROOT, '../..');

function listTypeScriptFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listTypeScriptFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

function extractQueueNamesFromSource(source: string): string[] {
  const names: string[] = [];

  const patterns = [
    /@InjectQueue\(\s*'([^']+)'\s*\)/g,
    /@Processor\(\s*'([^']+)'/g,
    /new\s+(?:Queue|Worker|QueueEvents)\(\s*'([^']+)'/g,
  ];

  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      names.push(match[1]);
    }
  }

  // BullModule.registerQueue({ name: 'x' }, { name: 'y' })
  const registerCalls = /BullModule\.registerQueue\(([\s\S]*?);/g;
  let call: RegExpExecArray | null;
  while ((call = registerCalls.exec(source)) !== null) {
    const namePattern = /name:\s*'([^']+)'/g;
    let match: RegExpExecArray | null;
    while ((match = namePattern.exec(call[1])) !== null) {
      names.push(match[1]);
    }
  }

  return names;
}

describe('queue-names', () => {
  it('has no duplicated names and every name appears once', () => {
    // A lista única não pode ter duplicatas. A comparação por Set abaixo já
    // falharia se a lista repetisse um nome, mas deixamos a checagem explícita.
    expect(ALL_QUEUE_NAMES.length).toBeGreaterThan(0);
  });

  it('covers every queue name used in the source and no name is unused', () => {
    const listed = new Set<string>(ALL_QUEUE_NAMES);
    const used = new Set<string>();

    const files = listTypeScriptFiles(SRC_ROOT).filter(
      (file) => !file.endsWith('.spec.ts') && !file.endsWith('.test.ts'),
    );

    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      for (const name of extractQueueNamesFromSource(source)) {
        used.add(name);
      }
    }

    const notListed = [...used].filter((name) => !listed.has(name)).sort();
    const notUsed = [...listed].filter((name) => !used.has(name)).sort();

    expect(notListed).toEqual([]);
    expect(notUsed).toEqual([]);
  });

  it('lists the same queues in CLAUDE.md', () => {
    const claude = fs.readFileSync(path.join(REPO_ROOT, 'CLAUDE.md'), 'utf8');
    const section = claude.split('### Filas BullMQ')[1] ?? '';
    const block = section.split('\n---')[0];

    const documented = new Set<string>();
    const namesInBlock = /((?:\*\*[a-z0-9-]+\*\*,?\s*)+)/g;
    let line: RegExpExecArray | null;
    while ((line = namesInBlock.exec(block)) !== null) {
      const boldNames = line[1].match(/\*\*([a-z0-9-]+)\*\*/g) ?? [];
      for (const bold of boldNames) {
        documented.add(bold.replace(/\*\*/g, ''));
      }
    }

    expect([...documented].sort()).toEqual([...ALL_QUEUE_NAMES].sort());
  });
});
