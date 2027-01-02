import { ValidationPipe } from '@nestjs/common';
import type { ArgumentMetadata } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import type { ClassConstructor } from 'class-transformer';
import {
  getMetadataStorage,
  ValidationError,
  ValidationTypes,
} from 'class-validator';
import { BLANK_MESSAGE } from './validation-messages';

/**
 * Profundidade máxima percorrida na comparação. O middleware de payload já
 * recusa corpos mais fundos que isso; o limite aqui protege query strings e
 * parâmetros, que não passam por aquele middleware.
 */
const MAX_INSPECTION_DEPTH = 32;

/** Quantos problemas entram na resposta de erro. */
const MAX_REPORTED_PROBLEMS = 20;

const isBlankText = (value: unknown) =>
  typeof value === 'string' && value.trim() === '';

const TRUE_TEXT = new Set(['true', '1']);
const FALSE_TEXT = new Set(['false', '0', '']);

type Container = Record<string, unknown> | unknown[];

export type ImplicitCoercionProblem = { path: string; message: string };

type Correction = {
  container: Container;
  key: string | number;
  value: boolean | null;
};

/** Formatos que um texto vazio nunca atende. */
const FORMATS_WITHOUT_BLANK = new Set([
  'isBoolean',
  'isDate',
  'isDateString',
  'isEmail',
  'isEnum',
  'isHexadecimal',
  'isIn',
  'isInt',
  'isIso8601',
  'isNumber',
  'isUuid',
]);

type FieldRules = { optional: boolean; refusesBlank: boolean };
const NO_RULES: ReadonlyMap<string, FieldRules> = new Map();
const rulesByClass = new WeakMap<object, Map<string, FieldRules>>();

/** As regras de cada campo da classe, lidas uma vez. */
function rulesOf(instance: object): ReadonlyMap<string, FieldRules> {
  // Pelo protótipo: um objeto livre pode trazer um campo `constructor`.
  const type = (Object.getPrototypeOf(instance) as object | null)?.constructor;
  if (!type || type === Object) return NO_RULES;
  let rules = rulesByClass.get(type);
  if (!rules) {
    rules = new Map();
    for (const rule of getMetadataStorage().getTargetValidationMetadatas(
      type,
      '',
      false,
      false,
    )) {
      const field = rules.get(rule.propertyName) ?? {
        optional: false,
        refusesBlank: false,
      };
      // `null` só vale onde a classe diz `@IsOptional()`.
      field.optional ||=
        rule.type === ValidationTypes.CONDITIONAL_VALIDATION &&
        rule.name === 'isOptional';
      const choices = Object.values((rule.constraints?.[0] as object) ?? {});
      field.refusesBlank ||=
        !rule.each &&
        FORMATS_WITHOUT_BLANK.has(rule.name ?? '') &&
        !choices.includes('');
      rules.set(rule.propertyName, field);
    }
    rulesByClass.set(type, rules);
  }
  return rules;
}

type PendingNode = {
  raw: unknown;
  converted: unknown;
  path: string;
  depth: number;
};

function isNonArrayObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseBooleanLike(value: unknown): boolean | undefined {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (TRUE_TEXT.has(normalized)) return true;
    if (FALSE_TEXT.has(normalized)) return false;
    return undefined;
  }
  if (value === 1) return true;
  if (value === 0) return false;
  return undefined;
}

function childPath(parent: string, key: string | number): string {
  if (typeof key === 'number') {
    return `${parent}[${key}]`;
  }
  return parent ? `${parent}.${key}` : key;
}

/**
 * Compara o valor recebido com o resultado da conversão implícita do
 * class-transformer e aponta o que essa conversão distorceria:
 *
 * - objeto onde o DTO espera texto vira "[object Object]" e passa no
 *   `@IsString()`;
 * - objeto onde o DTO espera número vira NaN, e objeto onde espera data vira
 *   uma data inválida;
 * - qualquer valor onde o DTO espera booleano vira `Boolean(valor)`, então o
 *   texto "false" de um formulário multipart, ou o objeto `{}`, vira `true`.
 *
 * Textos "true", "false", "1", "0" e o texto vazio, e os números 1 e 0, são a
 * forma legítima de booleanos em formulários e query strings: recebem a
 * correção para o booleano certo. Os demais valores viram problema.
 *
 * Com `blankMeansNoValue`, o texto vazio em data, número, sim ou não, código ou
 * lista quer dizer "sem valor", que é como o formulário manda o campo não
 * preenchido: vira `null` se o campo é opcional e, se não é, problema. Sem isso
 * o número em branco vira 0, o sim ou não vira "não", e a data em branco impede
 * salvar o resto.
 */
export function inspectImplicitCoercion(
  raw: unknown,
  converted: unknown,
  { blankMeansNoValue = false } = {},
): {
  problems: ImplicitCoercionProblem[];
  corrections: Correction[];
} {
  const problems: ImplicitCoercionProblem[] = [];
  const corrections: Correction[] = [];
  const pending: PendingNode[] = [{ raw, converted, path: '', depth: 0 }];

  const visit = (
    container: Container,
    key: string | number,
    rawValue: unknown,
    convertedValue: unknown,
    depth: number,
    parentPath: string,
    rules?: FieldRules,
  ): void => {
    const path = childPath(parentPath, key);

    // Se a classe já trocou o texto vazio por outro valor, vale o dela.
    if (
      blankMeansNoValue &&
      isBlankText(rawValue) &&
      (typeof convertedValue === 'number' ||
        typeof convertedValue === 'boolean' ||
        (rules?.refusesBlank &&
          (isBlankText(convertedValue) || convertedValue instanceof Date)))
    ) {
      if (rules?.optional) corrections.push({ container, key, value: null });
      else problems.push({ path, message: BLANK_MESSAGE });
      return;
    }
    if (typeof convertedValue === 'string' && isNonArrayObject(rawValue)) {
      problems.push({ path, message: 'deve ser um texto, não um objeto' });
      return;
    }
    if (typeof convertedValue === 'number' && isNonArrayObject(rawValue)) {
      problems.push({ path, message: 'deve ser um número, não um objeto' });
      return;
    }
    if (convertedValue instanceof Date && isNonArrayObject(rawValue)) {
      problems.push({ path, message: 'deve ser uma data, não um objeto' });
      return;
    }
    if (typeof convertedValue === 'boolean' && typeof rawValue !== 'boolean') {
      const parsed = parseBooleanLike(rawValue);
      if (parsed === undefined) {
        problems.push({
          path,
          message: 'deve ser verdadeiro ou falso (true ou false)',
        });
      } else if (parsed !== convertedValue) {
        corrections.push({ container, key, value: parsed });
      }
      return;
    }
    if (
      typeof rawValue === 'object' &&
      rawValue !== null &&
      depth < MAX_INSPECTION_DEPTH
    ) {
      pending.push({ raw: rawValue, converted: convertedValue, path, depth });
    }
  };

  // Pilha explícita: a profundidade do payload não vira profundidade de
  // chamadas.
  while (pending.length > 0) {
    const node = pending.pop() as PendingNode;
    if (Array.isArray(node.raw)) {
      if (!Array.isArray(node.converted)) continue;
      const rawItems = node.raw as unknown[];
      const convertedItems = node.converted as unknown[];
      rawItems.forEach((item, index) =>
        visit(
          rawItems,
          index,
          item,
          convertedItems[index],
          node.depth + 1,
          node.path,
        ),
      );
    } else if (isNonArrayObject(node.raw)) {
      if (typeof node.converted !== 'object' || node.converted === null) {
        continue;
      }
      const rawObject = node.raw;
      const convertedObject = node.converted as Record<string, unknown>;
      const rules = blankMeansNoValue ? rulesOf(convertedObject) : undefined;
      for (const key of Object.keys(rawObject)) {
        visit(
          rawObject,
          key,
          rawObject[key],
          convertedObject[key],
          node.depth + 1,
          node.path,
          rules?.get(key),
        );
      }
    }
  }

  return { problems, corrections };
}

function toValidationError(problem: ImplicitCoercionProblem): ValidationError {
  const error = new ValidationError();
  error.property = problem.path;
  error.constraints = { implicitCoercion: problem.message };
  error.children = [];
  return error;
}

/**
 * ValidationPipe que mantém a conversão implícita de tipos (útil para query
 * strings e formulários multipart) sem deixar que ela troque o valor enviado.
 *
 * Antes da validação normal, converte o payload uma vez para comparar com o
 * original: recusa com 400 o que a conversão distorceria e corrige no próprio
 * payload os booleanos escritos como texto ("false" chega como `false`, e não
 * como `true`) e, no corpo, o campo opcional em branco. Depois disso a
 * validação segue exatamente como no ValidationPipe padrão.
 */
export class StrictCoercionValidationPipe extends ValidationPipe {
  override async transform(
    value: unknown,
    metadata: ArgumentMetadata,
  ): Promise<unknown> {
    const effective = this.expectedType
      ? { ...metadata, metatype: this.expectedType }
      : metadata;
    const metatype = effective.metatype;

    if (
      this.transformOptions?.enableImplicitConversion &&
      metatype &&
      typeof value === 'object' &&
      value !== null &&
      this.toValidate(effective)
    ) {
      this.stripProtoKeys(value);

      let converted: unknown;
      try {
        converted = plainToInstance(
          metatype as ClassConstructor<unknown>,
          value,
          this.transformOptions,
        );
      } catch {
        // A transformação real, logo abaixo, falha do mesmo jeito e devolve o
        // erro de sempre; a comparação só não tem o que comparar.
        converted = undefined;
      }

      if (converted !== undefined) {
        const { problems, corrections } = inspectImplicitCoercion(
          value,
          converted,
          // Na query string, `?pagina=` continua valendo como não informado.
          { blankMeansNoValue: effective.type === 'body' },
        );
        if (problems.length > 0) {
          throw await this.exceptionFactory(
            problems.slice(0, MAX_REPORTED_PROBLEMS).map(toValidationError),
          );
        }
        for (const correction of corrections) {
          (correction.container as Record<string | number, unknown>)[
            correction.key
          ] = correction.value;
        }
      }
    }

    return super.transform(value, metadata);
  }
}
