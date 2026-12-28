'use client';

import { useEffect, useRef } from 'react';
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

type CatalogEntryConstraint = {
  id: string;
  company_id?: string | null;
  deleted_at?: string | Date | null;
};

type PartialCatalogCandidate<T> = Partial<T> & {
  id?: string;
  nome?: string;
  company_id?: string | null;
  deleted_at?: string | Date | null;
};

function isOptionRemoved(
  deletedAt: string | Date | null | undefined,
  inActive: boolean,
  catalogLoaded: boolean,
): boolean {
  if (deletedAt) {
    return true;
  }
  return catalogLoaded && !inActive;
}

function resolveSelectedOptionId<T>(
  storedItem: PartialCatalogCandidate<T> | null | undefined,
  selectedId: string | null | undefined,
  options?: { companyId?: string | null; fallbackId?: string | null },
): string | undefined {
  const normalizedSelectedId = selectedId?.trim();
  if (!normalizedSelectedId || !storedItem) {
    return undefined;
  }
  const matchesOtherCompany =
    Boolean(options?.companyId) &&
    Boolean(storedItem.company_id) &&
    storedItem.company_id !== options?.companyId;
  if (matchesOtherCompany) {
    return undefined;
  }
  const resolvedId = storedItem.id || options?.fallbackId || undefined;
  return resolvedId === normalizedSelectedId ? resolvedId : undefined;
}

/**
 * Mantém visível no seletor o item salvo no documento quando ele já foi removido
 * do catálogo ativo, enquanto permanecer selecionado. Após desselecionar, sai da lista.
 */
export function mergeSelectedRemovedOption<
  T extends CatalogEntryConstraint & { nome?: string },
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
  const resolvedId = resolveSelectedOptionId(storedItem, selectedId, options);
  if (!resolvedId || !storedItem) {
    return activeOptions;
  }

  const inActive = activeOptions.some((item) => item.id === resolvedId);
  const removed = isOptionRemoved(
    storedItem.deleted_at,
    inActive,
    catalogLoaded,
  );

  if (!inActive) {
    const appended = {
      ...storedItem,
      id: resolvedId,
      ...(removed ? { isRemoved: true } : {}),
    } as SelectableCatalogOption<T>;
    return [...activeOptions, appended];
  }

  if (!removed) {
    return activeOptions;
  }

  return activeOptions.map((item) =>
    item.id === resolvedId ? { ...item, isRemoved: true } : item,
  );
}

function mergeStoredItemIntoList<T extends CatalogEntryConstraint>(
  result: Array<SelectableCatalogOption<T>>,
  includedIndexById: Map<string, number>,
  stored: T,
  inActive: boolean,
  catalogLoaded: boolean,
): void {
  const removed = isOptionRemoved(stored.deleted_at, inActive, catalogLoaded);
  const existingIndex = includedIndexById.get(stored.id);

  if (existingIndex === undefined) {
    includedIndexById.set(stored.id, result.length);
    result.push(
      removed
        ? ({ ...stored, isRemoved: true } as SelectableCatalogOption<T>)
        : stored,
    );
    return;
  }

  if (removed) {
    result[existingIndex] = {
      ...result[existingIndex],
      isRemoved: true,
    } as SelectableCatalogOption<T>;
  }
}

/**
 * Mantém itens removidos selecionados em coleções múltiplas (ex.: EPIs, riscos,
 * atividades, ferramentas e máquinas da APR) enquanto continuarem selecionados.
 */
export function mergeSelectedRemovedList<T extends CatalogEntryConstraint>(
  activeOptions: T[],
  storedItems: T[] | null | undefined,
  selectedIds: string[] | null | undefined,
  catalogLoaded = true,
): Array<SelectableCatalogOption<T>> {
  const selectedSet = new Set((selectedIds ?? []).filter(Boolean));
  const activeIds = new Set(activeOptions.map((item) => item.id));
  const result: Array<SelectableCatalogOption<T>> = [...activeOptions];
  const includedIndexById = new Map(
    activeOptions.map((item, idx) => [item.id, idx]),
  );

  for (const stored of storedItems ?? []) {
    if (stored?.id && selectedSet.has(stored.id)) {
      mergeStoredItemIntoList(
        result,
        includedIndexById,
        stored,
        activeIds.has(stored.id),
        catalogLoaded,
      );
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
  const getValuesRef = useRef(getValues);
  const setValueRef = useRef(setValue);
  getValuesRef.current = getValues;
  setValueRef.current = setValue;

  const uniqueOptionIds = Array.from(new Set(options.map((item) => item.id))).sort();
  const optionIdsKey = uniqueOptionIds.join('\0');

  useEffect(() => {
    if (!ready || !optionIdsKey) {
      return;
    }
    const currentValue = getValuesRef.current(fieldName);
    if (
      typeof currentValue === 'string' &&
      currentValue.length > 0 &&
      optionIdsKey.split('\0').includes(currentValue)
    ) {
      setValueRef.current(
        fieldName,
        currentValue as PathValue<TFieldValues, Path<TFieldValues>>,
        {
          shouldDirty: false,
          shouldTouch: false,
          shouldValidate: false,
        },
      );
    }
  }, [fieldName, optionIdsKey, ready]);
}
