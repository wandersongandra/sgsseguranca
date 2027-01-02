import { act, fireEvent, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { clearOfflineCache } from "@/lib/offline-cache";
import { sessionStore } from "@/lib/sessionStore";
import { useFormAutosave } from "./useFormAutosave";

const mockDisk = new Map<string, unknown>();
const mockSet = jest.fn(async (_store: string, key: string, value: unknown) => {
  // A cifra leva um tempo antes de a gravação acontecer.
  await Promise.resolve();
  mockDisk.set(key, JSON.parse(JSON.stringify(value)));
});

jest.mock("@/lib/offline-db-secure", () => ({
  secureOfflineDB: {
    get: jest.fn(async (_store: string, key: string) => mockDisk.get(key) ?? null),
    set: (...args: [string, string, unknown]) => mockSet(...args),
    del: jest.fn(async (_store: string, key: string) => {
      mockDisk.delete(key);
    }),
    keys: jest.fn(async () => []),
    clear: jest.fn(async () => mockDisk.clear()),
  },
}));

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), info: jest.fn() },
}));

type Values = { titulo: string; anexos: string[] };

let redraws = 0;
let clear: () => Promise<void>;

function Form({ id = "novo", anexos = [] }: { id?: string; anexos?: string[] }) {
  redraws += 1;
  const { register, reset, subscribe, getValues, setValue } = useForm<Values>({
    defaultValues: { titulo: "", anexos },
  });
  const { hasDraft, restoreDraft, clearDraft } = useFormAutosave<Values>({
    formId: id,
    form: { subscribe, getValues },
    onRestore: reset,
  });
  clear = clearDraft;
  return (
    <form>
      <label htmlFor="titulo">Título</label>
      <input id="titulo" {...register("titulo")} />
      <button type="button" onClick={() => setValue("anexos", ["do-sistema"])}>
        Preencher sozinho
      </button>
      {hasDraft ? (
        <button type="button" onClick={restoreDraft}>
          Recuperar
        </button>
      ) : null}
      <output>{JSON.stringify(getValues("anexos"))}</output>
    </form>
  );
}

const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
const field = () => screen.getByLabelText<HTMLInputElement>("Título");
const type = (value: string) =>
  fireEvent.input(field(), { target: { value } });
const recover = () => screen.queryByRole("button", { name: "Recuperar" });

/** Abre o formulário, deixa o tempo passar e fecha, sem ninguém tocar nele. */
const openAndLeave = async () => {
  const view = render(<Form />);
  await wait(10_000);
  const offered = recover() !== null;
  view.unmount();
  return offered;
};

describe("useFormAutosave", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockDisk.clear();
    mockSet.mockClear();
    redraws = 0;
    sessionStore.set({ userId: "pessoa-1", companyId: "empresa-1" });
  });

  afterEach(() => jest.useRealTimers());

  it("quem só abre o formulário não deixa rascunho", async () => {
    await expect(openAndLeave()).resolves.toBe(false);
    await expect(openAndLeave()).resolves.toBe(false);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("o que o sistema preenche sozinho também não é rascunho", async () => {
    render(<Form />);
    fireEvent.click(screen.getByText("Preencher sozinho"));
    await wait(10_000);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("o texto sobrevive a abrir a tela várias vezes sem recuperar", async () => {
    const first = render(<Form />);
    type("Vazamento no tanque 3");
    await wait(2_000);
    first.unmount();

    await expect(openAndLeave()).resolves.toBe(true);
    await expect(openAndLeave()).resolves.toBe(true);

    render(<Form />);
    await wait(0);
    fireEvent.click(recover()!);
    expect(field().value).toBe("Vazamento no tanque 3");
    expect(recover()).toBeNull();
  });

  it("apagar o que escreveu apaga também o rascunho", async () => {
    const view = render(<Form />);
    type("Desisti");
    await wait(2_000);
    type("");
    await wait(2_000);
    view.unmount();

    expect(mockDisk.size).toBe(0);
    await expect(openAndLeave()).resolves.toBe(false);
  });

  it("recuperar depois de digitar deixa gravado o que foi recuperado", async () => {
    const first = render(<Form />);
    type("Relato completo");
    await wait(2_000);
    first.unmount();

    const second = render(<Form />);
    await wait(0);
    type("Outra coisa");
    await wait(2_000);
    fireEvent.click(recover()!);
    await wait(10_000);
    expect(field().value).toBe("Relato completo");
    second.unmount();

    render(<Form />);
    await wait(0);
    fireEvent.click(recover()!);
    expect(field().value).toBe("Relato completo");
  });

  it("grava uma vez por pausa, e a tela parada não grava de novo", async () => {
    render(<Form />);
    for (const value of ["V", "Va", "Vaz"]) {
      type(value);
      await wait(200);
    }
    await wait(60_000);
    expect(mockSet).toHaveBeenCalledTimes(1);
  });

  it("digitar não redesenha o formulário", async () => {
    render(<Form />);
    await wait(0);
    const before = redraws;
    for (const value of ["V", "Va", "Vaz"]) {
      type(value);
      await wait(2_000);
    }
    expect(redraws).toBe(before);
  });

  it("depois de salvar, a gravação pendente não recria o rascunho", async () => {
    const view = render(<Form />);
    type("Enviado");
    await wait(500);
    await act(() => clear());
    await wait(10_000);
    view.unmount();

    await expect(openAndLeave()).resolves.toBe(false);
  });

  it("grava na hora quando a página sai da frente", async () => {
    render(<Form />);
    type("Atendi uma ligação");
    const visibility = jest
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    await wait(0);
    visibility.mockRestore();
    expect(mockSet).toHaveBeenCalledTimes(1);
  });

  it("nada é gravado depois que a pessoa sai do sistema", async () => {
    render(<Form />);
    type("Texto de quem saiu");
    await act(() => clearOfflineCache());
    await wait(10_000);
    expect(mockDisk.size).toBe(0);
  });

  it("o rascunho de uma pessoa não aparece para outra", async () => {
    const view = render(<Form />);
    type("Da pessoa 1");
    await wait(2_000);
    view.unmount();

    sessionStore.set({ userId: "pessoa-2", companyId: "empresa-1" });
    await expect(openAndLeave()).resolves.toBe(false);
  });

  it("vale por 6 horas", async () => {
    const view = render(<Form />);
    type("De ontem");
    await wait(2_000);
    view.unmount();

    jest.setSystemTime(Date.now() + 7 * 60 * 60 * 1000);
    await expect(openAndLeave()).resolves.toBe(false);
    expect(mockDisk.size).toBe(0);
  });

  it("recuperar não mexe no que o rascunho não guarda", async () => {
    const first = render(<Form anexos={["foto-1"]} />);
    type("Com foto");
    await wait(2_000);
    first.unmount();
    for (const draft of mockDisk.values()) {
      delete (draft as { values: Partial<Values> }).values.anexos;
    }

    render(<Form anexos={["foto-1", "foto-2"]} />);
    await wait(0);
    fireEvent.click(recover()!);
    expect(field().value).toBe("Com foto");
    expect(screen.getByRole("status")).toHaveTextContent("foto-2");
  });
});
