// Autosave of the editor's draft (with its pictures, music and video) in IndexedDB
import { get, type Writable } from "svelte/store";
import { confirmDialog } from "$stores/dialogStore.svelte.ts";
import { imageStore } from "$stores/imageStore";
import { mediaStore } from "$stores/mediaStore";

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("klark-quizmaster-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction("drafts", mode);
    const request = action(transaction.objectStore("drafts"));
    transaction.oncomplete = () => { db.close(); resolve(request.result); };
    transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
  });
}

/** Offers to restore the last draft into an empty editor, then saves every change. Returns the function that stops it. */
export function autosave<T>(key: string, store: Writable<T>, isEmpty: (data: T) => boolean, restore: (data: T) => void): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unsubscribe: (() => void)[] = [];
  async function save() {
    timer = null;
    const data = get(store);
    if (isEmpty(data)) return;
    const plain = JSON.parse(JSON.stringify(data, (name, value) => (name === "preloaded" ? undefined : value)));
    try { await run("readwrite", (drafts) => drafts.put({ data: plain, images: get(imageStore), media: get(mediaStore), at: Date.now() }, key)); }
    catch (error) { console.warn("Черновик не сохранён", error); }
  }
  const changed = () => { if (timer) clearTimeout(timer); timer = setTimeout(save, 1500); };
  void (async () => {
    try {
      const draft = await run<any>("readonly", (drafts) => drafts.get(key));
      if (draft && !stopped && isEmpty(get(store))) {
        const yes = await confirmDialog("Восстановить черновик?", `Есть несохранённая работа от ${new Date(draft.at).toLocaleString("ru")}. Если отказаться, черновик будет удалён.`);
        if (stopped) return;
        if (yes) { imageStore.set(draft.images); mediaStore.set(draft.media); restore(draft.data); }
        else await run("readwrite", (drafts) => drafts.delete(key));
      }
    } catch (error) { console.warn("Черновик недоступен", error); }
    if (!stopped) unsubscribe = [store.subscribe(changed), imageStore.subscribe(changed), mediaStore.subscribe(changed)];
  })();
  return () => {
    stopped = true;
    unsubscribe.forEach((stop) => stop());
    if (timer) { clearTimeout(timer); void save(); }
  };
}
