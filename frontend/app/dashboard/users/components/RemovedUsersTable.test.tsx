import { fireEvent, render, screen } from '@testing-library/react';
import { RemovedUsersTable } from './RemovedUsersTable';
import type { RemovedUser } from '@/services/usersService';

const baseRemovedUser: RemovedUser = {
  id: 'removed-1',
  nome: 'Carlos Desligado',
  funcao: 'Técnico Elétrico',
  site_id: 'site-1',
  site: { id: 'site-1', nome: 'Obra Norte' },
  deleted_at: '2026-04-10T14:30:00.000Z',
};

describe('RemovedUsersTable', () => {
  it('exibe nome, função, site, data de remoção e ação Anonimizar (LGPD) sem CPF nem e-mail', () => {
    const onGdprErase = jest.fn();

    render(
      <RemovedUsersTable
        users={[baseRemovedUser]}
        loading={false}
        onGdprErase={onGdprErase}
      />,
    );

    expect(screen.getAllByText('Carlos Desligado')).not.toHaveLength(0);
    expect(screen.getAllByText('Técnico Elétrico')).not.toHaveLength(0);
    expect(screen.getAllByText('Obra Norte')).not.toHaveLength(0);
    expect(screen.getAllByText('10/04/2026')).not.toHaveLength(0);
    expect(screen.queryByText('CPF')).not.toBeInTheDocument();
    expect(screen.queryByText(/e-mail/i)).not.toBeInTheDocument();

    const [button] = screen.getAllByRole('button', {
      name: /Anonimizar \(LGPD\)/i,
    });
    if (!button) {
      throw new Error('Botão Anonimizar (LGPD) não encontrado');
    }
    fireEvent.click(button);

    expect(onGdprErase).toHaveBeenCalledWith('removed-1');
  });
});
