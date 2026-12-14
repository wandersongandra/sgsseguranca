import * as fs from 'fs';
import * as path from 'path';

const repositoryRoot = path.resolve(__dirname, '../../../../');
const allowedHosts = new Set([
  'db.invalid',
  'host',
  'localhost',
  '127.0.0.1',
  '::1',
]);
const excludedFixtureSpecs = [
  {
    pattern: String.raw`^backend/src/modules/disaster-recovery/dr-backup-manifest\.contract\.spec\.ts$`,
    relativePath:
      'backend/src/modules/disaster-recovery/dr-backup-manifest.contract.spec.ts',
    filePath: path.resolve(
      repositoryRoot,
      'backend/src/modules/disaster-recovery/dr-backup-manifest.contract.spec.ts',
    ),
  },
  {
    pattern: String.raw`^backend/src/modules/disaster-recovery/disaster-recovery-cli\.util\.spec\.ts$`,
    relativePath:
      'backend/src/modules/disaster-recovery/disaster-recovery-cli.util.spec.ts',
    filePath: path.resolve(
      repositoryRoot,
      'backend/src/modules/disaster-recovery/disaster-recovery-cli.util.spec.ts',
    ),
  },
  {
    pattern: String.raw`^backend/src/shared/database/privileged-db\.service\.spec\.ts$`,
    relativePath: 'backend/src/shared/database/privileged-db.service.spec.ts',
    filePath: path.resolve(
      repositoryRoot,
      'backend/src/shared/database/privileged-db.service.spec.ts',
    ),
  },
  {
    pattern: String.raw`^backend/src/shared/database/db-ssl\.util\.spec\.ts$`,
    relativePath: 'backend/src/shared/database/db-ssl.util.spec.ts',
    filePath: path.resolve(
      repositoryRoot,
      'backend/src/shared/database/db-ssl.util.spec.ts',
    ),
  },
] as const;

type FixtureFinding = {
  line: number;
  reason: 'invalid-uri' | 'host-not-allowed' | 'password-too-long';
};

function listedSpecExclusions(): string[] {
  const exclusions = fs.readFileSync(
    path.join(repositoryRoot, '.github/trufflehog-exclude.txt'),
    'utf8',
  );

  return exclusions
    .split(/\r?\n/)
    .filter((entry) => entry.includes('.spec') || entry.includes('\\.spec'));
}

function inspectDsnFixtures(source: string): FixtureFinding[] {
  const findings: FixtureFinding[] = [];
  const lines = source.split(/\r?\n/);
  const dsnPattern = /postgres(?:ql)?:\/\/[^\s'"`<>]+/gi;

  lines.forEach((line, index) => {
    for (const match of line.match(dsnPattern) ?? []) {
      const value = match.replace(/[)\]},;.]+$/, '');
      let parsed: URL;

      try {
        parsed = new URL(value);
      } catch {
        findings.push({ line: index + 1, reason: 'invalid-uri' });
        continue;
      }

      const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (
        !allowedHosts.has(host) &&
        !host.endsWith('.invalid') &&
        !host.endsWith('.test')
      ) {
        findings.push({ line: index + 1, reason: 'host-not-allowed' });
      }

      let password = parsed.password;
      try {
        password = decodeURIComponent(password);
      } catch {
        findings.push({ line: index + 1, reason: 'invalid-uri' });
        continue;
      }

      if (password.length > 12) {
        findings.push({ line: index + 1, reason: 'password-too-long' });
      }
    }
  });

  return findings;
}

describe('excluded synthetic secret fixtures', () => {
  it('keeps every excluded spec DSN on a reserved local host with a short password', () => {
    expect(listedSpecExclusions()).toEqual(
      excludedFixtureSpecs.map(({ pattern }) => pattern),
    );

    const findings = excludedFixtureSpecs.flatMap(
      ({ relativePath, filePath: fixturePath }) => {
        expect(fixturePath.startsWith(`${repositoryRoot}${path.sep}`)).toBe(
          true,
        );
        expect(fs.existsSync(fixturePath)).toBe(true);

        return inspectDsnFixtures(fs.readFileSync(fixturePath, 'utf8')).map(
          (finding) => ({ path: relativePath, ...finding }),
        );
      },
    );

    expect(findings).toEqual([]);
  });

  it('detects a DSN with a non-allowed host built from parts', () => {
    const uri = [
      'postgresql:',
      '//',
      'synthetic',
      ':',
      'x',
      '@',
      ['external', '.example'].join(''),
      '/database',
    ].join('');

    expect(inspectDsnFixtures(uri)).toEqual([
      { line: 1, reason: 'host-not-allowed' },
    ]);
  });

  it('rejects a fixture password longer than twelve characters', () => {
    const uri = [
      'postgresql:',
      '//',
      'synthetic:',
      'x'.repeat(13),
      '@host/database',
    ].join('');

    expect(inspectDsnFixtures(uri)).toEqual([
      { line: 1, reason: 'password-too-long' },
    ]);
  });
});
