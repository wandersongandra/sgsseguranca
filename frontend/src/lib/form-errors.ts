import { toast } from 'sonner';

const FALLBACK = 'Revise os campos obrigatórios antes de salvar.';

/** Primeira mensagem dos erros do formulário, inclusive dentro de listas. */
export function firstFormError(errors: object): string | undefined {
  for (const [key, value] of Object.entries(errors)) {
    if (key === 'message' && typeof value === 'string' && value) return value;
    // `ref` aponta para o campo na tela, não para outro erro.
    if (key === 'ref' || !value || typeof value !== 'object') continue;
    const message = firstFormError(value);
    if (message) return message;
  }
  return undefined;
}

/** Para o `handleSubmit`: sem isto, um erro fora da tela salva em silêncio. */
export function warnInvalidForm(errors: object): void {
  toast.error(firstFormError(errors) ?? FALLBACK);
}
