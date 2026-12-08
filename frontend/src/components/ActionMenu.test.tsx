import { fireEvent, render, screen } from '@testing-library/react';
import { ActionMenu } from './ActionMenu';

describe('ActionMenu accessibility', () => {
  it('exposes a contextual trigger and supports menu keyboard navigation', () => {
    const onEdit = jest.fn();
    const onArchive = jest.fn();
    const onDelete = jest.fn();

    render(
      <ActionMenu
        triggerAriaLabel="Ações do registro sintético"
        items={[
          { label: 'Editar', icon: 'edit', onClick: onEdit },
          { label: 'Arquivar', icon: 'archive', onClick: onArchive },
          { label: 'Excluir', icon: 'delete', onClick: onDelete, variant: 'danger' },
        ]}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Ações do registro sintético' });
    fireEvent.click(trigger);

    const menu = screen.getByRole('menu', { name: 'Ações do registro sintético' });
    const items = screen.getAllByRole('menuitem');
    expect(items[0]).toHaveFocus();

    fireEvent.keyDown(menu, { key: 'End' });
    expect(items[2]).toHaveFocus();

    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(items[1]).toHaveFocus();

    fireEvent.keyDown(menu, { key: 'Home' });
    expect(items[0]).toHaveFocus();

    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
