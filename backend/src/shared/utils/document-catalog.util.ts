import { BadRequestException, NotFoundException } from '@nestjs/common';
import { In, Repository } from 'typeorm';

type CompanyScopedCatalogEntity = {
  id: string;
  company_id: string;
  status?: boolean;
  deleted_at?: Date | null;
};

type AssertCatalogEntityOptions = {
  missingError?: 'bad_request' | 'not_found';
  missingMessage?: string;
  checkStatus?: boolean;
  loadEntity?: boolean;
};

function throwCatalogMissingError(
  label: string,
  options?: Pick<AssertCatalogEntityOptions, 'missingError' | 'missingMessage'>,
): never {
  if (options?.missingError === 'not_found') {
    throw new NotFoundException(
      options.missingMessage ?? 'Referência não encontrada.',
    );
  }
  throw new BadRequestException(
    options?.missingMessage ?? `${label} inválido para a empresa/tenant atual.`,
  );
}

export async function assertActiveCatalogEntityId<
  T extends CompanyScopedCatalogEntity,
>(
  repo: Pick<Repository<T>, 'findOne'>,
  companyId: string,
  id: string | null | undefined,
  label: string,
  options?: AssertCatalogEntityOptions,
): Promise<T | null> {
  if (!id) {
    return null;
  }

  const entity = await repo.findOne({
    where: { id, company_id: companyId } as never,
    withDeleted: true,
  });

  if (!entity) {
    throwCatalogMissingError(label, options);
  }

  if (entity.deleted_at) {
    throw new BadRequestException(
      `${label} removido(a) do catálogo não pode ser adicionado(a) ao documento.`,
    );
  }

  if (options?.checkStatus && entity.status === false) {
    throw new BadRequestException(
      `${label} inativo(a) no catálogo não pode ser adicionado(a) ao documento.`,
    );
  }

  return options?.loadEntity ? entity : null;
}

export async function assertActiveCatalogEntityIds<
  T extends CompanyScopedCatalogEntity,
>(
  repo: Pick<Repository<T>, 'find'>,
  companyId: string,
  ids: string[] | undefined,
  label: string,
): Promise<void> {
  const uniqueIds = Array.from(new Set((ids || []).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return;
  }

  const rows = await repo.find({
    where: { id: In(uniqueIds), company_id: companyId } as never,
    withDeleted: true,
  });

  if (rows.some((row) => Boolean(row.deleted_at))) {
    throw new BadRequestException(
      `${label} contém item(ns) removido(s) do catálogo e não pode(m) ser adicionado(s).`,
    );
  }

  if (rows.length !== uniqueIds.length) {
    throw new BadRequestException(
      `${label} contém vínculo(s) inválido(s) para a empresa/tenant atual.`,
    );
  }
}
