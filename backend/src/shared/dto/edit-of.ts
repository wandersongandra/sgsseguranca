import type { Type } from '@nestjs/common';
// eslint-disable-next-line no-restricted-imports -- é aqui que ele é ajustado
import { PartialType } from '@nestjs/mapped-types';

/**
 * Classe de edição a partir da de cadastro: o campo ausente fica como está, e
 * `null` só vale onde o cadastro já aceita "sem valor".
 *
 * O `PartialType` puro aceita `null` em qualquer campo. Limpar a data de um
 * checklist gravava 01/01/1970, e limpar a descrição de uma não conformidade
 * dava erro interno.
 */
export const EditOf = <T>(createDto: Type<T>): Type<Partial<T>> =>
  PartialType(createDto, { skipNullProperties: false });
