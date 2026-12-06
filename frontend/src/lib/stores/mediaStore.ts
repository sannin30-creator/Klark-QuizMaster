import { writable, type Writable } from "svelte/store";
import { v4 as uuidv4 } from "uuid";
import { guessMediaMime, sniffMediaMime } from "$lib/utils/mediaMime";

export type MediaKind = "audio" | "video";
export interface StoredMedia { uuid: string; name: string; size: number; mime: string; kind: MediaKind; blob: Blob; }
export const mediaStore: Writable<StoredMedia[]> = writable([]);

export function selectMedia(kind: MediaKind): Promise<StoredMedia | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = kind === "audio" ? "audio/mpeg,audio/wav,audio/ogg,.mp3,.wav,.ogg" : "video/mp4,.mp4";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const maxBytes = kind === "audio" ? 15 * 1024 * 1024 : 200 * 1024 * 1024;
      if (file.size > maxBytes) {
        alert(kind === "audio" ? "Аудиофайл слишком большой. Максимум 15 МБ." : "Видеофайл слишком большой. Максимум 200 МБ.");
        return resolve(null);
      }
      // The real type comes from the first bytes of the file; the system's type (often empty) and the name are the fallback.
      let mime = file.type || guessMediaMime(file.name, kind);
      try { mime = sniffMediaMime(new Uint8Array(await file.slice(0, 64).arrayBuffer()), kind) ?? mime; } catch { /* keep the fallback */ }
      const media: StoredMedia = { uuid: uuidv4(), name: file.name, size: file.size, mime, kind, blob: mime === file.type ? file : file.slice(0, file.size, mime) };
      mediaStore.update((items) => [...items, media]);
      resolve(media);
    };
    input.click();
  });
}

export function findMedia(uuid: string | null | undefined): StoredMedia | undefined {
  let result: StoredMedia | undefined;
  const unsubscribe = mediaStore.subscribe((items) => { result = items.find((item) => item.uuid === uuid); });
  unsubscribe();
  return result;
}
