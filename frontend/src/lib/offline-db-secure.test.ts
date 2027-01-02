import { readRaw, resetDevice } from "./testing/secure-storage";
import { secureOfflineDB } from "./offline-db-secure";

jest.mock("./logger", () => ({ logger: { warn: jest.fn() } }));

describe("secureOfflineDB", () => {
  afterEach(async () => {
    jest.restoreAllMocks();
    await secureOfflineDB.clear("sgs-queue");
    await secureOfflineDB.clear("sgs-cache");
  });

  it("devolve por inteiro um documento grande, com foto", async () => {
    const document = {
      url: "/checklists",
      observacao: "CPF 123.456.789-09 conferido",
      fotos: [`data:image/jpeg;base64,${"A".repeat(400_000)}`],
    };

    await secureOfflineDB.save("sgs-queue", "1", document);

    expect(await secureOfflineDB.get("sgs-queue", "1")).toEqual(document);
  });

  it("guarda cifrado", async () => {
    await secureOfflineDB.save("sgs-queue", "1", { titulo: "Solda em altura" });

    const [stored] = await readRaw("sgs-queue");
    expect(stored).toMatch(/^enc:/);
    expect(atob(stored!.slice(4))).not.toContain("Solda");
  });

  it("tira os campos sensíveis das cópias, e não da fila", async () => {
    const record = { titulo: "PT 1", cpf: "12345678909", url: "/pts" };

    await secureOfflineDB.set("sgs-cache", "1", record);
    await secureOfflineDB.save("sgs-queue", "1", record);

    expect(await secureOfflineDB.get("sgs-cache", "1")).toEqual({
      titulo: "PT 1",
    });
    expect(await secureOfflineDB.get("sgs-queue", "1")).toEqual(record);
  });

  it("avisa quando não conseguiu guardar o que só existe no aparelho", async () => {
    jest.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("sem espaço", "QuotaExceededError");
    });

    await expect(
      secureOfflineDB.save("sgs-queue", "1", { titulo: "PT 1" }),
    ).rejects.toThrow("sem espaço");
    await expect(
      secureOfflineDB.set("sgs-cache", "1", { titulo: "PT 1" }),
    ).resolves.toBeUndefined();
  });

  it("usa a mesma chave quando duas abas guardam ao mesmo tempo pela primeira vez", async () => {
    resetDevice();
    const openTab = () => {
      let tab!: typeof import("./offline-db-secure");
      jest.isolateModules(() => {
        tab = require("./offline-db-secure") as typeof tab;
      });
      return tab.secureOfflineDB;
    };
    const [first, second] = [openTab(), openTab()];

    await Promise.all([
      first.save("sgs-queue", "1", { titulo: "PT 1" }),
      second.save("sgs-queue", "2", { titulo: "PT 2" }),
    ]);

    expect(await second.get("sgs-queue", "1")).toEqual({ titulo: "PT 1" });
    expect(await first.get("sgs-queue", "2")).toEqual({ titulo: "PT 2" });
  });
});
