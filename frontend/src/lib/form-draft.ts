import {
  createOfflineCacheContext,
  type OfflineCacheContext,
} from "./offline-cache";
import { secureOfflineDB } from "./offline-db-secure";
import { isSensitiveDraftExpired } from "./sensitive-draft-sanitizer";
import { sessionStore } from "./sessionStore";

const STORE = "sgs-cache";

type StoredDraft<T> = { savedAt: number; values: T };

/** O rascunho é de uma pessoa, na empresa em que ela está. */
export const formDraftKey = (formId: string): string => {
  const { tenantId } = createOfflineCacheContext();
  const session = sessionStore.get();
  return [
    "sgs.draft",
    tenantId,
    session?.companyId ?? "-",
    session?.userId ?? "-",
    formId,
  ].join(".");
};

/** Sair do sistema ou trocar de empresa limpa o aparelho: nada grava depois. */
const isSameSession = (context: OfflineCacheContext) => {
  const now = createOfflineCacheContext();
  return (
    now.generation === context.generation && now.tenantId === context.tenantId
  );
};

// Uma operação por vez: apagar enquanto outra ainda cifra deixaria o rascunho.
let queue: Promise<unknown> = Promise.resolve();
const inOrder = <T>(task: () => Promise<T>): Promise<T> => {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
};

/** Cifrado, sem dados sensíveis, e vale 6 horas, como os outros rascunhos. */
export const saveFormDraft = <T>(
  key: string,
  values: T,
  context: OfflineCacheContext,
): Promise<void> =>
  inOrder(async () => {
    if (!isSameSession(context)) return;
    await secureOfflineDB.set<StoredDraft<T>>(STORE, key, {
      savedAt: Date.now(),
      values,
    });
    if (!isSameSession(context)) await secureOfflineDB.del(STORE, key);
  });

export const readFormDraft = <T>(key: string): Promise<T | null> =>
  inOrder(async () => {
    const draft = await secureOfflineDB.get<StoredDraft<T>>(STORE, key);
    if (!draft) return null;
    if (!isSensitiveDraftExpired({ savedAt: draft.savedAt })) {
      return draft.values;
    }
    await secureOfflineDB.del(STORE, key);
    return null;
  });

export const deleteFormDraft = (key: string): Promise<void> =>
  inOrder(() => secureOfflineDB.del(STORE, key));
