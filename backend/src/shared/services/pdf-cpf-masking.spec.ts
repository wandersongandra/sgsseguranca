import * as fs from 'node:fs';
import * as path from 'node:path';

describe('PDF signature CPF masking guard', () => {
  const repoRoot = path.resolve(__dirname, '../../../..');

  it('never prints a full CPF in signature blocks of the gallery homologation fixture while keeping employee dossier identification CPF', () => {
    const homologationPath = path.join(
      repoRoot,
      'backend/scripts/generate-pdf-homologation.ts',
    );
    const source = fs.readFileSync(homologationPath, 'utf8');

    // Signature role lines must use maskCpfForPdf, never formatCpf
    const signatureRoleLines = source
      .split(/\r?\n/)
      .filter((line) => /role:\s*`.*CPF/i.test(line));
    expect(signatureRoleLines.length).toBeGreaterThanOrEqual(5);
    for (const line of signatureRoleLines) {
      expect(line).toContain('maskCpfForPdf(');
      expect(line).not.toContain('formatCpf(');
    }

    // Employee dossier identification field must keep formatCpf
    expect(source).toMatch(/cpf:\s*formatCpf\(syntheticCpfValue\)/);
  });

  it('keeps maskCpfForPdf production format as ***.***.***-XX', () => {
    const rdoGeneratorPath = path.join(
      repoRoot,
      'frontend/src/lib/pdf/rdoGenerator.ts',
    );
    const source = fs.readFileSync(rdoGeneratorPath, 'utf8');
    expect(source).toContain('return `***.***.***-${digits.slice(-2)}`;');
  });
});
