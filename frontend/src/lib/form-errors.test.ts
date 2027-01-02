import { toast } from 'sonner';
import { firstFormError, warnInvalidForm } from './form-errors';

jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));

describe('aviso de formulário incompleto', () => {
  it('acha a mensagem dentro de uma lista e não entra no campo da tela', () => {
    const ref = document.createElement('input');
    Object.assign(ref, { message: 'texto do elemento' });
    expect(
      firstFormError({
        itens: [undefined, { item: { type: 'too_small', message: 'Escreva o item', ref } }],
      }),
    ).toBe('Escreva o item');
    expect(firstFormError({ titulo: { type: 'required', ref } })).toBeUndefined();
  });

  it('sempre diz alguma coisa', () => {
    warnInvalidForm({ titulo: { type: 'required' } });
    expect(toast.error).toHaveBeenCalledWith(
      'Revise os campos obrigatórios antes de salvar.',
    );
  });
});
