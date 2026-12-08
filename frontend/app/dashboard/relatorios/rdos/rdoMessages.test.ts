import { RDO_REMOVAL_SUCCESS_MESSAGE } from './rdoMessages';

describe('RDO messages', () => {
  it('explica que a remoção tira o registro da lista ativa e preserva o histórico', () => {
    expect(RDO_REMOVAL_SUCCESS_MESSAGE).toBe(
      'O registro foi removido da lista ativa. O histórico é preservado para auditoria.',
    );
  });
});
