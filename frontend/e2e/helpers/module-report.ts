import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { requireRunnerEnv } from './auth-bootstrap';

export async function recordModuleCases(cases: Record<string, 'PASS' | 'FAIL'>): Promise<void> {
  const directory = requireRunnerEnv('MODULE_REPORT_DIR');
  const shard = requireRunnerEnv('MODULE_SHARD').replace(/[^0-9a-z-]/gi, '');
  const file = path.join(directory, `module-cases-shard-${shard}.json`);
  await mkdir(directory, { recursive: true });

  let current: Record<string, 'PASS' | 'FAIL'> = {};
  try {
    current = JSON.parse(await readFile(file, 'utf8')) as Record<string, 'PASS' | 'FAIL'>;
  } catch {
    current = {};
  }
  await writeFile(file, `${JSON.stringify({ ...current, ...cases }, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}
