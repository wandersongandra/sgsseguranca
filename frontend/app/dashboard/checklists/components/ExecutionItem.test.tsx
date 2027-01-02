import { fireEvent, render, screen } from '@testing-library/react';
import type { UseFormRegister, UseFormSetValue, UseFormWatch } from 'react-hook-form';
import { ExecutionItem } from './ExecutionItem';
import type { ChecklistFormData, ChecklistItemForm } from '../types';

const item = {
  item: 'Verificar proteção da máquina',
  tipo_resposta: 'sim_nao',
  peso: 1,
  obrigatorio: true,
  status: 'sim',
  fotos: [],
  subitens: [{ id: 'sub-1', texto: 'Grade lateral', ordem: 1, status: 'sim' }],
} as unknown as ChecklistItemForm;

function renderExecutionItem() {
  const setValue = jest.fn() as unknown as UseFormSetValue<ChecklistFormData>;
  const register = jest.fn(() => ({})) as unknown as UseFormRegister<ChecklistFormData>;
  const watch = jest.fn((path: string) => {
    if (path.endsWith('.status')) return 'sim';
    if (path.endsWith('.fotos')) return [];
    if (path.endsWith('.subitens')) return item.subitens;
    return '';
  }) as unknown as UseFormWatch<ChecklistFormData>;

  const result = render(
    <ExecutionItem
      item={item}
      index={2}
      register={register}
      watch={watch}
      setValue={setValue}
      onRemove={jest.fn()}
    />,
  );

  return { ...result, setValue };
}

describe('ExecutionItem', () => {
  it('identifica de forma contextual os botões de remover item e subitem', () => {
    const onRemove = jest.fn();
    const setValue = jest.fn() as unknown as UseFormSetValue<ChecklistFormData>;
    const register = jest.fn(() => ({})) as unknown as UseFormRegister<ChecklistFormData>;
    const watch = jest.fn((path: string) => {
      if (path.endsWith('.status')) return 'sim';
      if (path.endsWith('.fotos')) return [];
      if (path.endsWith('.subitens')) return item.subitens;
      return '';
    }) as unknown as UseFormWatch<ChecklistFormData>;

    render(
      <ExecutionItem
        item={item}
        index={2}
        register={register}
        watch={watch}
        setValue={setValue}
        onRemove={onRemove}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Remover item 3: Verificar proteção da máquina' }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Remover subitem A) do item 3: Grade lateral' }),
    );
    expect(onRemove).toHaveBeenCalledWith(2);
    expect(setValue).toHaveBeenCalledWith(
      'itens.2.subitens',
      [],
      expect.objectContaining({ shouldDirty: true }),
    );
  });

  it('mantém as respostas do checklist acessíveis e focáveis', () => {
    renderExecutionItem();

    const radio = screen.getAllByRole('radio', { name: 'Sim' })[0];
    if (!radio) throw new Error('Expected at least one checklist response radio.');

    expect(radio).toHaveProperty('tabIndex', 0);
    expect(radio).toHaveClass('sr-only');
    expect(radio).not.toHaveClass('hidden');

    radio.focus();
    expect(radio).toHaveFocus();
  });

  it.each([
    ['criado do zero', { canEditText: true }, item],
    ['com item acrescentado ao modelo', {}, { ...item, item: '' }],
  ])('deixa escrever o item no checklist %s', (_label, props, blankItem) => {
    const register = jest.fn((name: string) => ({ name })) as unknown as
      UseFormRegister<ChecklistFormData>;
    const view = (current: ChecklistItemForm) => (
      <ExecutionItem
        item={current}
        index={0}
        register={register}
        watch={jest.fn() as unknown as UseFormWatch<ChecklistFormData>}
        {...props}
      />
    );
    const { rerender } = render(view(blankItem));
    // Continua um campo depois da primeira letra.
    rerender(view({ ...blankItem, item: 'G' }));

    expect(screen.getByLabelText('Texto do item 1')).toHaveAttribute(
      'name',
      'itens.0.item',
    );
  });

  it('mostra só para leitura o texto que veio do modelo', () => {
    renderExecutionItem();
    expect(screen.queryByLabelText('Texto do item 3')).not.toBeInTheDocument();
    expect(screen.getByText('Verificar proteção da máquina')).toBeVisible();
  });
});
