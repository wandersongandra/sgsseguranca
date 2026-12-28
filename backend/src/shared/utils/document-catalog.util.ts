import { BadRequestException, NotFoundException } from '@nestjs/common';
import { In, Repository } from 'typeorm';

type CompanyScopedCatalogEntity = {
  id: string;
  company_id: string;
  status?: boolean;
  deleted_at?: Date | null;
};

type CatalogRepositoryLike<T extends CompanyScopedCatalogEntity> = Partial<
  Pick<Repository<T>, 'findOne' | 'exist' | 'find' | 'count'>
>;

function hasMethod<T extends object, K extends keyof T>(
  obj: T,
  key: K,
): obj is T & Record<K, (...args: never[]) => unknown> {
  return typeof obj[key] === 'function';
}

export async function assertActiveCatalogEntityId<
  T extends CompanyScopedCatalogEntity,
>(
  repo: CatalogRepositoryLike<T>,
  companyId: string,
  id: string | null | undefined,
  label: string,
  options?: {
    missingError?: 'bad_request' | 'not_found';
    missingMessage?: string;
    checkStatus?: boolean;
    loadEntity?: boolean;
  },
): Promise<T | null> {
  if (!id) {
    return null;
  }

  if (
    hasMethod(repo, 'exist') &&
    !options?.checkStatus &&
    !options?.loadEntity
  ) {
    const exists = await repo.exist({
      where: { id, company_id: companyId } as never,
    });
    if (exists) {
      return null;
    }

    if (hasMethod(repo, 'findOne')) {
      const withDeleted = await repo.findOne({
        where: { id, company_id: companyId } as never,
        withDeleted: true,
      });
      if (withDeleted?.deleted_at) {
        throw new BadRequestException(
          `${label} removido(a) do catálogo não pode ser adicionado(a) ao documento.`,
        );
      }
    }
  } else if (hasMethod(repo, 'findOne')) {
    const active = await repo.findOne({
      where: { id, company_id: companyId } as never,
    });
    if (active) {
      if (options?.checkStatus && active.status === false) {
        throw new BadRequestException(
          `${label} inativo(a) no catálogo não pode ser adicionado(a) ao documento.`,
        );
      }
      return active;
    }

    const withDeleted = await repo.findOne({
      where: { id, company_id: companyId } as never,
      withDeleted: true,
    });
    if (withDeleted?.deleted_at) {
      throw new BadRequestException(
        `${label} removido(a) do catálogo não pode ser adicionado(a) ao documento.`,
      );
    }
  }

  const missingMessage =
    options?.missingMessage ??
    (options?.missingError === 'not_found'
      ? 'Referência não encontrada.'
      : `${label} inválido para a empresa/tenant atual.`);

  if (options?.missingError === 'not_found') {
    throw new NotFoundException(missingMessage);
  }
  throw new BadRequestException(missingMessage);
}

export async function assertActiveCatalogEntityIds<
  T extends CompanyScopedCatalogEntity,
>(
  repo: CatalogRepositoryLike<T>,
  companyId: string,
  ids: string[] | undefined,
  label: string,
): Promise<void> {
  const uniqueIds = Array.from(new Set((ids || []).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return;
  }

  if (hasMethod(repo, 'count')) {
    const count = await repo.count({
      where: { id: In(uniqueIds), company_id: companyId } as never,
    });
    if (count === uniqueIds.length) {
      return;
    }

    if (hasMethod(repo, 'find')) {
      const withDeleted = await repo.find({
        where: { id: In(uniqueIds), company_id: companyId } as never,
        withDeleted: true,
      });
      if (withDeleted.some((row) => Boolean(row.deleted_at))) {
        throw new BadRequestException(
          `${label} contém item(ns) removido(s) do catálogo e não pode(m) ser adicionado(s).`,
        );
      }
    }
  } else if (hasMethod(repo, 'find')) {
    const active = await repo.find({
      where: { id: In(uniqueIds), company_id: companyId } as never,
    });
    if (active.length === uniqueIds.length) {
      if (active.some((row) => row.status === false)) {
        throw new BadRequestException(
          `${label} contém item(ns) inativo(s) no catálogo e não pode(m) ser adicionado(s).`,
        );
      }
      return;
    }

    const withDeleted = await repo.find({
      where: { id: In(uniqueIds), company_id: companyId } as never,
      withDeleted: true,
    });
    if (withDeleted.some((row) => Boolean(row.deleted_at))) {
      throw new BadRequestException(
        `${label} contém item(ns) removido(s) do catálogo e não pode(m) ser adicionado(s).`,
      );
    }
  }

  throw new BadRequestException(
    `${label} contém vínculo(s) inválido(s) para a empresa/tenant atual.`,
  );
}
