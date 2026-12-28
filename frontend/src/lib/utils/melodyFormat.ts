// The pack of the game "Угадай мелодию": a ZIP container (the same one the quiz uses, extension .quizler) with
// melody.json, the audio files in media/ and the cover images in images/. The field game_type = "melody" tells it apart.

import { strToU8, unzipSync, zipSync } from "fflate";
import { v4 } from "uuid";
import { z } from "zod";
import { APP_VERSION, MELODY_DEFAULT_GUESS_TIME, MELODY_DEFAULT_REVEAL_TIME, MELODY_GAME_TYPE, MELODY_MAX_GUESS_TIME, MELODY_MAX_SONGS, MELODY_MIN_GUESS_TIME } from "$lib/constants";
import { imageStore, loadImagePreview, type StoredImage } from "$stores/imageStore";
import { mediaStore, type StoredMedia } from "$stores/mediaStore";
import { progressDone, progressSet, progressStart } from "$stores/loadProgress";
import { guessMediaMime, sniffMediaMime } from "$lib/utils/mediaMime";
import type { ScoringRules } from "$lib/utils/melodyGuess";

export const MELODY_FORMAT_VERSION = 1;
export const MELODY_MAX_TITLE = 100;

export interface MelodySong {
  full_song?: boolean;
  id: string;
  title: string;
  artist: string;
  year: string;
  /** A short hint shown to the players (for example "из мультфильма") */
  hint: string;
  /** Other answers that are accepted besides the title and the performer */
  extra_answers: string[];
  /** uuid of the audio file in the media store */
  audio: string | null;
  start_seconds: number;
  /** How long the clip plays; 0 = the whole time of the round */
  clip_seconds: number;
  /** uuid of the cover image */
  cover: string | null;
}

export interface MelodyPack {
  menu_music?: string;
  name: string;
  description: string;
  author_nick: string;
  /** Time to guess one melody, seconds */
  guess_time: number;
  /** How long the answer stays on the screen, seconds */
  reveal_time: number;
  /** How many melodies are played (not more than there are songs) */
  rounds: number;
  /** Show the performer as a hint from the start */
  artist_hint: boolean;
  /** Open the letters of the title during the round */
  letter_hints: boolean;
  letter_random: boolean;
  scoring: ScoringRules;
  songs: MelodySong[];
}

export function createMelodyDefaults(): MelodyPack {
  return {
    name: "",
    description: "",
    author_nick: "",
    guess_time: MELODY_DEFAULT_GUESS_TIME,
    reveal_time: MELODY_DEFAULT_REVEAL_TIME,
    rounds: 10,
    artist_hint: false,
    letter_hints: true,
    letter_random: false,
    scoring: { base_points: 1, speed_bonus: true, streak_bonus: true },
    songs: []
  };
}

export function createEmptySong(): MelodySong {
  return { id: v4(), title: "", artist: "", year: "", hint: "", extra_answers: [], audio: null, start_seconds: 0, clip_seconds: 0, cover: null };
}

const songSchema = z.object({
  full_song: z.boolean().optional(),
  id: z.string().default(() => v4()),
  title: z.string().default(""),
  artist: z.string().default(""),
  year: z.string().default(""),
  hint: z.string().default(""),
  extra_answers: z.array(z.string()).default([]),
  audio: z.string().nullable().default(null),
  start_seconds: z.number().min(0).default(0),
  clip_seconds: z.number().min(0).default(0),
  cover: z.string().nullable().default(null)
});

const packSchema = z.object({
  menu_music: z.string().optional(),
  name: z.string().default(""),
  description: z.string().default(""),
  author_nick: z.string().default(""),
  guess_time: z.number().min(MELODY_MIN_GUESS_TIME).max(MELODY_MAX_GUESS_TIME).default(MELODY_DEFAULT_GUESS_TIME),
  reveal_time: z.number().min(3).max(60).default(MELODY_DEFAULT_REVEAL_TIME),
  rounds: z.number().int().min(1).max(MELODY_MAX_SONGS).default(10),
  artist_hint: z.boolean().default(false),
  letter_hints: z.boolean().default(true),
  letter_random: z.boolean().default(false),
  scoring: z.object({
    base_points: z.number().int().min(1).max(10).default(1),
    speed_bonus: z.boolean().default(true),
    streak_bonus: z.boolean().default(true)
  }).default({ base_points: 1, speed_bonus: true, streak_bonus: true }),
  songs: z.array(songSchema).max(MELODY_MAX_SONGS).default([])
});

export const fileSchema = packSchema.extend({
  game_type: z.string(),
  format_version: z.number().int().positive().default(1),
  created_with_version: z.string().default(APP_VERSION),
  images: z.array(z.object({ uuid: z.string(), name: z.string(), size: z.number(), type: z.string() })).default([]),
  media: z.array(z.object({ uuid: z.string(), name: z.string(), size: z.number(), type: z.string(), kind: z.enum(["audio", "video"]) })).default([])
});

/** Returns the reason why the pack cannot be saved or played, or null when it is fine. The reasons are for the author. */
export function validateMelodyPack(pack: MelodyPack, media: StoredMedia[]): string | null {
  if (!pack.name.trim()) return "Не заполнено название пака.";
  if (pack.songs.length === 0) return "В паке нет ни одной мелодии. Добавьте хотя бы одну.";
  if (pack.songs.length > MELODY_MAX_SONGS) return `В паке больше ${MELODY_MAX_SONGS} мелодий.`;
  for (const [index, song] of pack.songs.entries()) {
    const label = `Мелодия ${index + 1}${song.title.trim() ? ` («${song.title.trim()}»)` : ""}`;
    if (!song.title.trim()) return `${label}: не заполнено название.`;
    if (song.title.trim().length > MELODY_MAX_TITLE) return `${label}: название длиннее ${MELODY_MAX_TITLE} символов.`;
    if (!song.audio) return `${label}: не добавлен аудиофайл.`;
    if (!media.some((item) => item.uuid === song.audio)) return `${label}: аудиофайл не найден. Добавьте его заново.`;
    if (song.clip_seconds > 0 && song.clip_seconds < 3) return `${label}: фрагмент короче 3 секунд.`;
  }
  return null;
}

export async function createMelodyBlob(pack: MelodyPack, images: StoredImage[], media: StoredMedia[], onProgress?: (percent: number) => void): Promise<Blob> {
  const files: Record<string, Uint8Array> = {};
  const usedMedia = media.filter((item) => pack.songs.some((song) => song.audio === item.uuid));
  const usedImages = images.filter((item) => pack.songs.some((song) => song.cover === item.uuid));
  const total = usedMedia.length + usedImages.length + 1;
  let done = 0;
  const tick = () => onProgress?.(Math.round((++done / total) * 100));
  onProgress?.(0);

  for (const item of usedImages) {
    files[`images/${item.uuid}`] = new Uint8Array(await item.blob.arrayBuffer());
    tick();
  }
  for (const item of usedMedia) {
    files[`media/${item.uuid}`] = new Uint8Array(await item.blob.arrayBuffer());
    tick();
  }
  const output = {
    ...JSON.parse(JSON.stringify(pack)),
    game_type: MELODY_GAME_TYPE,
    format_version: MELODY_FORMAT_VERSION,
    created_with_version: APP_VERSION,
    images: usedImages.map((item) => ({ uuid: item.uuid, name: item.name, size: item.size, type: item.blob.type })),
    media: usedMedia.map((item) => ({ uuid: item.uuid, name: item.name, size: item.size, type: item.mime || item.blob.type || "audio/mpeg", kind: item.kind }))
  };
  files["melody.json"] = strToU8(JSON.stringify(output));
  tick();
  // The audio is already compressed: the container stores it as it is.
  const zipped = zipSync(files, { level: 0 });
  onProgress?.(100);
  return new Blob([zipped], { type: "application/zip" });
}

/** Reads a pack, puts its audio and covers into the stores and returns the pack. */
export async function loadMelodyBlob(file: Blob): Promise<MelodyPack> {
  progressStart("Загрузка пака мелодий", "Чтение файла…");
  try {
    await progressSet(0.05, "Чтение файла…");
    const bytes = new Uint8Array(await file.arrayBuffer());
    await progressSet(0.15, "Распаковка архива…");
    let archive: Record<string, Uint8Array>;
    try { archive = unzipSync(bytes); } catch { throw new Error("Файл повреждён или не является паком игры."); }
    if (!archive["melody.json"]) {
      if (archive["quiz.json"]) throw new Error("Это пак игры «Викторина». Откройте его в режиме «Викторина» (кнопка «Сменить игру» на главном экране).");
      throw new Error("Файл не является паком игры «Угадай мелодию».");
    }
    let parsed: z.infer<typeof fileSchema>;
    try { parsed = fileSchema.parse(JSON.parse(new TextDecoder().decode(archive["melody.json"]))); }
    catch (error) { throw new Error(`Описание пака повреждено: ${error instanceof Error ? error.message : String(error)}`); }
    if (parsed.game_type !== MELODY_GAME_TYPE) throw new Error(`Этот файл предназначен для другого типа игры: «${parsed.game_type}».`);

    const images: StoredImage[] = [];
    for (const item of parsed.images) {
      const data = archive[`images/${item.uuid}`];
      if (!data) continue;
      const blob = new Blob([data], { type: item.type || "image/png" });
      images.push({ uuid: item.uuid, name: item.name, size: item.size, blob });
      void loadImagePreview(blob, item.uuid);
    }
    imageStore.set(images);

    const loadedMedia: StoredMedia[] = [];
    for (const [index, item] of parsed.media.entries()) {
      await progressSet(0.3 + 0.65 * (index / Math.max(1, parsed.media.length)), "Загрузка музыки", `${index + 1} из ${parsed.media.length}: ${item.name}`);
      const data = archive[`media/${item.uuid}`];
      if (!data) throw new Error(`В файле отсутствует аудио: ${item.name}`);
      const savedType = item.type && item.type !== "application/octet-stream" ? item.type : guessMediaMime(item.name, item.kind);
      const mime = sniffMediaMime(data.subarray(0, 64), item.kind) ?? savedType;
      loadedMedia.push({ uuid: item.uuid, name: item.name, size: item.size, mime, kind: item.kind, blob: new Blob([data], { type: mime }) });
    }
    mediaStore.set(loadedMedia);

    const { game_type, format_version, created_with_version, images: _images, media: _media, ...pack } = parsed;
    void game_type; void format_version; void created_with_version; void _images; void _media;
    return pack as MelodyPack;
  } finally {
    progressDone();
  }
}
