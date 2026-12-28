'use client';

import { useEffect } from 'react';
import type {
  FieldValues,
  Path,
  PathValue,
  UseFormGetValues,
  UseFormSetValue,
} from 'react-hook-form';

export type SelectableCatalogOption<T extends { id: string }> = T & {
  isRemoved?: boolean;
};

type PartialCatalogCandidate<T> = Partial<T> & {
  id?: string;
  nome?: string;
  company_id?: string | null;
  deleted_at?: string | Date | null;
};

/**
 * Mantém visível no seletor o item salvo no documento quando ele já foi removido
 * do catálogo ativo, enquanto permanecer selecionado. Após desselecionar, sai da lista.
 */
export function mergeSelectedRemovedOption<
  T extends {
    id: string;
    nome?: string;
    company_id?: string | null;
    deleted_at?: string | Date | null;
  },
>(
  activeOptions: T[],
  storedItem: PartialCatalogCandidate<T> | null | undefined,
  selectedId: string | null | undefined,
  catalogLoaded = true,
  options?: {
    companyId?: string | null;
    fallbackId?: string | null;
  },
): Array<SelectableCatalogOption<T>> {
  const normalizedSelectedId = selectedId?.trim();
  if (!normalizedSelectedId || !storedItem) {
    return activeOptions;
  }

  if (
    options?.companyId &&
    storedItem.company_id &&
    storedItem.company_id !== options.companyId
  ) {
    return activeOptions;
  }

  const resolvedId = storedItem.id || options?.fallbackId || undefined;
  if (!resolvedId || resolvedId !== normalizedSelectedId) {
    return activeOptions;
  }

  const activeIds = new Set(activeOptions.map((item) => item.id));
  const isRemoved =
    Boolean(storedItem.deleted_at) ||
    (catalogLoaded && !activeIds.has(resolvedId));

  if (!activeIds.has(resolvedId)) {
    const fallbackOption = {
      ...storedItem,
      id: resolvedId,
      ...(isRemoved ? { isRemoved: true } : {}),
    } as SelectableCatalogOption<T>;
    return [...activeOptions, fallbackOption];
  }

  if (isRemoved) {
    return activeOptions.map((item) =>
      item.id === resolvedId ? { ...item, isRemoved: true } : item,
    );
  }

  return activeOptions;
}

/**
 * Mantém itens removidos selecionados em coleções múltiplas (ex.: EPIs, riscos,
 * atividades, ferramentas e máquinas da APR) enquanto continuarem selecionados.
 */
export function mergeSelectedRemovedList<
  T extends {
    id: string;
    company_id?: string | null;
    deleted_at?: string | Date | null;
  },
>(
  activeOptions: T[],
  storedItems: T[] | null | undefined,
  selectedIds: string[] | null | undefined,
  catalogLoaded = true,
): Array<SelectableCatalogOption<T>> {
  const selectedSet = new Set((selectedIds ?? []).filter(Boolean));
  const activeMap = new Map(activeOptions.map((item) => [item.id, item]));
  const result: Array<SelectableCatalogOption<T>> = [];
  const includedIds = new Set<string>();

  for (const item of activeOptions) {
    result.push(item);
    includedIds.add(item.id);
  }

  for (const stored of storedItems ?? []) {
    if (!stored?.id || !selectedSet.has(stored.id)) {
      continue;
    }
    const inActive = activeMap.has(stored.id);
    const isRemoved =
      Boolean(stored.deleted_at) || (catalogLoaded && !inActive);

    if (!includedIds.has(stored.id)) {
      result.push(
        isRemoved
          ? ({ ...stored, isRemoved: true } as SelectableCatalogOption<T>)
          : stored,
      );
      includedIds.add(stored.id);
    } else if (isRemoved) {
      const idx = result.findIndex((entry) => entry.id === stored.id);
      if (idx >= 0) {
        result[idx] = {
          ...result[idx],
          isRemoved: true,
        } as SelectableCatalogOption<T>;
      }
    }
  }

  return result;
}

export function formatCatalogOptionLabel(
  name: string | null | undefined,
  isRemoved?: boolean,
): string {
  const normalized = (name || '').trim() || 'Registro sem nome';
  return isRemoved ? `${normalized} (removido)` : normalized;
}

/**
 * Garante que <select> nativo controlado via register() do react-hook-form
 * reflita no DOM o valor já armazenado quando as <option>s chegam depois.
 */
export function useRhfSelectReconciliation<TFieldValues extends FieldValues>(
  fieldName: Path<TFieldValues>,
  options: Array<{ id: string }>,
  getValues: UseFormGetValues<TFieldValues>,
  setValue: UseFormSetValue<TFieldValues>,
  ready = true,
): void {
  useEffect(() => {
    if (!ready) {
      return;
    }
    const currentValue = getValues(fieldName);
    if (
      typeof currentValue === 'string' &&
      currentValue.length > 0 &&
      options.some((item) => item.id === currentValue)
    ) {
      setValue(
        fieldName,
        currentValue as PathValue<TFieldValues, Path<TFieldValues>>,
        {
          shouldDirty: false,
          shouldTouch: false,
          shouldValidate: false,
        },
      );
    }
  }, [fieldName, getValues, options, ready, setValue]);
}
