/**
 * IndexedDB e criptografia de verdade nos testes. O jsdom não tem nenhum dos
 * dois, e com o armazenamento simulado a fila offline passou meses perdendo o
 * endereço de envio sem nenhum teste acusar.
 *
 * Importe antes do módulo que usa o armazenamento.
 */
import { webcrypto } from "node:crypto";
import { MessageChannel, receiveMessageOnPort } from "node:worker_threads";

/** Copia como o navegador, inclusive a chave que não pode ser extraída. */
function cloneLikeBrowser<T>(value: T): T {
  const { port1, port2 } = new MessageChannel();
  try {
    port1.postMessage(value);
    return (receiveMessageOnPort(port2) as { message: T }).message;
  } finally {
    port1.close();
  }
}

globalThis.structuredClone ??= cloneLikeBrowser as typeof structuredClone;
Object.defineProperty(globalThis, "crypto", {
  value: webcrypto,
  configurable: true,
});

// `require`, e não `import`: o módulo precisa do structuredClone acima.
require("fake-indexeddb/auto");

/** Um aparelho novo: nenhum banco, nenhuma chave. */
export function resetDevice(): void {
  globalThis.indexedDB = new IDBFactory();
}

/** O texto cifrado como está no disco, sem passar pela chave. */
export function readRaw(storeName: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open("sgs-offline-secure");
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const reading = db.transaction(storeName).objectStore(storeName).getAll();
      reading.onerror = () => reject(reading.error);
      reading.onsuccess = () => {
        db.close();
        resolve(reading.result as string[]);
      };
    };
  });
}
