import { isEmail, registerDecorator, ValidationOptions } from 'class-validator';

/** Maior lista de destinatários aceita num único campo. */
export const MAX_EMAIL_LIST_ITEMS = 50;

/**
 * Valida uma string com e-mails separados por vírgula ou ponto e vírgula
 * (o formato do campo "destinatários" das telas de alerta). Cada item precisa
 * ser um e-mail válido e a lista não pode ficar vazia.
 */
export function IsEmailList(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isEmailList',
      target: object.constructor,
      propertyName,
      options: {
        message:
          'Informe e-mails válidos separados por vírgula ou ponto e vírgula.',
        ...validationOptions,
      },
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'string') return false;
          const items = value
            .split(/[,;]+/)
            .map((item) => item.trim())
            .filter(Boolean);
          return (
            items.length > 0 &&
            items.length <= MAX_EMAIL_LIST_ITEMS &&
            items.every((item) => isEmail(item))
          );
        },
      },
    });
  };
}
