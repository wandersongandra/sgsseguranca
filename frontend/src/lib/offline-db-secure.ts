import { sanitizeSensitiveDraftValue } from "./sensitive-draft-sanitizer";
import { logger } from "./logger";

const DB_NAME = "sgs-offline-secure";
const DB_VERSION = 1;
const KEY_STORE = "sgs-key-store";
const KEY_NAME = "encryption-key";

type StoreName = "sgs-cache" | "sgs-queue" | "sgs-session";

let _dbPromise: Promise<IDBDatabase> | null = null;
let _cryptoKeyPromise: Promise<CryptoKey> | null = null;

function getDB(): Promise<IDBDatabase> {
  if (typeof window === "undefined" || !window.indexedDB) {
    return Promise.reject(new Error("IndexedDB is not supported in this environment"));
  }

  _dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of [KEY_STORE, "sgs-cache", "sgs-queue", "sgs-session"]) {
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store);
        }
      }
    };
  }).catch((error: unknown) => {
    _dbPromise = null;
    throw error;
  });

  return _dbPromise;
}

/** Só termina quando a transação foi gravada: disco cheio aparece no abort. */
async function run<T>(
  storeName: StoreName | typeof KEY_STORE,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await getDB();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const request = action(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error ?? request.error);
    transaction.onabort = () => reject(transaction.error ?? request.error);
  });
}

/**
 * Chave não extraível, uma por navegador. `add` só grava se ainda não houver
 * outra: duas abas abertas juntas acabam com a mesma chave, e não com dados que
 * a outra não consegue ler.
 */
async function loadCryptoKey(): Promise<CryptoKey> {
  const readKey = () =>
    run<CryptoKey | undefined>(KEY_STORE, "readonly", (store) =>
      store.get(KEY_NAME),
    );

  const stored = await readKey();
  if (stored) return stored;

  if (!window.crypto?.subtle) {
    throw new Error("Web Crypto API is not supported in this environment");
  }
  const created = await window.crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false, // extractable: false para segurança contra XSS
    ["encrypt", "decrypt"],
  );

  try {
    await run(KEY_STORE, "readwrite", (store) => store.add(created, KEY_NAME));
    return created;
  } catch (error) {
    const fromOtherTab = await readKey();
    if (fromOtherTab) return fromOtherTab;
    throw error;
  }
}

function getCryptoKey(): Promise<CryptoKey> {
  _cryptoKeyPromise ??= loadCryptoKey().catch((error: unknown) => {
    _cryptoKeyPromise = null;
    throw error;
  });
  return _cryptoKeyPromise;
}

/** Em blocos: espalhar um documento inteiro nos argumentos estoura a pilha. */
function toBase64(bytes: Uint8Array): string {
  const block = 0x8000;
  let binary = "";
  for (let start = 0; start < bytes.length; start += block) {
    binary += String.fromCharCode(...bytes.subarray(start, start + block));
  }
  return btoa(binary);
}

async function encrypt(plaintext: string): Promise<string> {
  const key = await getCryptoKey();
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(plaintext),
    ),
  );

  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv);
  combined.set(ciphertext, iv.length);
  return "enc:" + toBase64(combined);
}

async function decrypt(data: string): Promise<string> {
  if (!data.startsWith("enc:")) return data;
  const key = await getCryptoKey();
  const combined = Uint8Array.from(atob(data.slice(4)), (c) => c.charCodeAt(0));
  const decrypted = await window.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: combined.slice(0, 12) },
    key,
    combined.slice(12),
  );
  return new TextDecoder().decode(decrypted);
}

/**
 * Armazenamento cifrado do aparelho.
 *
 * `set` é para cópias (cache e rascunho): tira os campos sensíveis e não
 * interrompe ninguém se falhar. `save` é para o que só existe aqui (a fila do
 * que foi salvo sem conexão): grava por inteiro e avisa se não conseguir.
 */
export const secureOfflineDB = {
  async get<T>(storeName: StoreName, key: string): Promise<T | null> {
    try {
      const encrypted = await run<string | undefined>(storeName, "readonly", (store) =>
        store.get(key),
      );
      return encrypted ? (JSON.parse(await decrypt(encrypted)) as T) : null;
    } catch (err) {
      logger.warn(`Erro na leitura segura do IndexedDB [store: ${storeName}, key: ${key}]:`, err);
      return null;
    }
  },

  async save<T>(storeName: StoreName, key: string, value: T): Promise<void> {
    const encrypted = await encrypt(JSON.stringify(value));
    await run(storeName, "readwrite", (store) => store.put(encrypted, key));
  },

  async set<T>(storeName: StoreName, key: string, value: T): Promise<void> {
    try {
      await secureOfflineDB.save(storeName, key, sanitizeSensitiveDraftValue(value));
    } catch (err) {
      logger.warn(`Erro na gravacao segura do IndexedDB [store: ${storeName}, key: ${key}]:`, err);
    }
  },

  async del(storeName: StoreName, key: string): Promise<void> {
    try {
      await run(storeName, "readwrite", (store) => store.delete(key));
    } catch (err) {
      logger.warn(`Erro ao excluir do IndexedDB [store: ${storeName}, key: ${key}]:`, err);
    }
  },

  async keys(storeName: StoreName): Promise<string[]> {
    try {
      return (await run(storeName, "readonly", (store) => store.getAllKeys())) as string[];
    } catch (err) {
      logger.warn(`Erro ao carregar chaves do IndexedDB [store: ${storeName}]:`, err);
      return [];
    }
  },

  async clear(storeName: StoreName): Promise<void> {
    try {
      await run(storeName, "readwrite", (store) => store.clear());
    } catch (err) {
      logger.warn(`Erro ao limpar IndexedDB [store: ${storeName}]:`, err);
    }
  },
};
