import { render } from '@testing-library/react';
import { toast } from 'sonner';
import { PwaBootstrap } from './PwaBootstrap';

jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));
jest.mock('@/lib/offline-sync', () => ({
  registerOfflineSync: () => () => undefined,
}));

const announce = (detail: object) =>
  window.dispatchEvent(
    new CustomEvent('app:offline-sync-item', {
      detail: { item: { id: '1', label: 'PT: Solda' }, fromForm: false, ...detail },
    }),
  );

describe('PwaBootstrap', () => {
  beforeEach(() => jest.clearAllMocks());

  it('conta quando o documento salvo sem conexão chegou ao servidor', () => {
    render(<PwaBootstrap />);

    announce({ status: 'sent' });

    expect(toast.success).toHaveBeenCalledWith('PT: Solda: enviado ao servidor.');
  });

  it.each(['conflict', 'rejected'])(
    'diz o motivo e que nada se perdeu quando o servidor não aceita (%s)',
    (status) => {
      render(<PwaBootstrap />);

      announce({ status, error: 'O título é obrigatório.' });

      expect(toast.error).toHaveBeenCalledWith(
        'PT: Solda: O título é obrigatório. O que você escreveu continua na fila offline.',
        expect.anything(),
      );
    },
  );

  it('não repete o aviso que o formulário aberto já dá', () => {
    render(<PwaBootstrap />);

    announce({ status: 'sent', fromForm: true });
    announce({ status: 'retry_scheduled' });

    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
