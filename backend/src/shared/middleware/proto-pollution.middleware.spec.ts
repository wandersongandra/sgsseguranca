import type { NextFunction, Request, Response } from 'express';
import {
  MAX_BODY_DEPTH,
  findPayloadShapeViolation,
  protoPollutionMiddleware,
} from './proto-pollution.middleware';

function nestedObject(depth: number, leaf = '1'): unknown {
  return JSON.parse(
    `${'{"nivel":'.repeat(depth - 1)}{"valor":${leaf}}${'}'.repeat(depth - 1)}`,
  );
}

function nestedArrays(depth: number): unknown {
  return JSON.parse(`${'['.repeat(depth)}${']'.repeat(depth)}`);
}

function run(body: unknown) {
  const req = { body, method: 'POST', path: '/teste', headers: {} } as Request;
  const status = jest.fn();
  const json = jest.fn();
  const res = { status, json } as unknown as Response;
  status.mockReturnValue(res);
  const next = jest.fn() as NextFunction;

  protoPollutionMiddleware(req, res, next);

  return { status, json, next };
}

describe('findPayloadShapeViolation', () => {
  it('aceita payloads comuns', () => {
    expect(
      findPayloadShapeViolation({ titulo: 'APR', itens: [{ risco: 'alto' }] }),
    ).toBeNull();
    expect(findPayloadShapeViolation('texto')).toBeNull();
    expect(findPayloadShapeViolation(null)).toBeNull();
  });

  it(`aceita exatamente ${MAX_BODY_DEPTH} níveis e recusa um a mais`, () => {
    expect(findPayloadShapeViolation(nestedObject(MAX_BODY_DEPTH))).toBeNull();
    expect(findPayloadShapeViolation(nestedArrays(MAX_BODY_DEPTH))).toBeNull();
    expect(findPayloadShapeViolation(nestedObject(MAX_BODY_DEPTH + 1))).toBe(
      'too-deep',
    );
    expect(findPayloadShapeViolation(nestedArrays(MAX_BODY_DEPTH + 1))).toBe(
      'too-deep',
    );
  });

  it('percorre 100 mil níveis sem estourar a pilha', () => {
    expect(() =>
      findPayloadShapeViolation(nestedArrays(100_000)),
    ).not.toThrow();
    expect(findPayloadShapeViolation(nestedArrays(100_000))).toBe('too-deep');
  });

  it('encontra chaves perigosas em qualquer nível aceito, inclusive além do 10º', () => {
    expect(
      findPayloadShapeViolation(JSON.parse('{"__proto__":{"admin":true}}')),
    ).toBe('dangerous-key');
    expect(
      findPayloadShapeViolation(nestedObject(20, '{"constructor":1}')),
    ).toBe('dangerous-key');
    expect(
      findPayloadShapeViolation(
        nestedObject(MAX_BODY_DEPTH - 1, '{"prototype":1}'),
      ),
    ).toBe('dangerous-key');
  });
});

describe('protoPollutionMiddleware', () => {
  it('deixa passar o body válido', () => {
    const { next, status } = run({ titulo: 'DDS', participantes: ['a', 'b'] });

    expect(next).toHaveBeenCalledTimes(1);
    expect(status).not.toHaveBeenCalled();
  });

  it('recusa com 400 o body aninhado demais', () => {
    const { next, status, json } = run(nestedArrays(5_000));

    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        message: `Payload inválido: aninhamento acima de ${MAX_BODY_DEPTH} níveis.`,
      }),
    );
  });

  it('recusa com 400 o body com chave perigosa', () => {
    const { next, status, json } = run(
      JSON.parse('{"dados":{"__proto__":{"admin":true}}}'),
    );

    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Payload inválido.' }),
    );
  });
});
