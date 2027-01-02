import { AxiosError, AxiosHeaders } from 'axios';
import { toast } from 'sonner';
import { showApiError } from './error-handler';

jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));

const config = { headers: new AxiosHeaders() };
const refusedWith = (status: number, message?: string) =>
  new AxiosError('falhou', 'ERR_BAD_REQUEST', config, {}, {
    status,
    statusText: '',
    headers: {},
    config,
    data: message ? { success: false, error: { message } } : {},
  });
const title = 'Erro ao excluir atividade.';

describe('showApiError', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    [
      'o motivo da recusa',
      refusedWith(409, 'A atividade está em uso na APR 12.'),
      'A atividade está em uso na APR 12.',
    ],
    [
      'a falta de permissão',
      refusedWith(403, 'Forbidden resource'),
      'Seu perfil não tem permissão para isso.',
    ],
    [
      'a falta de internet',
      new AxiosError('Network Error', 'ERR_NETWORK', config, {}),
      'Sem conexão com o servidor. Verifique a internet.',
    ],
    [
      'a demora do servidor',
      new AxiosError('timeout', 'ECONNABORTED', config, {}),
      'O servidor demorou para responder. Tente de novo.',
    ],
  ])('mostra %s', (_case, error, description) => {
    showApiError(error, title);
    expect(toast.error).toHaveBeenCalledWith(title, { description });
  });

  it.each([
    ['erro interno', refusedWith(500, 'QueryFailedError: relation "x"')],
    ['validação em inglês', refusedWith(400, 'titulo should not be empty')],
    ['recusa sem motivo', refusedWith(400)],
    ['erro da própria tela', new TypeError('x is undefined')],
  ])('não expõe detalhe técnico: %s', (_case, error) => {
    showApiError(error, title);
    expect(toast.error).toHaveBeenCalledWith(title);
  });
});
