import type { NextFunction, Request, Response } from 'express';
import {
  containsNulCharacter,
  nulByteGuardMiddleware,
} from './nul-byte-guard.middleware';

function run(request: Partial<Request>) {
  const json = jest.fn();
  const status = jest.fn(() => ({ json }));
  const next = jest.fn() as NextFunction;
  nulByteGuardMiddleware(
    { method: 'POST', path: '/aprs', headers: {}, ...request } as Request,
    { status } as unknown as Response,
    next,
  );
  return { status, json, next };
}

describe('nulByteGuardMiddleware', () => {
  it('passes requests without the NUL character', () => {
    const { next, status } = run({
      originalUrl: '/aprs?search=ru%C3%ADdo&page=1',
      body: { titulo: 'APR de teste', itens: [{ atividade: 'Solda' }] },
    });
    expect(next).toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
  });

  it('rejects an encoded NUL in the path or the query string', () => {
    for (const originalUrl of [
      '/aprs/a%00b',
      '/aprs?search=a%00b',
      '/aprs?q=%2f%00',
    ]) {
      const { next, status } = run({ originalUrl, body: {} });
      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(400);
    }
  });

  it('does not mistake a literal "%00" text (sent as %2500) for NUL', () => {
    const { next } = run({ originalUrl: '/aprs?search=%2500', body: {} });
    expect(next).toHaveBeenCalled();
  });

  it('rejects NUL in nested body values and keys', () => {
    const deep: Record<string, unknown> = { valor: 'a\u0000b' };
    let node = deep;
    for (let level = 0; level < 5000; level += 1) {
      node = { filho: node };
    }
    expect(containsNulCharacter(node)).toBe(true);
    expect(containsNulCharacter({ ['chave\u0000']: 1 })).toBe(true);
    expect(containsNulCharacter([['ok'], ['a\u0000']])).toBe(true);

    const { next, status, json } = run({
      originalUrl: '/aprs',
      body: { risk_items: [{ atividade: 'x\u0000y' }] },
    });
    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400, errorCode: 'BAD_REQUEST' }),
    );
  });

  it('ignores bodies that are not objects (multipart is parsed later)', () => {
    expect(containsNulCharacter(undefined)).toBe(false);
    expect(containsNulCharacter(Buffer.from([0, 1, 2]))).toBe(false);
  });
});
