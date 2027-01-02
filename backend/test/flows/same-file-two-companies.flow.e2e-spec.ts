import { createHash } from 'node:crypto';
import { describeFlows, PDF_MINIMAL, useFlowKit } from './flow-kit';

/**
 * Duas empresas podem guardar o mesmo arquivo, como o certificado de um
 * fornecedor em comum. Uma não pode impedir a outra nem ficar sabendo dela.
 */
describeFlows('Fluxos — o mesmo arquivo em duas empresas', () => {
  const kit = useFlowKit('mesmo-arquivo');

  it('cada empresa anexa o arquivo e confere a integridade do seu', async () => {
    const pdf = Buffer.concat([
      PDF_MINIMAL,
      Buffer.from('\n% arquivo em comum\n'),
    ]);
    const hash = createHash('sha256').update(pdf).digest('hex');
    const companies = [
      { actor: kit.actors.admin, name: 'a.pdf' },
      { actor: kit.actors.adminB, name: 'b.pdf' },
    ];

    for (const { actor, name } of companies) {
      await actor.post('/pdf-security/sign', {
        expect: [200, 201],
        kind: 'issue',
        attach: [
          {
            field: 'file',
            buffer: pdf,
            filename: name,
            contentType: 'application/pdf',
          },
        ],
      });
    }

    for (const { actor, name } of companies) {
      const checked = await actor.get<{ valid: boolean; originalName: string }>(
        `/pdf-security/verify/${hash}`,
        { expect: 200 },
      );
      expect(checked.body.valid).toBe(true);
      expect(checked.body.originalName).toContain(name);
    }
  });
});
