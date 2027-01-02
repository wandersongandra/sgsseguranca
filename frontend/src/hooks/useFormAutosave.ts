"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import {
  deleteFormDraft,
  formDraftKey,
  readFormDraft,
  saveFormDraft,
} from "@/lib/form-draft";
import { createOfflineCacheContext } from "@/lib/offline-cache";

const SAVE_DELAY_MS = 1500;

interface UseFormAutosaveOptions<T extends FieldValues> {
  formId: string;
  form: Pick<UseFormReturn<T>, "subscribe" | "getValues">;
  onRestore: (draft: T) => void;
  enabled?: boolean;
}

/**
 * Guarda no aparelho o que a pessoa digitou e ainda não salvou.
 *
 * Só há rascunho depois de uma edição dela. Gravar a tela em branco tomaria o
 * lugar do que ela escreveu antes, e o aviso apareceria para quem só abriu o
 * formulário. As mudanças chegam por assinatura: a tela não é redesenhada a
 * cada tecla.
 */
export function useFormAutosave<T extends FieldValues>({
  formId,
  form: { subscribe, getValues },
  onRestore,
  enabled = true,
}: UseFormAutosaveOptions<T>) {
  const key = formDraftKey(formId);
  const [found, setFound] = useState<{ key: string; values: T } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastContent = useRef<string | null>(null);
  const edited = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void readFormDraft<T>(key).then((values) => {
      if (values && !cancelled) setFound({ key, values });
    });
    return () => {
      cancelled = true;
    };
  }, [key, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const context = createOfflineCacheContext();
    edited.current = false;

    const save = () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      if (!edited.current) {
        // A pessoa apagou o que tinha escrito: não há o que recuperar.
        lastContent.current = null;
        void deleteFormDraft(key);
        return;
      }
      const values = getValues();
      const content = JSON.stringify(values);
      if (content === lastContent.current) return;
      lastContent.current = content;
      void saveFormDraft(key, values, context);
    };

    const unsubscribe = subscribe({
      formState: { values: true, isDirty: true },
      callback: ({ isDirty = false }) => {
        if (!isDirty && !edited.current) return;
        edited.current = isDirty;
        clearTimeout(timer.current);
        timer.current = setTimeout(save, SAVE_DELAY_MS);
      },
    });

    // O celular pode encerrar a página assim que ela sai da frente.
    const saveBeforeHiding = () => {
      if (timer.current && document.visibilityState === "hidden") save();
    };
    document.addEventListener("visibilitychange", saveBeforeHiding);

    return () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      unsubscribe();
      document.removeEventListener("visibilitychange", saveBeforeHiding);
    };
  }, [key, enabled, subscribe, getValues]);

  /** O documento foi salvo ou o rascunho, descartado: não grava de novo. */
  const clearDraft = useCallback(async () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    lastContent.current = JSON.stringify(getValues());
    setFound(null);
    await deleteFormDraft(key);
  }, [key, getValues]);

  const hasDraft = enabled && found?.key === key;

  const restoreDraft = () => {
    if (!hasDraft) return;
    // O que o rascunho não guarda (anexo, assinatura) fica como está na tela.
    onRestore({ ...getValues(), ...found.values });
    // O que ela digitou antes de recuperar já pode estar gravado no lugar.
    clearTimeout(timer.current);
    timer.current = undefined;
    void saveFormDraft(key, found.values, createOfflineCacheContext());
    setFound(null);
    toast.success("Rascunho recuperado com sucesso!");
  };

  const discardDraft = async () => {
    await clearDraft();
    toast.info("Rascunho descartado.");
  };

  return { hasDraft, restoreDraft, discardDraft, clearDraft };
}
