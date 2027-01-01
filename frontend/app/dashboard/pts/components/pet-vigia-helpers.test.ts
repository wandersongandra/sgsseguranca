import {
  extractOnlineAccessErrorMessage,
  extractOnlineAccessLoadErrorMessage,
  isNetworkOrTimeoutError,
  PET_OFFLINE_LOAD_MESSAGE,
  PET_OFFLINE_RECORD_MESSAGE,
} from './pet-vigia-helpers';

describe('pet-vigia-helpers error messages', () => {
  describe('isNetworkOrTimeoutError', () => {
    it('identifica erros de rede e timeout sem resposta do servidor', () => {
      expect(isNetworkOrTimeoutError({ code: 'ERR_NETWORK' })).toBe(true);
      expect(isNetworkOrTimeoutError({ code: 'ECONNABORTED' })).toBe(true);
      expect(isNetworkOrTimeoutError({ code: 'ETIMEDOUT' })).toBe(true);
      expect(
        isNetworkOrTimeoutError({ isAxiosError: true, request: {} }),
      ).toBe(true);
    });

    it('não classifica erro de resposta HTTP ou erro JS local como problema de conexão', () => {
      expect(
        isNetworkOrTimeoutError({
          code: 'ERR_NETWORK',
          response: { status: 500 },
        }),
      ).toBe(false);
      expect(
        isNetworkOrTimeoutError(
          new TypeError('Cannot read properties of undefined'),
        ),
      ).toBe(false);
      expect(isNetworkOrTimeoutError(new Error('Bug interno'))).toBe(false);
      expect(isNetworkOrTimeoutError(null)).toBe(false);
    });
  });

  describe('extractOnlineAccessErrorMessage', () => {
    it('orienta conferir histórico e nunca afirma que nada foi salvo em erros de rede ou timeout', () => {
      const cases = [
        { code: 'ERR_NETWORK' },
        { code: 'ECONNABORTED' },
        { code: 'ETIMEDOUT' },
        { isAxiosError: true, request: {} },
      ];

      for (const err of cases) {
        const message = extractOnlineAccessErrorMessage(err);
        expect(message).toBe(PET_OFFLINE_RECORD_MESSAGE);
        expect(message).not.toMatch(/Nada foi salvo/i);
      }
    });

    it('prioriza mensagem retornada pela API (string ou array)', () => {
      expect(
        extractOnlineAccessErrorMessage({
          response: { data: { message: 'Trabalhador já está dentro.' } },
        }),
      ).toBe('Trabalhador já está dentro.');

      expect(
        extractOnlineAccessErrorMessage({
          response: { data: { message: ['Primeiro erro', 'Segundo erro'] } },
        }),
      ).toBe('Primeiro erro');
    });

    it('não trata erro inesperado de tela ou resposta HTTP sem mensagem como falta de conexão', () => {
      const typeErrorMsg = extractOnlineAccessErrorMessage(
        new TypeError('Cannot read properties of undefined'),
      );
      expect(typeErrorMsg).not.toMatch(/conexão|Sem resposta|Nada foi salvo/i);

      const genericErrorMsg = extractOnlineAccessErrorMessage(
        new Error('Bug interno'),
      );
      expect(genericErrorMsg).not.toMatch(
        /conexão|Sem resposta|Nada foi salvo/i,
      );

      const serverErrorMsg = extractOnlineAccessErrorMessage({
        response: { status: 500, data: {} },
      });
      expect(serverErrorMsg).not.toMatch(/conexão|Sem resposta|Nada foi salvo/i);
    });
  });

  describe('extractOnlineAccessLoadErrorMessage', () => {
    it('informa que a tela precisa de conexão no carregamento inicial sem falar de conferir histórico', () => {
      const networkMsg = extractOnlineAccessLoadErrorMessage({
        code: 'ERR_NETWORK',
      });
      const timeoutMsg = extractOnlineAccessLoadErrorMessage({
        code: 'ECONNABORTED',
      });

      expect(networkMsg).toBe(PET_OFFLINE_LOAD_MESSAGE);
      expect(timeoutMsg).toBe(PET_OFFLINE_LOAD_MESSAGE);
      expect(networkMsg).not.toMatch(/confira o histórico/i);
    });

    it('prioriza mensagem da API e não culpa conexão em erro JS local', () => {
      expect(
        extractOnlineAccessLoadErrorMessage({
          response: { data: { message: 'PET não encontrada.' } },
        }),
      ).toBe('PET não encontrada.');

      const typeErrorMsg = extractOnlineAccessLoadErrorMessage(
        new TypeError('Cannot read properties of undefined'),
      );
      expect(typeErrorMsg).not.toMatch(/conexão/i);
    });
  });
});
