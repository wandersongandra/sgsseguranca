import { readRaw } from "./testing/secure-storage";
import { waitFor } from "@testing-library/react";
import api from "@/lib/api";
import {
  enqueueOfflineMutation,
  findServerId,
  flushOfflineQueue,
  getOfflineQueueCount,
  getOfflineQueueSnapshot,
  registerOfflineSync,
  removeOfflineQueueItem,
  replaceQueuedData,
  retryOfflineQueueItem,
  type OfflineQueueInput,
} from "./offline-sync";
import { secureOfflineDB } from "./offline-db-secure";
import { sessionStore } from "./sessionStore";
import { tokenStore } from "./tokenStore";

jest.mock("@/lib/api", () => ({
  __esModule: true,
  TENANT_HEADER_NAME: "x-company-id",
  default: { request: jest.fn() },
}));
jest.mock("@/lib/auth-session-state", () => ({
  isAdminGeralAccount: (session: { user?: { isAdminGeral?: boolean } } | null) =>
    Boolean(session?.user?.isAdminGeral),
}));

const request = api.request as jest.Mock;

const PT: OfflineQueueInput = {
  url: "/pts",
  method: "post",
  label: "PT: Solda no tanque 3",
  data: {
    titulo: "Solda no tanque 3",
    contato_emergencia: "Brigada, ramal 190",
    observacao: "CPF 123.456.789-09 conferido",
    fotos: [`data:image/jpeg;base64,${"A".repeat(200_000)}`],
  },
};

function signIn(userId = "ana", companyId = "empresa-1", isAdminGeral = false) {
  tokenStore.set("token");
  sessionStore.set({
    userId,
    companyId,
    user: { id: userId, companyId, isAdminGeral },
  });
}

function signOut() {
  tokenStore.clear();
  sessionStore.clear();
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, "onLine", { value, configurable: true });
}

/** Erro da API como o axios entrega; sem `status`, a resposta não chegou. */
const failure = (status?: number, code?: string, details?: object) =>
  Object.assign(new Error("falhou"), {
    isAxiosError: true,
    response: status && {
      status,
      data: { error: { code, message: `Motivo ${status}`, details } },
    },
  });

const keyOf = (call: number) =>
  (request.mock.calls[call]![0] as { headers: Record<string, string> }).headers[
    "x-idempotency-key"
  ];

describe("fila do que foi salvo sem conexão", () => {
  beforeEach(() => {
    request.mockReset();
    request.mockResolvedValue({ data: { id: "pt-do-servidor" } });
    setOnline(true);
    signIn();
  });

  afterEach(async () => {
    await secureOfflineDB.clear("sgs-queue");
  });

  it("envia o documento inteiro, no endereço, na empresa e com a chave de origem", async () => {
    await enqueueOfflineMutation({ ...PT, idempotencyKey: "chave-da-tela" });

    await flushOfflineQueue();

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "/pts",
        method: "post",
        data: PT.data,
        headers: {
          "x-company-id": "empresa-1",
          "x-idempotency-key": "chave-da-tela",
        },
      }),
    );
    expect(await getOfflineQueueCount()).toBe(0);
  });

  it("guarda cifrado e não põe o conteúdo nos avisos para as telas", async () => {
    const events: string[] = [];
    const listen = (event: Event) =>
      events.push(JSON.stringify((event as CustomEvent).detail));
    window.addEventListener("app:offline-queue-updated", listen);
    window.addEventListener("app:offline-sync-item", listen);

    await enqueueOfflineMutation(PT);
    await waitFor(() => expect(events.length).toBeGreaterThanOrEqual(2));

    expect((await readRaw("sgs-queue"))[0]).toMatch(/^enc:/);
    expect(events.join()).not.toContain("Brigada");
    window.removeEventListener("app:offline-queue-updated", listen);
    window.removeEventListener("app:offline-sync-item", listen);
  });

  it("falha em vez de dizer que guardou quando o aparelho não tem espaço", async () => {
    const put = jest
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(() => {
        throw new DOMException("sem espaço", "QuotaExceededError");
      });

    await expect(enqueueOfflineMutation(PT)).rejects.toThrow("sem espaço");
    put.mockRestore();
  });

  it("tenta de novo com a mesma chave até o servidor responder", async () => {
    request.mockRejectedValueOnce(failure()).mockRejectedValueOnce(failure(503));
    await enqueueOfflineMutation(PT);

    await flushOfflineQueue();
    const [waiting] = await getOfflineQueueSnapshot();
    expect(waiting).toMatchObject({ state: "retry_waiting", attempts: 1 });
    expect(Date.parse(waiting!.nextRetryAt!)).toBeGreaterThan(Date.now());

    await flushOfflineQueue({ onlyDue: true });
    expect(request).toHaveBeenCalledTimes(1);

    await flushOfflineQueue();
    await flushOfflineQueue();
    expect(request).toHaveBeenCalledTimes(3);
    expect(new Set([keyOf(0), keyOf(1), keyOf(2)]).size).toBe(1);
    expect(await getOfflineQueueCount()).toBe(0);
  });

  it("não perde o que foi salvo enquanto outro documento era enviado", async () => {
    await enqueueOfflineMutation(PT);
    request.mockImplementationOnce(async () => {
      await enqueueOfflineMutation({ ...PT, label: "PT: Andaime" });
      return { data: { id: "pt-1" } };
    });

    await flushOfflineQueue();

    expect(await getOfflineQueueSnapshot()).toEqual([
      expect.objectContaining({ label: "PT: Andaime", state: "queued" }),
    ]);
  });

  it("manda como edição o que mudou enquanto a criação estava a caminho", async () => {
    const created = await enqueueOfflineMutation(PT);
    request.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      await replaceQueuedData(created, {
        data: { titulo: "Solda no tanque 4" },
        label: "PT: Solda no tanque 4",
      });
      return { data: { id: "pt-1" } };
    });

    await flushOfflineQueue();
    await flushOfflineQueue();

    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: "/pts/pt-1",
        method: "patch",
        data: expect.objectContaining({
          titulo: "Solda no tanque 4",
          contato_emergencia: "Brigada, ramal 190",
        }),
      }),
    );
    expect(keyOf(1)).not.toBe(keyOf(0));
    expect(await getOfflineQueueCount()).toBe(0);
  });

  it.each([
    [409, "IDEMPOTENCY_IN_PROGRESS", "retry_waiting"],
    [409, "RECORD_BUSY", "retry_waiting"],
    [429, "TOO_MANY_REQUESTS", "retry_waiting"],
    [500, "INTERNAL", "retry_waiting"],
    [409, "VERSION_CONFLICT", "conflict"],
    [409, "IDEMPOTENCY_OUTCOME_UNKNOWN", "conflict"],
    [409, "IDEMPOTENCY_KEY_REUSED", "conflict"],
    [400, "VALIDATION_ERROR", "rejected"],
    [403, "FORBIDDEN", "rejected"],
    [404, "NOT_FOUND", "rejected"],
  ])("depois de %i %s o documento continua guardado (%s)", async (status, code, state) => {
    request.mockRejectedValueOnce(failure(status, code));
    await enqueueOfflineMutation(PT);

    await flushOfflineQueue();

    const [item] = await getOfflineQueueSnapshot();
    expect(item).toMatchObject({ state, data: PT.data });
    expect(item!.lastError).toBeTruthy();
  });

  it("não reenvia sozinho o que o servidor recusou", async () => {
    request.mockRejectedValueOnce(failure(400, "VALIDATION_ERROR"));
    await enqueueOfflineMutation(PT);

    await flushOfflineQueue();
    await flushOfflineQueue();

    expect(request).toHaveBeenCalledTimes(1);
  });

  it("tira da fila o que o servidor já tinha gravado", async () => {
    request.mockRejectedValueOnce(
      failure(409, "IDEMPOTENCY_RESPONSE_UNAVAILABLE", { resourceId: "pt-1" }),
    );
    const { id } = await enqueueOfflineMutation(PT);

    await flushOfflineQueue();

    expect(await getOfflineQueueCount()).toBe(0);
    expect(findServerId(id)).toBe("pt-1");
  });

  it("edita o documento que a primeira tentativa tinha criado com outro conteúdo", async () => {
    request.mockRejectedValueOnce(
      failure(409, "IDEMPOTENCY_KEY_REUSED", { resourceId: "pt-1" }),
    );
    await enqueueOfflineMutation(PT);

    await flushOfflineQueue();

    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: "/pts/pt-1", method: "patch" }),
    );
    expect(await getOfflineQueueCount()).toBe(0);
  });

  it("usa chave nova só quando a pessoa reenvia depois de conferir a lista", async () => {
    request.mockRejectedValueOnce(failure(409, "IDEMPOTENCY_OUTCOME_UNKNOWN"));
    const { id } = await enqueueOfflineMutation(PT);
    await flushOfflineQueue();

    const result = await retryOfflineQueueItem(id);

    expect(result.status).toBe("sent");
    expect(keyOf(1)).not.toBe(keyOf(0));
  });

  it("envia uma vez só quando o envio é pedido duas vezes ao mesmo tempo", async () => {
    await enqueueOfflineMutation(PT);

    await Promise.all([flushOfflineQueue(), flushOfflineQueue()]);

    expect(request).toHaveBeenCalledTimes(1);
  });

  it("não chama o servidor sem sessão, para não derrubar a que está abrindo", async () => {
    await enqueueOfflineMutation(PT);
    tokenStore.clear();

    await flushOfflineQueue();

    expect(request).not.toHaveBeenCalled();
    signIn();
    expect(await getOfflineQueueCount()).toBe(1);
  });

  it("sobrevive à saída do sistema, e só quem salvou vê e envia", async () => {
    await enqueueOfflineMutation(PT);
    signOut();
    expect(await getOfflineQueueCount()).toBe(0);

    signIn("bia");
    await flushOfflineQueue();
    expect(await getOfflineQueueSnapshot()).toEqual([]);
    expect(request).not.toHaveBeenCalled();

    const stop = registerOfflineSync();
    signIn("ana");
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    stop();
  });

  it("para no meio quando outra pessoa entra durante o envio", async () => {
    await enqueueOfflineMutation(PT);
    await enqueueOfflineMutation({ ...PT, label: "PT: segunda" });
    request.mockImplementationOnce(() => {
      signOut();
      signIn("bia");
      return Promise.resolve({ data: { id: "pt-1" } });
    });

    await flushOfflineQueue();

    expect(request).toHaveBeenCalledTimes(1);
    signIn("ana");
    expect(await getOfflineQueueSnapshot()).toMatchObject([
      { label: "PT: segunda" },
    ]);
  });

  it("não envia para a empresa nova o que foi salvo na anterior", async () => {
    await enqueueOfflineMutation(PT);
    signIn("ana", "empresa-2");

    await flushOfflineQueue();

    expect(request).not.toHaveBeenCalled();
  });

  it("o administrador geral envia cada documento para a empresa dele", async () => {
    signIn("admin", "empresa-sgs", true);
    await enqueueOfflineMutation({ ...PT, companyId: "empresa-7" });

    await flushOfflineQueue();

    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({ "x-company-id": "empresa-7" }),
      }),
    );
  });

  it("recusa guardar sem saber de quem é", async () => {
    signOut();

    await expect(enqueueOfflineMutation(PT)).rejects.toThrow(
      "Entre no sistema",
    );
  });

  it("apaga o que outra pessoa abandonou há mais de 30 dias, e não o que é seu", async () => {
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    const mine = await enqueueOfflineMutation(PT);
    for (const [id, userId, updatedAt] of [
      [mine.id, "ana", old],
      ["abandonado", "bia", old],
      ["recente", "bia", new Date().toISOString()],
    ] as const) {
      await secureOfflineDB.save("sgs-queue", id, {
        ...mine,
        id,
        userId,
        updatedAt,
        state: "rejected",
      });
    }

    const stop = registerOfflineSync();

    await waitFor(async () =>
      expect((await secureOfflineDB.keys("sgs-queue")).sort()).toEqual(
        [mine.id, "recente"].sort(),
      ),
    );
    stop();
  });

  it("remove quando a pessoa pede", async () => {
    const { id } = await enqueueOfflineMutation(PT);

    await removeOfflineQueueItem(id);

    expect(await getOfflineQueueCount()).toBe(0);
  });

  it("envia ao voltar a conexão", async () => {
    setOnline(false);
    const stop = registerOfflineSync();
    await enqueueOfflineMutation(PT);
    await flushOfflineQueue();
    expect(request).not.toHaveBeenCalled();

    setOnline(true);
    window.dispatchEvent(new Event("online"));

    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    stop();
  });
});
