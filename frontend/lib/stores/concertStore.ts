// "Режим концерта" (v1.7): a performance between two tours - a poem, a song, a video clip.
//
// The setup is made by the operator before the game (it is NOT part of the quiz pack) and lives in memory of the operator
// window, together with the chosen files. The files are shown on the projector through short-lived blob URLs (the same
// way as the other media sent to the second window); they are created when a number starts and released when it ends.

import { get, writable } from "svelte/store";
import { guessMediaMime } from "$lib/utils/mediaMime";

export type ConcertMode = "auto" | "manual";

export interface ConcertFile {
  name: string;
  blob: Blob;
}

export interface ConcertBreak {
  /** The tour AFTER which the number is shown */
  blockId: string;
  enabled: boolean;
  title: string;
  video: ConcertFile | null;
  audio: ConcertFile | null;
  image: ConcertFile | null;
}

export interface ConcertSetup {
  enabled: boolean;
  /** auto: the number starts by itself after the tour and the game goes on when its video/music ends;
   *  manual: only the operator starts the number and only the operator finishes it. */
  mode: ConcertMode;
  breaks: ConcertBreak[];
}

/** What the projector needs to show a running number (strings only, safe for JSON and BroadcastChannel). */
export interface ConcertPayload {
  id: string;
  title: string;
  videoUrl: string | null;
  audioUrl: string | null;
  imageUrl: string | null;
  /** v1.14.5: keys of the files in the shared IndexedDB cache - a blob: URL of one window is not reliable in the projector window */
  keys?: { video: string | null; audio: string | null; image: string | null };
}

export const MAX_CONCERT_TITLE_LENGTH = 120;

export const concertSetup = writable<ConcertSetup>({ enabled: false, mode: "manual", breaks: [] });

/** Adds the missing breaks for the tours of the loaded quiz and drops those of tours that no longer exist.
 *  There is a break after every tour, the last one included (v1.14.2: while the judge counts the last sheets). */
export function syncConcertBreaks(blocks: { id: string; name: string }[]) {
  concertSetup.update((setup) => {
    const breaks = blocks.map((block) =>
      setup.breaks.find((item) => item.blockId === block.id) ?? { blockId: block.id, enabled: false, title: "", video: null, audio: null, image: null }
    );
    return { ...setup, breaks };
  });
}

export function setConcertVideo(blockId: string, file: ConcertFile | null) {
  updateBreak(blockId, (item) => file ? { ...item, video: file, audio: null, image: null } : { ...item, video: null });
}

export function setConcertAudio(blockId: string, file: ConcertFile | null) {
  updateBreak(blockId, (item) => file ? { ...item, audio: file, video: null } : { ...item, audio: null });
}

export function setConcertImage(blockId: string, file: ConcertFile | null) {
  updateBreak(blockId, (item) => file ? { ...item, image: file, video: null } : { ...item, image: null });
}

export function updateBreak(blockId: string, change: (item: ConcertBreak) => ConcertBreak) {
  concertSetup.update((setup) => ({ ...setup, breaks: setup.breaks.map((item) => item.blockId === blockId ? change(item) : item) }));
}

/** The number planned after the given tour, or null when the mode is off or no number is planned there. */
export function findConcertBreak(blockId: string | null | undefined): ConcertBreak | null {
  if (!blockId) return null;
  const setup = get(concertSetup);
  if (!setup.enabled) return null;
  const item = setup.breaks.find((entry) => entry.blockId === blockId);
  return item && item.enabled ? item : null;
}

export function concertBreakLabel(item: ConcertBreak): string {
  return item.title.trim() || "Концертный номер";
}

// ---------------------------------------------------------------------------------------------------------------------
// Running number

let activeUrls: string[] = [];
let activeKeys: string[] = [];

const CONCERT_DB = "klark-quizmaster-projector-media-v1";
const CONCERT_STORE = "media";

function withConcertDb<T>(run: (db: IDBDatabase, done: (value: T) => void) => void, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    try {
      const request = indexedDB.open(CONCERT_DB, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(CONCERT_STORE)) request.result.createObjectStore(CONCERT_STORE); };
      request.onerror = () => resolve(fallback);
      request.onsuccess = () => {
        const db = request.result;
        try { run(db, (value) => { db.close(); resolve(value); }); } catch { db.close(); resolve(fallback); }
      };
    } catch { resolve(fallback); }
  });
}

/** Operator window: the file goes to the cache the projector window reads from. */
function putConcertMedia(key: string, blob: Blob, mime: string): Promise<boolean> {
  return withConcertDb<boolean>((db, done) => {
    const tx = db.transaction(CONCERT_STORE, "readwrite");
    tx.objectStore(CONCERT_STORE).put({ blob, mime }, key);
    tx.oncomplete = () => done(true);
    tx.onerror = () => done(false);
    tx.onabort = () => done(false);
  }, false);
}

/** Projector window: the file of a number (null while it is not in the cache yet). */
export function getConcertMedia(key: string): Promise<Blob | null> {
  return withConcertDb<Blob | null>((db, done) => {
    const request = db.transaction(CONCERT_STORE, "readonly").objectStore(CONCERT_STORE).get(key);
    request.onsuccess = () => {
      const row = request.result as { blob?: Blob; mime?: string } | undefined;
      if (!row?.blob) return done(null);
      done(row.blob.type ? row.blob : new Blob([row.blob], { type: row.mime || "" }));
    };
    request.onerror = () => done(null);
  }, null);
}

function deleteConcertMedia(keys: string[]) {
  if (!keys.length) return;
  void withConcertDb<boolean>((db, done) => {
    const tx = db.transaction(CONCERT_STORE, "readwrite");
    for (const key of keys) tx.objectStore(CONCERT_STORE).delete(key);
    tx.oncomplete = () => done(true);
    tx.onerror = () => done(false);
  }, false);
}

/** Creates the blob URLs of a number. Call closeConcertUrls() when the number is over. */
export function openConcertPayload(item: ConcertBreak): ConcertPayload {
  closeConcertUrls();
  const id = `${item.blockId}-${Date.now()}`;
  const make = (file: ConcertFile | null, kind: "video" | "audio" | "image") => {
    if (!file) return { url: null, key: null };
    // The file type is often empty for local files: without it the audio element refuses to play the blob
    const mime = file.blob.type || (kind === "image" ? "image/png" : guessMediaMime(file.name, kind));
    const blob = file.blob.type ? file.blob : new Blob([file.blob], { type: mime });
    const url = URL.createObjectURL(blob);
    activeUrls.push(url);
    const key = `concert:${id}:${kind}`;
    activeKeys.push(key);
    void putConcertMedia(key, blob, mime);
    return { url, key };
  };
  const video = make(item.video, "video");
  const audio = make(item.audio, "audio");
  const image = make(item.image, "image");
  return {
    id,
    // v1.14.3: an empty title field means no text on the projector (the button label keeps its own fallback)
    title: item.title.trim(),
    videoUrl: video.url,
    audioUrl: audio.url,
    imageUrl: image.url,
    keys: { video: video.key, audio: audio.key, image: image.key }
  };
}

export function closeConcertUrls() {
  for (const url of activeUrls) {
    try { URL.revokeObjectURL(url); } catch { /* already released */ }
  }
  activeUrls = [];
  deleteConcertMedia(activeKeys);
  activeKeys = [];
}

/** Opens the file chooser and resolves with the chosen file (or null). */
export function chooseConcertFile(kind: "video" | "audio" | "image"): Promise<ConcertFile | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = kind === "video" ? "video/mp4,video/webm,.mp4,.webm" : kind === "audio" ? "audio/mpeg,audio/wav,audio/ogg,.mp3,.wav,.ogg" : "image/*";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const maxBytes = kind === "video" ? 1024 * 1024 * 1024 : kind === "audio" ? 100 * 1024 * 1024 : 30 * 1024 * 1024;
      if (file.size > maxBytes) {
        alert(`Файл слишком большой. Максимум ${Math.round(maxBytes / 1024 / 1024)} МБ.`);
        return resolve(null);
      }
      resolve({ name: file.name, blob: file });
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}
