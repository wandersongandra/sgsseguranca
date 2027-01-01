import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type LockPackage = {
  version?: string;
};

type NpmLock = {
  packages: Record<string, LockPackage>;
};

function readBackendLock(): NpmLock {
  return JSON.parse(
    readFileSync(resolve(__dirname, '../../package-lock.json'), 'utf8'),
  ) as NpmLock;
}

describe('dependency security contract', () => {
  it('keeps glob-family fixes without accepting the parked ts-loader major', () => {
    const packages = readBackendLock().packages;

    expect(packages['node_modules/glob']?.version).toBe('14.0.6');
    expect(packages['node_modules/minimatch']?.version).toBe('11.0.31');
    expect(
      packages['node_modules/@isaacs/nonrecursive-glob-match']?.version,
    ).toBe('1.1.14');
    expect(packages['node_modules/ts-loader']?.version).toMatch(/^9\./);
  });
});
