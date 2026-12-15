import type { NextFunction, Request, Response } from 'express';
import { Logger } from '@nestjs/common';
import { getRequestIp } from '../utils/request-ip.util';

const logger = new Logger('NulByteGuardMiddleware');

/** `%00` em qualquer posição da URL (caminho ou query string), sem diferenciar caixa. */
const ENCODED_NUL = /%00/i;

/**
 * Procura U+0000 em qualquer string (valores e chaves) de um corpo já
 * convertido em objeto. Percorre com pilha explícita: um corpo de 5 MB pode
 * ter aninhamento profundo, e recursão estouraria a pilha.
 */
export function containsNulCharacter(value: unknown): boolean {
  const pending: unknown[] = [value];
  while (pending.length > 0) {
    const current = pending.pop();
    if (typeof current === 'string') {
      if (current.includes('\u0000')) {
        return true;
      }
      continue;
    }
    if (current === null || typeof current !== 'object') {
      continue;
    }
    if (Array.isArray(current)) {
      for (const item of current) {
        pending.push(item);
      }
      continue;
    }
    for (const [key, item] of Object.entries(current)) {
      if (key.includes('\u0000')) {
        return true;
      }
      pending.push(item);
    }
  }
  return false;
}

/**
 * Rejeita com 400 requisições que carregam o caractere nulo (U+0000) na URL
 * ou no corpo JSON/formulário.
 *
 * O PostgreSQL não armazena U+0000 em text nem em jsonb: o valor chegaria ao
 * banco e falharia lá (22021/22P05), depois de passar pela validação. Nenhum
 * campo do sistema aceita esse caractere, então ele é recusado na borda.
 * Uploads multipart não são inspecionados aqui: o conteúdo binário do arquivo
 * não passa por este parser.
 */
export function nulByteGuardMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const url = req.originalUrl ?? req.url ?? '';
  if (ENCODED_NUL.test(url) || containsNulCharacter(req.body)) {
    logger.warn({
      event: 'nul_byte_rejected',
      method: req.method,
      path: req.path,
      ip: getRequestIp(req),
    });
    res.status(400).json({
      success: false,
      statusCode: 400,
      message:
        'A requisição contém um caractere nulo (U+0000), que não é aceito.',
      errorCode: 'BAD_REQUEST',
    });
    return;
  }
  next();
}
