import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { json, urlencoded } from 'express';
import { nulByteGuardMiddleware } from '../middleware/nul-byte-guard.middleware';
import { protoPollutionMiddleware } from '../middleware/proto-pollution.middleware';
import { StrictCoercionValidationPipe } from './strict-coercion-validation.pipe';
import { describeValidationErrors } from './validation-messages';

/** Maior corpo JSON ou de formulário aceito pela API. */
export const REQUEST_BODY_LIMIT = '5mb';

/**
 * Parsers de corpo, proteção contra prototype pollution e recusa do caractere
 * nulo, na ordem em que a API os aplica. Os dois middlewares precisam do corpo
 * já convertido em objeto, então rodam depois dos parsers e antes dos guards.
 *
 * Chamado antes de `app.init()`: o Nest só registra os parsers padrão (limite
 * de 100 kb) quando não encontra `jsonParser`/`urlencodedParser` já aplicados.
 */
export function applyRequestBodyParsing(app: INestApplication): void {
  app.use(json({ limit: REQUEST_BODY_LIMIT }));
  app.use(urlencoded({ extended: true, limit: REQUEST_BODY_LIMIT }));
  app.use(protoPollutionMiddleware);
  app.use(nulByteGuardMiddleware);
}

/**
 * ValidationPipe global da API: descarta e rejeita campos fora do DTO,
 * converte tipos de query/params e resume os três primeiros erros na mensagem,
 * em português e com o nome que a pessoa reconhece.
 *
 * A conversão implícita não pode trocar o valor enviado: objeto onde o DTO
 * espera texto, número ou data é recusado, e booleano escrito como texto
 * ("false", "0") chega com o valor certo. Ver `StrictCoercionValidationPipe`.
 */
export function createGlobalValidationPipe(): ValidationPipe {
  return new StrictCoercionValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: {
      enableImplicitConversion: true,
    },
    exceptionFactory: (errors) => {
      const problems = describeValidationErrors(errors);
      const summary = problems
        .slice(0, 3)
        .map((problem) => `${problem.label}: ${problem.errors[0]}`)
        .join('; ');
      return new BadRequestException({
        message: `Dados inválidos — ${summary}`,
        errors: problems,
      });
    },
  });
}
