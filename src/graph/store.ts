/** The save as one JSON text in IndexedDB: the fallback where OPFS is missing, and a second copy where it is not. */
const DB = 'grand-loop';
const STORE = 'saves';
const KEY = 'latest';

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      // Some privacy modes throw on access.
      resolve(null);
    }
  });
}

function ask<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return open().then(
    (db) =>
      new Promise((resolve) => {
        if (!db) return resolve(null);
        try {
          const t = db.transaction(STORE, mode);
          const r = f(t.objectStore(STORE));
          t.oncomplete = () => {
            db.close();
            resolve(r.result ?? null);
          };
          t.onerror = t.onabort = () => {
            db.close();
            resolve(null);
          };
        } catch {
          db.close();
          resolve(null);
        }
      }),
  );
}

export interface SaveStore {
  read(): Promise<string | null>;
  /** False when nothing could be written. */
  write(json: string, key?: 'latest' | 'set-aside'): Promise<boolean>;
  clear(): Promise<void>;
}

export const browserStore: SaveStore = {
  read: async () => ((await ask('readonly', (s) => s.get(KEY))) as string | null) ?? null,
  write: async (json, key = KEY) => (await ask('readwrite', (s) => s.put(json, key))) === key,
  clear: async () => void (await ask('readwrite', (s) => s.delete(KEY))),
};

export function memoryStore(): SaveStore {
  let v: string | null = null;
  return {
    read: async () => v,
    write: async (j, key = KEY) => (key === KEY && (v = j), true),
    clear: async () => void (v = null),
  };
}
