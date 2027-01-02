import type { AxiosError } from "axios";
import api, { TENANT_HEADER_NAME } from "@/lib/api";
import { isOfflineRequestError } from "./offline-cache";
import {
  enqueueOfflineMutation,
  findQueuedItem,
  findServerId,
  rememberServerId,
  replaceQueuedData,
  retryOfflineQueueItem,
  type OfflineQueueItem,
  type OfflineQueueMetadata,
} from "./offline-sync";
import { createStableId } from "./stable-id";
import { IDEMPOTENCY_HEADER_NAME } from "./submission-key";

export type SavedOffline = {
  offlineQueued: true;
  offlineQueueItemId: string;
  offlineQueueDeduplicated: boolean;
};

export type OfflineWrite = {
  /** Caminho do módulo, como `/pts`. Com `id`, é edição. */
  path: string;
  id?: string;
  data: object;
  /** Nome que a pessoa lê na fila: o tipo do documento e o título. */
  label: string;
  companyId?: string;
  timeout?: number;
  /**
   * Identidade do documento na tela, a mesma em todo clique em salvar. Se a
   * resposta se perder, salvar de novo não cria outro.
   */
  documentKey?: string;
  /** Versão que a pessoa viu: a edição atrasada não apaga a de outra pessoa. */
  baseUpdatedAt?: string;
  correlationId?: string;
  dedupeKey?: string;
  meta?: OfflineQueueMetadata;
  /** Para o que não pode esperar na fila, como uma assinatura. */
  offlineError?: (cause: unknown) => unknown;
};

export const documentLabel = (type: string, title?: unknown) =>
  typeof title === "string" && title.trim() ? `${type}: ${title.trim()}` : type;

/**
 * Salva no servidor. Sem conexão, guarda na fila com a mesma chave e devolve o
 * documento como ele está na tela.
 */
export async function saveOrQueue<T>(
  write: OfflineWrite,
): Promise<T | (T & SavedOffline)> {
  const serverId = write.id
    ? (findServerId(write.id) ?? write.id)
    : findServerId(write.documentKey);
  const url = serverId ? `${write.path}/${serverId}` : write.path;

  const guarded = {
    ...write.data,
    ...(write.baseUpdatedAt && serverId === write.id
      ? { _conflict_guard_updated_at: write.baseUpdatedAt }
      : {}),
  };
  const queued = await findQueuedItem({
    id: write.id,
    dedupeKey: write.dedupeKey,
    idempotencyKey: write.documentKey,
    editUrl: serverId && url,
  });
  if (queued) {
    // Aberto de novo depois de um conflito, o documento parte da versão atual.
    const data = queued.method === "patch" ? guarded : write.data;
    return sendQueued<T>(
      write,
      await replaceQueuedData(queued, { data, label: write.label }),
    );
  }

  const idempotencyKey =
    (!serverId && write.documentKey) || createStableId();
  try {
    const response = await api[serverId ? "patch" : "post"]<
      T & { id?: string }
    >(url, write.data, {
      ...(write.timeout ? { timeout: write.timeout } : {}),
      headers: {
        ...(write.companyId ? { [TENANT_HEADER_NAME]: write.companyId } : {}),
        [IDEMPOTENCY_HEADER_NAME]: idempotencyKey,
      },
    });
    if (!serverId && response.data.id) {
      rememberServerId({ idempotencyKey }, response.data.id);
    }
    return response.data;
  } catch (error) {
    if (!isOfflineRequestError(error as AxiosError)) throw error;
    if (write.offlineError) throw write.offlineError(error);

    const item = await enqueueOfflineMutation({
      url,
      method: serverId ? "patch" : "post",
      data: serverId ? guarded : write.data,
      label: write.label,
      companyId: write.companyId,
      correlationId: write.correlationId,
      dedupeKey: write.dedupeKey,
      idempotencyKey,
      meta: write.meta,
    });
    return asSavedOffline<T>(write, item);
  }
}

/** O documento já esperava na fila: o conteúdo novo entra no lugar do antigo. */
async function sendQueued<T>(
  write: OfflineWrite,
  item: OfflineQueueItem,
): Promise<T | (T & SavedOffline)> {
  const result = await retryOfflineQueueItem(item.id, { fromForm: true });
  if (result.status === "sent") {
    return (result.data ?? {
      ...write.data,
      id: findServerId(item.id) ?? write.id,
    }) as T;
  }
  if (result.status === "conflict" || result.status === "rejected") {
    throw result.error;
  }
  if (write.offlineError) throw write.offlineError(undefined);
  return asSavedOffline<T>(write, item, true);
}

const asSavedOffline = <T>(
  write: OfflineWrite,
  item: OfflineQueueItem & { deduplicated?: true },
  deduplicated = Boolean(item.deduplicated),
) =>
  ({
    ...(write.id ? {} : { status: "Pendente" }),
    ...write.data,
    company_id: item.companyId,
    id: write.id ?? item.id,
    created_at: item.createdAt,
    // Salvar de novo sem conexão continua comparando com a versão do servidor.
    updated_at: write.baseUpdatedAt ?? item.createdAt,
    offlineQueued: true,
    offlineQueueItemId: item.id,
    offlineQueueDeduplicated: deduplicated,
  }) as unknown as T & SavedOffline;
