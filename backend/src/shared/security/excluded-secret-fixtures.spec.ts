import * as fs from 'fs';
import * as path from 'path';

const repositoryRoot = path.resolve(__dirname, '../../../../');
const allowedHosts = new Set(['host', 'localhost', '127.0.0.1', '::1']);

type FixtureFinding = {
  line: number;
  reason: 'invalid-uri' | 'host-not-allowed' | 'password-too-long';
};

function excludedSpecPaths(): string[] {
  const exclusions = fs.readFileSync(
    path.join(repositoryRoot, '.github/trufflehog-exclude.txt'),
    'utf8',
  );

  return exclusions
    .split(/\r?\n/)
    .filter((entry) => entry.includes('.spec') || entry.includes('\\.spec'))
    .map((entry) => {
      if (!entry.startsWith('^') || !entry.endsWith('\\.spec\\.ts$')) {
        throw new Error(
          'Excluded spec paths must use anchored literal regexes',
        );
      }

      const relativePath = entry.slice(1, -1).replace(/\\\./g, '.');
      const hasRegexOperators = [
        '\\',
        '*',
        '+',
        '?',
        '{',
        '}',
        '|',
        '(',
        ')',
        '[',
        ']',
      ].some((operator) => relativePath.includes(operator));

      if (
        hasRegexOperators ||
        !relativePath.startsWith('backend/') ||
        !relativePath.endsWith('.spec.ts') ||
        relativePath.split('/').includes('..')
      ) {
        throw new Error(
          'Excluded spec path is not a safe repository-relative path',
        );
      }

      return relativePath;
    });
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
    const paths = excludedSpecPaths();
    expect(paths).toHaveLength(3);

    const findings = paths.flatMap((relativePath) => {
      const fixturePath = path.resolve(repositoryRoot, relativePath);
      expect(fixturePath.startsWith(`${repositoryRoot}${path.sep}`)).toBe(true);
      expect(fs.existsSync(fixturePath)).toBe(true);

      return inspectDsnFixtures(fs.readFileSync(fixturePath, 'utf8')).map(
        (finding) => ({ path: relativePath, ...finding }),
      );
    });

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
