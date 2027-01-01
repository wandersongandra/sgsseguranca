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
  it('has at least one queue', () => {
    expect(ALL_QUEUE_NAMES.length).toBeGreaterThan(0);
    expect(new Set(ALL_QUEUE_NAMES).size).toBe(ALL_QUEUE_NAMES.length);
  });

  it('covers every queue name used in source and no name is unused', () => {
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

    expect([...used].filter((name) => !listed.has(name)).sort()).toEqual([]);
    expect([...listed].filter((name) => !used.has(name)).sort()).toEqual([]);
  });

  it('lists the same queues in CLAUDE.md', () => {
    const claude = fs.readFileSync(path.join(REPO_ROOT, 'CLAUDE.md'), 'utf8');
    const section = claude.split('### Filas BullMQ')[1] ?? '';
    const block = section.split('\n---')[0];
    const documented = new Set<string>();
    const boldNames = block.match(/\*\*([a-z0-9-]+)\*\*/g) ?? [];

    for (const bold of boldNames) {
      documented.add(bold.replace(/\*\*/g, ''));
    }

    expect([...documented].sort()).toEqual([...ALL_QUEUE_NAMES].sort());
  });
});
