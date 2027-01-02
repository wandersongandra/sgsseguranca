import type { AxiosError } from "axios";
import api, { TENANT_HEADER_NAME } from "@/lib/api";
import { isAdminGeralAccount } from "@/lib/auth-session-state";
import { extractApiErrorMessage } from "@/lib/error-handler";
import { secureOfflineDB } from "./offline-db-secure";
import { selectedTenantStore } from "./selectedTenantStore";
import { sessionStore } from "./sessionStore";
import { createStableId } from "./stable-id";
import { IDEMPOTENCY_HEADER_NAME } from "./submission-key";
import { tokenStore } from "./tokenStore";

/**
 * Fila do que foi salvo sem conexão.
 *
 * - Cada documento é guardado inteiro e cifrado neste aparelho, e só sai daqui
 *   depois de o servidor confirmar ou de a pessoa remover.
 * - Pertence a quem salvou e à empresa em que salvou. Sair do sistema não apaga
 *   a fila, e outra pessoa não a vê nem a envia.
 * - Toda tentativa leva a mesma chave, e o servidor não grava duas vezes.
 */

/**
 * `retry_waiting` tenta de novo sozinho. `conflict` (o documento mudou no
 * servidor) e `rejected` (o servidor recusou) esperam a decisão da pessoa.
 */
export type OfflineQueueState =
  | "queued"
  | "retry_waiting"
  | "conflict"
  | "rejected";

export type OfflineQueueMetadata = {
  module?: string;
  entityType?: string;
  draftId?: string;
  source?: string;
};

export type OfflineQueueItem = {
  id: string;
  correlationId: string;
  dedupeKey?: string;
  idempotencyKey: string;
  userId: string;
  companyId: string;
  url: string;
  method: "post" | "patch";
  data: unknown;
  createdAt: string;
  updatedAt: string;
  label: string;
  state: OfflineQueueState;
  meta?: OfflineQueueMetadata;
  attempts?: number;
  lastAttemptAt?: string;
  lastError?: string;
  lastErrorCode?: string;
  nextRetryAt?: string;
};

export type OfflineQueueInput = Pick<
  OfflineQueueItem,
  "url" | "method" | "data" | "label"
> &
  Partial<
    Pick<
      OfflineQueueItem,
      "correlationId" | "dedupeKey" | "idempotencyKey" | "companyId" | "meta"
    >
  >;

export type OfflineSendResult =
  | { status: "sent"; itemId: string; data?: unknown }
  | {
      status: "pending" | "conflict" | "rejected";
      itemId: string;
      item: OfflineQueueItem;
      error?: unknown;
    }
  | { status: "offline" | "missing"; itemId: string };

type OfflineItemEventStatus =
  | "enqueued"
  | "deduplicated"
  | "syncing"
  | "sent"
  | "retry_scheduled"
  | "conflict"
  | "rejected"
  | "removed";

const STORE = "sgs-queue";
/** O formato antigo apagava o endereço de envio: não há como aproveitar. */
const LEGACY_QUEUE_KEY = "gst.offline.queue";
const SEND_LOCK = "sgs-offline-queue";
const SEND_TIMEOUT_MS = 120_000;
const BASE_RETRY_DELAY_MS = 2_000;
const MAX_RETRY_DELAY_MS = 5 * 60 * 1000;
/** Aparelho compartilhado: o que outra pessoa deixou e não voltou a enviar. */
const ABANDONED_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/** 409 que passa sozinho: o mesmo envio em curso, ou o registro ocupado. */
const BUSY_CODES = new Set(["IDEMPOTENCY_IN_PROGRESS", "RECORD_BUSY"]);

const isBrowser = () => typeof window !== "undefined";

/** Sem token, a chamada à API encerraria a sessão que ainda está abrindo. */
const canSend = () =>
  isBrowser() && navigator.onLine && Boolean(tokenStore.get());

// ---------------------------------------------------------------------------
// Armazenamento: um registro por documento, para duas gravações ao mesmo tempo
// não apagarem uma à outra.
// ---------------------------------------------------------------------------

const readItem = (id: string) =>
  secureOfflineDB.get<OfflineQueueItem>(STORE, id);

async function saveItem(item: OfflineQueueItem): Promise<OfflineQueueItem> {
  await secureOfflineDB.save(STORE, item.id, item);
  void notifyQueueUpdated();
  return item;
}

async function readEveryItem(): Promise<OfflineQueueItem[]> {
  if (!isBrowser()) return [];
  const ids = await secureOfflineDB.keys(STORE);
  const items = await Promise.all(ids.map(readItem));
  return items.filter((item): item is OfflineQueueItem => Boolean(item?.url));
}

/** O administrador geral atende várias empresas; os outros, só a própria. */
function belongsToCurrentPerson(item: OfflineQueueItem): boolean {
  const session = sessionStore.get();
  return (
    item.userId === session?.userId &&
    (item.companyId === session.companyId || isAdminGeralAccount(session))
  );
}

async function readQueue(): Promise<OfflineQueueItem[]> {
  if (!sessionStore.get()) return [];
  return (await readEveryItem())
    .filter(belongsToCurrentPerson)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function dropAbandonedItems(): Promise<void> {
  await secureOfflineDB.del(STORE, LEGACY_QUEUE_KEY);
  const userId = sessionStore.get()?.userId;
  const limit = Date.now() - ABANDONED_AFTER_MS;
  for (const item of await readEveryItem()) {
    if (item.userId !== userId && Date.parse(item.updatedAt) < limit) {
      await secureOfflineDB.del(STORE, item.id);
    }
  }
}

// ---------------------------------------------------------------------------
// Avisos para as telas. O conteúdo do documento não sai em evento.
// ---------------------------------------------------------------------------

function emit(name: string, detail: unknown): void {
  if (isBrowser()) {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  }
}

const summarizeItem = (item: OfflineQueueItem) => ({
  id: item.id,
  correlationId: item.correlationId,
  dedupeKey: item.dedupeKey,
  label: item.label,
  state: item.state,
  attempts: item.attempts,
  nextRetryAt: item.nextRetryAt,
  meta: item.meta,
});

async function notifyQueueUpdated(): Promise<void> {
  const items = await readQueue();
  emit("app:offline-queue-updated", {
    count: items.length,
    items: items.map(summarizeItem),
  });
}

export type OfflineItemEvent = CustomEvent<{
  status: OfflineItemEventStatus;
  item: ReturnType<typeof summarizeItem>;
  error?: string;
  /** O envio partiu do botão de salvar, e a própria tela conta o resultado. */
  fromForm: boolean;
}>;

/** Item que um formulário aberto está salvando agora. */
let savingFromForm: string | undefined;

function emitItem(
  status: OfflineItemEventStatus,
  item: OfflineQueueItem,
  error?: string,
): void {
  emit("app:offline-sync-item", {
    status,
    item: summarizeItem(item),
    error,
    fromForm: item.id === savingFromForm,
  });
}

// ---------------------------------------------------------------------------
// Guardar
// ---------------------------------------------------------------------------

export async function enqueueOfflineMutation(
  input: OfflineQueueInput,
): Promise<OfflineQueueItem & { deduplicated?: true }> {
  const session = sessionStore.get();
  const companyId = isAdminGeralAccount(session)
    ? (input.companyId ?? selectedTenantStore.get()?.companyId)
    : session?.companyId;
  if (!session || !companyId) {
    throw new Error(
      "Entre no sistema e escolha a empresa para guardar documentos sem conexão.",
    );
  }

  const existing =
    input.dedupeKey && (await findQueuedItem({ dedupeKey: input.dedupeKey }));
  if (existing) {
    return { ...(await replaceQueuedData(existing, input)), deduplicated: true };
  }

  const now = new Date().toISOString();
  const id = createStableId();
  const item = await saveItem({
    id,
    correlationId: input.correlationId ?? id,
    dedupeKey: input.dedupeKey,
    idempotencyKey: input.idempotencyKey ?? createStableId(),
    userId: session.userId,
    companyId,
    url: input.url,
    method: input.method,
    data: input.data,
    createdAt: now,
    updatedAt: now,
    label: input.label,
    state: "queued",
    meta: input.meta,
  });
  emitItem("enqueued", item);
  scheduleNextSend();
  return item;
}

/** O item que guarda o mesmo documento, por qualquer um dos seus nomes. */
export async function findQueuedItem(target: {
  /** Id provisório, o da própria fila. */
  id?: string;
  dedupeKey?: string;
  /** Chave da criação ainda não enviada. */
  idempotencyKey?: string;
  /** Endereço da edição que espera na fila. */
  editUrl?: string;
}): Promise<OfflineQueueItem | undefined> {
  return (await readQueue()).find(
    (item) =>
      item.id === target.id ||
      (item.dedupeKey && item.dedupeKey === target.dedupeKey) ||
      item.idempotencyKey === target.idempotencyKey ||
      (item.method === "patch" && item.url === target.editUrl),
  );
}

/**
 * Salvar de novo o que ainda não foi enviado atualiza o mesmo item. A criação
 * mantém a chave, porque a primeira tentativa pode ter chegado ao servidor; a
 * edição ganha outra, para o conteúdo novo não passar por repetição do antigo.
 */
export async function replaceQueuedData(
  existing: OfflineQueueItem,
  { data, label }: Pick<OfflineQueueInput, "data" | "label">,
): Promise<OfflineQueueItem> {
  const item = await saveItem({
    ...restarted(existing),
    data: { ...(existing.data as object), ...(data as object) },
    label,
    idempotencyKey:
      existing.method === "post" ? existing.idempotencyKey : createStableId(),
  });
  emitItem("deduplicated", item);
  scheduleNextSend();
  return item;
}

const restarted = (item: OfflineQueueItem): OfflineQueueItem => ({
  ...item,
  state: "queued",
  updatedAt: new Date().toISOString(),
  attempts: undefined,
  lastError: undefined,
  lastErrorCode: undefined,
  nextRetryAt: undefined,
});

export const getOfflineQueueCount = async () => (await readQueue()).length;

export const getOfflineQueueSnapshot = () => readQueue();

export async function removeOfflineQueueItem(itemId: string): Promise<void> {
  const item = await findQueuedItem({ id: itemId });
  if (!item) return;
  await secureOfflineDB.del(STORE, itemId);
  void notifyQueueUpdated();
  emitItem("removed", item);
}

// ---------------------------------------------------------------------------
// Enviar
// ---------------------------------------------------------------------------

/** Id provisório ou chave da tela → id que o servidor deu ao documento. */
const serverIds = new Map<string, string>();

export const findServerId = (localId = "") => serverIds.get(localId);

export function rememberServerId(
  item: Pick<OfflineQueueItem, "idempotencyKey"> & { id?: string },
  serverId: string,
): void {
  serverIds.set(item.idempotencyKey, serverId);
  if (item.id) serverIds.set(item.id, serverId);
}

async function sendItem(item: OfflineQueueItem): Promise<OfflineSendResult> {
  emitItem("syncing", item);
  try {
    const response = await api.request<{ id?: string } | undefined>({
      url: item.url,
      method: item.method,
      data: item.data,
      timeout: SEND_TIMEOUT_MS,
      headers: {
        [TENANT_HEADER_NAME]: item.companyId,
        [IDEMPOTENCY_HEADER_NAME]: item.idempotencyKey,
      },
    });
    return await settleSent(item, response.data?.id, response.data);
  } catch (error) {
    return settleFailure(item, error);
  }
}

async function settleSent(
  sent: OfflineQueueItem,
  serverId?: string,
  data?: unknown,
): Promise<OfflineSendResult> {
  if (sent.method === "post" && serverId) rememberServerId(sent, serverId);

  const current = await readItem(sent.id);
  if (current && current.updatedAt !== sent.updatedAt) {
    // Salvo de novo enquanto este envio estava a caminho: falta mandar o resto.
    const item =
      current.method === "post" && serverId
        ? await saveItem(asEditOf(current, serverId))
        : current;
    return { status: "pending", itemId: sent.id, item };
  }

  await secureOfflineDB.del(STORE, sent.id);
  void notifyQueueUpdated();
  emitItem("sent", sent);
  return { status: "sent", itemId: sent.id, data };
}

/** A criação já está no servidor; o que mudou depois dela vai como edição. */
const asEditOf = (
  item: OfflineQueueItem,
  serverId: string,
): OfflineQueueItem => ({
  ...restarted(item),
  method: "patch",
  url: `/${item.url.split("/")[1]}/${serverId}`,
  idempotencyKey: createStableId(),
});

function readFailure(error: unknown) {
  const response = (error as AxiosError | undefined)?.response;
  const { error: body } = (response?.data ?? {}) as {
    error?: { code?: string; details?: { resourceId?: string } };
  };
  return {
    status: response?.status,
    code: body?.code ?? "",
    savedId: body?.details?.resourceId,
  };
}

async function settleFailure(
  sent: OfflineQueueItem,
  error: unknown,
): Promise<OfflineSendResult> {
  const { status, code, savedId } = readFailure(error);
  const itemId = sent.id;

  // Sessão encerrada: continua guardado e segue depois do próximo login.
  if (status === 401) return { status: "offline", itemId };
  if (code === "IDEMPOTENCY_RESPONSE_UNAVAILABLE") {
    return settleSent(sent, savedId);
  }

  const current = await readItem(itemId);
  if (!current) return { status: "missing", itemId };
  if (code === "IDEMPOTENCY_KEY_REUSED" && savedId && sent.method === "post") {
    rememberServerId(sent, savedId);
    return sendItem(await saveItem(asEditOf(current, savedId)));
  }
  if (current.updatedAt !== sent.updatedAt) {
    return { status: "pending", itemId, item: current };
  }

  const temporary =
    !status ||
    status >= 500 ||
    status === 408 ||
    status === 429 ||
    BUSY_CODES.has(code);
  const attempts = (sent.attempts ?? 0) + 1;
  const lastError = status
    ? await extractApiErrorMessage(error)
    : "O servidor não respondeu. O envio será tentado de novo.";
  const item = await saveItem({
    ...sent,
    attempts,
    lastAttemptAt: new Date().toISOString(),
    lastError,
    lastErrorCode: code,
    state: temporary
      ? "retry_waiting"
      : status === 409
        ? "conflict"
        : "rejected",
    nextRetryAt: temporary
      ? new Date(Date.now() + retryDelay(attempts)).toISOString()
      : undefined,
  });

  if (item.state === "conflict" || item.state === "rejected") {
    emitItem(item.state, item, lastError);
    return { status: item.state, itemId, item, error };
  }
  emitItem("retry_scheduled", item, lastError);
  return { status: "pending", itemId, item, error };
}

const retryDelay = (attempt: number) =>
  Math.min(BASE_RETRY_DELAY_MS * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);

/** Uma aba envia por vez. Com `ifAvailable`, a outra deixa para depois. */
async function withSendLock<T>(
  work: () => Promise<T>,
  options: LockOptions = {},
): Promise<T | undefined> {
  if (!navigator.locks) return work();
  return navigator.locks.request(SEND_LOCK, options, (lock) =>
    lock ? work() : Promise.resolve(undefined),
  );
}

/** Envio pedido pela pessoa: não espera o intervalo entre tentativas. */
export async function retryOfflineQueueItem(
  itemId: string,
  { fromForm = false } = {},
): Promise<OfflineSendResult> {
  if (!canSend()) return { status: "offline", itemId };

  savingFromForm = fromForm ? itemId : undefined;
  emit("app:offline-sync-started", { total: 1, itemId });
  const result = (await withSendLock<OfflineSendResult>(async () => {
    const item = await findQueuedItem({ id: itemId });
    if (!item) return { status: "missing", itemId };
    return sendItem(
      // A pessoa conferiu a lista e decidiu reenviar: é uma gravação nova.
      item.lastErrorCode === "IDEMPOTENCY_OUTCOME_UNKNOWN"
        ? await saveItem({ ...item, idempotencyKey: createStableId() })
        : item,
    );
  })) ?? { status: "offline", itemId };
  savingFromForm = undefined;
  emit("app:offline-sync-completed", { itemId, status: result.status });
  scheduleNextSend();
  return result;
}

let flushing: Promise<void> | null = null;

/** Envia a fila em ordem. Uma chamada durante o envio espera a que já corre. */
export function flushOfflineQueue({ onlyDue = false } = {}): Promise<void> {
  flushing ??= flush(onlyDue).finally(() => {
    flushing = null;
  });
  return flushing;
}

const sendTime = ({ state, nextRetryAt }: OfflineQueueItem) => {
  if (state === "conflict" || state === "rejected") return Infinity;
  return nextRetryAt ? Date.parse(nextRetryAt) : 0;
};

async function flush(onlyDue: boolean): Promise<void> {
  if (!canSend()) return;

  const limit = onlyDue ? Date.now() : Number.MAX_SAFE_INTEGER;
  await withSendLock(
    async () => {
      const waiting = (await readQueue()).filter(
        (item) => sendTime(item) <= limit,
      );
      if (waiting.length === 0) return;

      const summary = { total: waiting.length, sent: 0, failed: 0, pending: 0 };
      emit("app:offline-sync-started", summary);
      for (const { id } of waiting) {
        // Enquanto os outros eram enviados, o item pode ter mudado ou saído da
        // fila, e quem usa o aparelho pode ser outra pessoa.
        const item = await findQueuedItem({ id });
        if (!item) continue;
        const status = canSend() ? (await sendItem(item)).status : "offline";
        if (status === "sent") summary.sent += 1;
        else if (status === "conflict" || status === "rejected") {
          summary.failed += 1;
        } else if (status !== "missing") summary.pending += 1;
      }
      emit("app:offline-sync-completed", summary);
    },
    { ifAvailable: true },
  );
  scheduleNextSend();
}

let sendTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleNextSend(): void {
  void readQueue().then((items) => {
    const next = Math.min(...items.map(sendTime));
    clearTimeout(sendTimer);
    if (!Number.isFinite(next)) return;
    sendTimer = setTimeout(
      () => void flushOfflineQueue({ onlyDue: true }),
      Math.max(BASE_RETRY_DELAY_MS, next - Date.now()),
    );
  });
}

/** Liga o envio automático: ao voltar a conexão e ao entrar no sistema. */
export const registerOfflineSync = () => {
  if (!isBrowser()) return () => undefined;

  const send = () => void flushOfflineQueue();
  const onSignedIn = () => {
    void notifyQueueUpdated();
    void dropAbandonedItems();
    send();
  };

  window.addEventListener("online", send);
  const unsubscribe = sessionStore.subscribe((session) => {
    if (session) onSignedIn();
  });
  if (sessionStore.get()) onSignedIn();

  return () => {
    window.removeEventListener("online", send);
    unsubscribe();
    clearTimeout(sendTimer);
  };
};
