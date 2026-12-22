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

    // A galeria usa o gerador real do RDO em vez de montar blocos de assinatura manuais
    expect(source).toContain('generateRdoPdf(');
    expect(source).not.toContain('drawRdoBlueprint(');

    // Nenhuma linha manual de role com CPF pode formatar CPF completo
    const homologSignatureRoles =
      source.match(/role:\s*`[^`]*CPF[^`]*`/gi) ?? [];
    for (const block of homologSignatureRoles) {
      expect(block).toContain('maskCpfForPdf(');
      expect(block).not.toContain('formatCpf(');
    }

    // No gerador real de RDO, toda linha de role com CPF usa maskCpfForPdf
    const rdoGeneratorPath = path.join(
      repoRoot,
      'frontend/src/lib/pdf/rdoGenerator.ts',
    );
    const rdoSource = fs.readFileSync(rdoGeneratorPath, 'utf8');
    const rdoRoleBlocks = rdoSource.match(/role:\s*`[^`]*CPF[^`]*`/gi) ?? [];
    expect(rdoRoleBlocks.length).toBeGreaterThanOrEqual(2);
    for (const block of rdoRoleBlocks) {
      expect(block).toContain('maskCpfForPdf(');
      expect(block).not.toContain('formatCpf(');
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
