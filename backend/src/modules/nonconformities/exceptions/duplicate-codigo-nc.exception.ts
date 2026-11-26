import { BadRequestException } from '@nestjs/common';

/**
 * Já existe uma não conformidade ativa com o mesmo `codigo_nc` na empresa
 * (índice único `UQ_nonconformities_company_codigo_nc_active`).
 *
 * Continua sendo um `BadRequestException` (HTTP 400, mesma mensagem), então
 * nada muda para os clientes da API. Existe como tipo próprio para que quem
 * chama o serviço internamente (por exemplo a abertura automática de NC pela
 * SOPHIE) reconheça "já existe" sem comparar texto de mensagem.
 */
export class DuplicateCodigoNcException extends BadRequestException {
  constructor() {
    super('Já existe uma não conformidade com este código na empresa atual.');
  }
}
