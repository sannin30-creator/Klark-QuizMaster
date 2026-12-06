// The visual themes of a game are megabytes (images, fonts, video). They used to travel inside every snapshot that the
// host window hands to the projector window, and that snapshot was also written to localStorage, whose limit is about 5 MB:
// the write failed (QuotaExceededError) and the projector never received the game. Now the themes are stored ONCE per game
// in IndexedDB (no such limit); the snapshot carries only the short key of the game.

const DB_NAME = "klark-quizmaster-projector";
const STORE = "themes";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB is not available"));
  });
}

/** Stores the themes of the game under `key` (plain JSON data) and removes the themes of earlier games. */
export async function putProjectorThemes(key: string, themes: unknown[]): Promise<boolean> {
  try {
    const db = await openDb();
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      store.put(themes, key);
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        for (const other of keys.result) if (other !== key) store.delete(other);
      };
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); resolve(false); };
      tx.onabort = () => { db.close(); resolve(false); };
    });
  } catch {
    return false;
  }
}

/** The themes stored under `key`, or null when they are not (yet) there. */
export async function getProjectorThemes(key: string): Promise<unknown[] | null> {
  try {
    const db = await openDb();
    return await new Promise<unknown[] | null>((resolve) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
      request.onsuccess = () => { db.close(); resolve(Array.isArray(request.result) ? request.result : null); };
      request.onerror = () => { db.close(); resolve(null); };
    });
  } catch {
    return null;
  }
}
