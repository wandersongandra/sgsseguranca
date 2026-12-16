import type { Request, Response, NextFunction } from 'express';
import { Logger } from '@nestjs/common';
import { getRequestIp } from '../utils/request-ip.util';

const logger = new Logger('ProtoPollutionMiddleware');

/** Chaves que, se presentes em qualquer nível do body, indicam tentativa de pollution. */
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Maior profundidade de aninhamento aceita no body (o objeto da raiz conta
 * como nível 1). Nenhum payload legítimo da API passa de poucos níveis; um
 * body bem mais fundo só serve para estourar a pilha de quem o percorre
 * recursivamente (class-transformer, ValidationPipe, JSON.stringify em logs) e
 * transformar a requisição num erro 500.
 */
export const MAX_BODY_DEPTH = 32;

export type PayloadShapeViolation = 'dangerous-key' | 'too-deep';

/**
 * Percorre o body inteiro com pilha explícita, sem recursão, e aponta a
 * primeira violação: chave perigosa em qualquer nível ou aninhamento acima de
 * `maxDepth`. Como o body mais fundo que o limite é recusado, toda chave de um
 * body aceito foi inspecionada.
 */
export function findPayloadShapeViolation(
  value: unknown,
  maxDepth: number = MAX_BODY_DEPTH,
): PayloadShapeViolation | null {
  if (typeof value !== 'object' || value === null) return null;

  const pending: Array<{ node: object; depth: number }> = [
    { node: value, depth: 1 },
  ];
  while (pending.length > 0) {
    const { node, depth } = pending.pop() as { node: object; depth: number };
    if (depth > maxDepth) return 'too-deep';

    for (const key of Object.keys(node)) {
      if (DANGEROUS_KEYS.has(key)) return 'dangerous-key';
      const child = (node as Record<string, unknown>)[key];
      if (typeof child === 'object' && child !== null) {
        pending.push({ node: child, depth: depth + 1 });
      }
    }
  }

  return null;
}

/**
 * Middleware de proteção contra prototype pollution e payloads aninhados
 * demais.
 *
 * Inspeciona o body JSON (ou de formulário) da requisição e rejeita com 400
 * qualquer payload que contenha chaves perigosas (`__proto__`, `constructor`,
 * `prototype`) ou que passe de `MAX_BODY_DEPTH` níveis.
 *
 * Por que aqui e não apenas no ValidationPipe?
 *   O ValidationPipe com `whitelist:true` remove chaves extras, mas a
 *   contaminação do prototype pode ocorrer durante o parsing do JSON pelo
 *   body-parser ANTES do ValidationPipe ser executado — se o payload for
 *   deserializado com JSON.parse sem sanitização prévia. E o ValidationPipe
 *   percorre o body recursivamente: sem o limite de profundidade, alguns
 *   kilobytes de colchetes aninhados bastam para estourar a pilha.
 *
 * Referência: CVE-2019-10744 (lodash), CVE-2020-28282 (getobject).
 */
export function protoPollutionMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const body = req.body as unknown;

  // Só inspeciona quando há body parseado (JSON ou form)
  if (body !== null && typeof body === 'object') {
    const violation = findPayloadShapeViolation(body);
    if (violation) {
      logger.warn({
        event:
          violation === 'too-deep'
            ? 'payload_too_deep_blocked'
            : 'proto_pollution_blocked',
        method: req.method,
        path: req.path,
        ip: getRequestIp(req),
        // Nunca logar o body completo — apenas sinalizar o evento
      });

      res.status(400).json({
        success: false,
        statusCode: 400,
        message:
          violation === 'too-deep'
            ? `Payload inválido: aninhamento acima de ${MAX_BODY_DEPTH} níveis.`
            : 'Payload inválido.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }
  }

  next();
}
