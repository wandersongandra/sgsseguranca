import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ReplaceTrainingSignaturesDto } from './replace-training-signatures.dto';

describe('ReplaceTrainingSignaturesDto', () => {
  const baseSignature = {
    user_id: '11111111-1111-4111-8111-111111111111',
    signature_data: 'data:image/png;base64,AAAA',
    type: 'drawn',
  };

  it('aceita até duas assinaturas distintas válidas (trabalhador e responsável técnico)', async () => {
    const dto = plainToInstance(ReplaceTrainingSignaturesDto, {
      signatures: [
        baseSignature,
        {
          user_id: '22222222-2222-4222-8222-222222222222',
          signature_data: 'HMAC_PENDING',
          type: 'hmac',
          pin: '1234',
        },
      ],
    });

    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejeita assinaturas duplicadas para o mesmo signatário', async () => {
    const dto = plainToInstance(ReplaceTrainingSignaturesDto, {
      signatures: [baseSignature, { ...baseSignature }],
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

  it('rejeita mais de duas assinaturas por treinamento', async () => {
    const dto = plainToInstance(ReplaceTrainingSignaturesDto, {
      signatures: [
        baseSignature,
        {
          ...baseSignature,
          user_id: '22222222-2222-4222-8222-222222222222',
        },
        {
          ...baseSignature,
          user_id: '33333333-3333-4333-8333-333333333333',
        },
      ],
    });

    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'signatures')).toBe(true);
  });

  it('aceita signature_data de 150.000 caracteres e rejeita 400.001 com mensagem em pt-BR', async () => {
    const validLong = plainToInstance(ReplaceTrainingSignaturesDto, {
      signatures: [
        {
          ...baseSignature,
          signature_data: `data:image/png;base64,${'A'.repeat(150_000 - 22)}`,
        },
      ],
    });
    expect(await validate(validLong)).toHaveLength(0);

    const tooLong = plainToInstance(ReplaceTrainingSignaturesDto, {
      signatures: [
        {
          ...baseSignature,
          signature_data: 'A'.repeat(400_001),
        },
      ],
    });
    const errors = await validate(tooLong);
    const sigErrors = errors.find((error) => error.property === 'signatures');
    const nestedMessage = Object.values(
      sigErrors?.children?.[0]?.children?.[0]?.constraints ?? {},
    ).join(' ');
    expect(errors.length).toBeGreaterThan(0);
    expect(nestedMessage).toMatch(/400\.000|caracteres|assinatura/i);
  });
});
