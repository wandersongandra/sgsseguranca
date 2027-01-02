import type { ValidationError } from '@nestjs/common';
import { getMetadataStorage } from 'class-validator';
import { fieldLabel } from './field-label';

export type FieldProblem = {
  /** Caminho técnico: `risk_items[2].descricao`. */
  field: string;
  /** O mesmo caminho como a pessoa o lê: `Riscos 3, descrição`. */
  label: string;
  errors: string[];
};

export const BLANK_MESSAGE = 'não pode ficar em branco';

const chooseOption = () => 'selecione uma opção válida';
const validDate = () => 'informe uma data válida';
const wrongFormat = () => 'está em formato inválido';
const items = (count: number) => `${count} ${count === 1 ? 'item' : 'itens'}`;

/** O class-validator só fala inglês. Texto escrito no DTO tem prioridade. */
const MESSAGES: Record<string, (limit: number, upper?: number) => string> = {
  arrayMaxSize: (max) => `aceita no máximo ${items(max)}`,
  arrayMinSize: (min) => `precisa de pelo menos ${items(min)}`,
  arrayNotEmpty: () => `precisa de pelo menos ${items(1)}`,
  arrayUnique: () => 'tem itens repetidos',
  equals: wrongFormat,
  isArray: () => 'deve ser uma lista',
  isBoolean: () => 'responda sim ou não',
  isDate: validDate,
  isDateString: validDate,
  isDefined: () => BLANK_MESSAGE,
  isEmail: () => 'informe um e-mail válido',
  isEnum: chooseOption,
  isHexadecimal: wrongFormat,
  isIn: chooseOption,
  isInt: () => 'informe um número inteiro',
  isIso8601: validDate,
  isLength: (min, max) =>
    max === undefined
      ? `precisa de pelo menos ${min} caracteres`
      : `precisa ter de ${min} a ${max} caracteres`,
  isNotEmpty: () => BLANK_MESSAGE,
  isNumber: () => 'informe um número',
  isObject: wrongFormat,
  isString: () => 'deve ser um texto',
  isUuid: chooseOption,
  matches: wrongFormat,
  max: (max) => `o máximo é ${max}`,
  maxLength: (max) => `aceita no máximo ${max} caracteres`,
  min: (min) => `o mínimo é ${min}`,
  minLength: (min) => `precisa de pelo menos ${min} caracteres`,
  nestedValidation: wrongFormat,
  whitelistValidation: () => 'não é um campo aceito aqui',
};

const isBlank = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '');

function ownMessages(error: ValidationError): string[] {
  const failed = Object.entries(error.constraints ?? {});
  if (failed.length === 0) return [];

  const type = error.target?.constructor;
  const rules = type
    ? getMetadataStorage()
        .getTargetValidationMetadatas(type, '', false, false)
        .filter((rule) => rule.propertyName === error.property)
    : [];

  const written: string[] = [];
  const translated: string[] = [];
  for (const [name, message] of failed) {
    const rule = rules.find((item) => (item.name ?? item.type) === name);
    if (rule?.message || !(name in MESSAGES)) written.push(message);
    else {
      const [limit, upper] = (rule?.constraints ?? []) as number[];
      translated.push(MESSAGES[name](limit, upper));
    }
  }
  // Campo vazio descumpre todas as regras de uma vez; basta dizer o que falta.
  if (
    written.length === 0 &&
    isBlank(error.value) &&
    !error.constraints?.whitelistValidation
  ) {
    return [BLANK_MESSAGE];
  }
  return [...written, ...translated];
}

/** Os problemas de um corpo, inclusive os de dentro de listas, com o caminho. */
export function describeValidationErrors(
  errors: ValidationError[],
  parent = '',
): FieldProblem[] {
  return errors.flatMap((error) => {
    const path = /^\d+$/.test(error.property)
      ? `${parent}[${error.property}]`
      : [parent, error.property].filter(Boolean).join('.');
    const own = ownMessages(error);
    return [
      ...(own.length > 0
        ? [{ field: path, label: fieldLabel(path), errors: own }]
        : []),
      ...describeValidationErrors(error.children ?? [], path),
    ];
  });
}
