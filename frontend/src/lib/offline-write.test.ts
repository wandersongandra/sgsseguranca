import "./testing/secure-storage";
import api from "@/lib/api";
import { secureOfflineDB } from "./offline-db-secure";
import { flushOfflineQueue, getOfflineQueueSnapshot } from "./offline-sync";
import { documentLabel, saveOrQueue, type OfflineWrite } from "./offline-write";
import { sessionStore } from "./sessionStore";
import { createStableId } from "./stable-id";
import { tokenStore } from "./tokenStore";

jest.mock("@/lib/api", () => ({
  __esModule: true,
  TENANT_HEADER_NAME: "x-company-id",
  default: { request: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));
jest.mock("@/lib/auth-session-state", () => ({
  isAdminGeralAccount: () => false,
}));

const { request, post, patch } = api as unknown as Record<
  "request" | "post" | "patch",
  jest.Mock
>;

type Pt = { id: string; titulo: string; offlineQueued?: true };

const noSignal = () =>
  Object.assign(new Error("Network Error"), {
    isAxiosError: true,
    code: "ERR_NETWORK",
  });
const refusal = (status: number) =>
  Object.assign(new Error("recusado"), {
    isAxiosError: true,
    response: { status, data: { error: { message: "Título obrigatório" } } },
  });

const save = (change: Partial<OfflineWrite> = {}) =>
  saveOrQueue<Pt>({
    path: "/pts",
    data: { titulo: "Solda" },
    label: "PT: Solda",
    companyId: "empresa-1",
    ...change,
  });

const headersOf = (call: jest.Mock, index = 0) =>
  (call.mock.calls[index]![2] as { headers: Record<string, string> }).headers;

function setOnline(value: boolean) {
  Object.defineProperty(navigator, "onLine", { value, configurable: true });
}

describe("salvar com ou sem conexão", () => {
  beforeEach(() => {
    [request, post, patch].forEach((mock) => mock.mockReset());
    setOnline(true);
    tokenStore.set("token");
    sessionStore.set({ userId: "ana", companyId: "empresa-1" });
  });

  afterEach(async () => {
    await secureOfflineDB.clear("sgs-queue");
  });

  it("com conexão, salva e leva a chave do documento", async () => {
    const documentKey = createStableId();
    post.mockResolvedValue({ data: { id: "pt-1", titulo: "Solda" } });

    await expect(save({ documentKey })).resolves.toEqual({
      id: "pt-1",
      titulo: "Solda",
    });

    expect(headersOf(post)).toEqual({
      "x-company-id": "empresa-1",
      "x-idempotency-key": documentKey,
    });
    expect(await getOfflineQueueSnapshot()).toEqual([]);
  });

  it("sem conexão, guarda com a mesma chave que já pode ter chegado ao servidor", async () => {
    const documentKey = createStableId();
    post.mockRejectedValue(noSignal());

    const saved = await save({ documentKey });

    const [item] = await getOfflineQueueSnapshot();
    expect(saved).toMatchObject({
      id: item!.id,
      titulo: "Solda",
      status: "Pendente",
      company_id: "empresa-1",
      offlineQueued: true,
    });
    expect(item).toMatchObject({
      url: "/pts",
      method: "post",
      idempotencyKey: documentKey,
      data: { titulo: "Solda" },
    });
  });

  it("salvar de novo o que espera na fila não cria outro documento", async () => {
    const documentKey = createStableId();
    post.mockRejectedValue(noSignal());
    await save({ documentKey });
    setOnline(false);

    const again = await save({ documentKey, data: { titulo: "Solda 2" } });

    expect(again).toMatchObject({ titulo: "Solda 2", offlineQueued: true });
    expect(post).toHaveBeenCalledTimes(1);
    expect(await getOfflineQueueSnapshot()).toEqual([
      expect.objectContaining({
        idempotencyKey: documentKey,
        data: { titulo: "Solda 2" },
      }),
    ]);
  });

  it("salvar depois que a fila enviou edita o mesmo documento", async () => {
    const documentKey = createStableId();
    post.mockRejectedValue(noSignal());
    const local = await save({ documentKey });
    request.mockResolvedValue({ data: { id: "pt-do-servidor" } });
    await flushOfflineQueue();
    patch.mockResolvedValue({ data: { id: "pt-do-servidor", titulo: "B" } });

    await save({ documentKey, data: { titulo: "B" } });
    await save({ id: local.id, data: { titulo: "C" } });

    expect(patch.mock.calls.map(([url]) => url)).toEqual([
      "/pts/pt-do-servidor",
      "/pts/pt-do-servidor",
    ]);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("a edição nova leva a que já esperava na fila, em vez de ser desfeita por ela", async () => {
    patch.mockRejectedValue(noSignal());
    await save({ id: "pt-9", data: { titulo: "antiga", local: "Tanque 3" } });
    request.mockResolvedValue({ data: { id: "pt-9", titulo: "nova" } });

    const saved = await save({ id: "pt-9", data: { titulo: "nova" } });

    expect(saved).toEqual({ id: "pt-9", titulo: "nova" });
    expect(patch).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "/pts/pt-9",
        data: { titulo: "nova", local: "Tanque 3" },
      }),
    );
    expect(await getOfflineQueueSnapshot()).toEqual([]);
  });

  it("só a edição que ficou na fila leva a versão que a pessoa viu", async () => {
    const baseUpdatedAt = "2027-01-01T12:00:00.000Z";
    patch.mockRejectedValue(noSignal());

    await save({ id: "pt-9", baseUpdatedAt });

    expect(patch).toHaveBeenCalledWith(
      "/pts/pt-9",
      { titulo: "Solda" },
      expect.anything(),
    );
    const [item] = await getOfflineQueueSnapshot();
    expect(item!.data).toEqual({
      titulo: "Solda",
      _conflict_guard_updated_at: baseUpdatedAt,
    });
  });

  it("depois do conflito, a edição parte da versão que a pessoa reabriu", async () => {
    const edit = { id: "pt-1", baseUpdatedAt: "2027-01-01T10:00:00.000Z" };
    patch.mockRejectedValueOnce(noSignal());
    const offline = await save(edit);
    expect(offline).toMatchObject({ updated_at: edit.baseUpdatedAt });
    request.mockRejectedValueOnce(refusal(409));
    await flushOfflineQueue();
    expect(await getOfflineQueueSnapshot()).toMatchObject([{ state: "conflict" }]);

    request.mockResolvedValueOnce({ data: { id: "pt-1" } });
    await save({ ...edit, baseUpdatedAt: "2027-01-02T08:00:00.000Z" });

    expect(request.mock.calls[1]![0]).toMatchObject({
      data: { _conflict_guard_updated_at: "2027-01-02T08:00:00.000Z" },
    });
  });

  it("recusa do servidor chega à tela e não vai para a fila", async () => {
    post.mockRejectedValue(refusal(400));

    await expect(save()).rejects.toMatchObject({ response: { status: 400 } });
    expect(await getOfflineQueueSnapshot()).toEqual([]);
  });

  it("corrigir o que o servidor recusou na fila mostra a nova recusa na tela", async () => {
    const documentKey = createStableId();
    post.mockRejectedValue(noSignal());
    await save({ documentKey });
    request.mockRejectedValue(refusal(400));

    await expect(save({ documentKey })).rejects.toMatchObject({
      response: { status: 400 },
    });
    expect(await getOfflineQueueSnapshot()).toEqual([
      expect.objectContaining({ state: "rejected" }),
    ]);
  });

  it("o que não pode esperar na fila falha com o motivo da tela", async () => {
    post.mockRejectedValue(noSignal());

    await expect(
      save({ offlineError: () => new Error("Assinatura exige conexão") }),
    ).rejects.toThrow("Assinatura exige conexão");
    expect(await getOfflineQueueSnapshot()).toEqual([]);
  });

  it("dá nome ao documento na fila", () => {
    expect(documentLabel("PT", " Solda ")).toBe("PT: Solda");
    expect(documentLabel("PT", "")).toBe("PT");
  });
});
