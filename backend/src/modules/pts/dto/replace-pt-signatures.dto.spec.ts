import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ReplacePtSignaturesDto } from './replace-pt-signatures.dto';
import { CreatePtSignatureDto } from './create-pt-signature.dto';

describe('ReplacePtSignaturesDto', () => {
  it('rejeita assinaturas duplicadas para o mesmo usuário', async () => {
    const signature = {
      user_id: '11111111-1111-4111-8111-111111111111',
      signature_data: 'data:image/png;base64,AAAA',
      type: 'drawn',
    };
    const dto = plainToInstance(ReplacePtSignaturesDto, {
      signatures: [signature, { ...signature }],
    });

    const errors = await validate(dto);
    const signaturesError = errors.find(
      (error) => error.property === 'signatures',
    );

    expect(signaturesError).toBeDefined();
    expect(Object.values(signaturesError?.constraints ?? {}).join(' ')).toMatch(
      /vez|unique|duplic|distint/i,
    );
  });

  it('aceita signature_data de 150.000 caracteres e rejeita 400.001 em pt-BR (replace e create)', async () => {
    const longSig = `data:image/png;base64,${'A'.repeat(150_000 - 22)}`;
    const overLimitSig = 'A'.repeat(400_001);

    const replaceOk = plainToInstance(ReplacePtSignaturesDto, {
      signatures: [
        {
          user_id: '11111111-1111-4111-8111-111111111111',
          signature_data: longSig,
          type: 'drawn',
        },
      ],
    });
    expect(await validate(replaceOk)).toHaveLength(0);

    const replaceTooLong = plainToInstance(ReplacePtSignaturesDto, {
      signatures: [
        {
          user_id: '11111111-1111-4111-8111-111111111111',
          signature_data: overLimitSig,
          type: 'drawn',
        },
      ],
    });
    const replaceErrors = await validate(replaceTooLong);
    const replaceMsg = Object.values(
      replaceErrors[0]?.children?.[0]?.children?.[0]?.constraints ?? {},
    ).join(' ');
    expect(replaceErrors.length).toBeGreaterThan(0);
    expect(replaceMsg).toMatch(/400\.000|caracteres|assinatura/i);

    const createOk = plainToInstance(CreatePtSignatureDto, {
      signature_data: longSig,
      type: 'drawn',
    });
    expect(await validate(createOk)).toHaveLength(0);

    const createTooLong = plainToInstance(CreatePtSignatureDto, {
      signature_data: overLimitSig,
      type: 'drawn',
    });
    const createErrors = await validate(createTooLong);
    const createMsg = Object.values(createErrors[0]?.constraints ?? {}).join(
      ' ',
    );
    expect(createErrors.length).toBeGreaterThan(0);
    expect(createMsg).toMatch(/400\.000|caracteres|assinatura/i);
  });
});
