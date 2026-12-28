import { hydrateThemeAssets, readSavedThemes, writeSavedThemesWithAssets, type VisualTheme } from "$lib/visualTheme";
// v1.15: pack of the game "Угадай мелодию" with rounds (туры). A pack is a list of rounds; every round has its own mechanic,
// its own settings (title, intro, picture, background music, theme) and its own questions. Questions of some mechanics are
// split into groups (categories of the board, sets of the players). The pack is saved into the same .quizler container,
// melody.json with format_version = 2. Old packs (format 1) are opened as one round of the mechanic "classic".

import { strToU8, unzipSync, zipSync } from "fflate";
import { v4 } from "uuid";
import { z } from "zod";
import {
  APP_VERSION, DEFAULT_MAX_PLAYERS, DEFAULT_MAX_QUESTIONS, MAX_MAX_PLAYERS, MELODY_MAX_QUESTIONS, MELODY_GAME_TYPE,
  MIN_MAX_PLAYERS, MIN_MAX_QUESTIONS
} from "$lib/constants";
import { NameFiltering } from "$api/models";
import { createMelodyDefaults, fileSchema as fileSchemaV1, type MelodyPack, type MelodySong } from "$lib/utils/melodyFormat";
import { defaultFields, getMechanic, type FieldDef, type FieldValue, type MechanicId } from "$lib/utils/melodyMechanics";
import { imageStore, loadImagePreview, type StoredImage } from "$stores/imageStore";
import { mediaStore, type StoredMedia } from "$stores/mediaStore";
import { progressDone, progressSet, progressStart } from "$stores/loadProgress";
import { guessMediaMime, sniffMediaMime } from "$lib/utils/mediaMime";
import { errorDialog } from "$stores/dialogStore.svelte.ts";

export const MELODY_FORMAT_VERSION_V2 = 2;
export const MELODY_ROUND_NAME_MAX = 70;
export const MELODY_INTRO_MAX = 800;
export const MELODY_DEFAULT_BACKGROUND_VOLUME = 60;
/** The size of a pack after which the author is warned (bytes). */
export const MELODY_SIZE_WARN = 200 * 1024 * 1024;
export const MELODY_SIZE_DANGER = 500 * 1024 * 1024;

export interface MelodyItem { id: string; fields: Record<string, FieldValue> }
export interface MelodyGroup { id: string; name: string; items: MelodyItem[] }
export interface MelodyRound {
  id: string;
  mechanic: MechanicId;
  name: string;
  /** Read by the host before the round; an empty text means the slide is not shown. */
  intro_text: string;
  intro_image: string | null;
  /** uuid of the music that plays during the intro and the rules */
  background_audio: string | null;
  /** 0-100 */
  background_volume: number;
  /** id of the visual theme of the round; empty = the theme of the game */
  theme_id: string;
  settings: Record<string, FieldValue>;
  groups: MelodyGroup[];
}
export interface MelodyPackV2 {
  name: string;
  description: string;
  author_nick: string;
  max_players: number;
  max_questions: number;
  menu_music?: string;
  filtering: NameFiltering;
  /** uuid of the picture shown as the opening screen of the game */
  start_image?: string | null;
  rounds: MelodyRound[];
}

// ---- creating --------------------------------------------------------------------------------------------------------------

export function createPackDefaults(): MelodyPackV2 {
  return {
    name: "", description: "", author_nick: "", max_players: DEFAULT_MAX_PLAYERS, max_questions: DEFAULT_MAX_QUESTIONS,
    filtering: NameFiltering.Medium, start_image: null, rounds: []
  };
}

export function createItem(mechanic: MechanicId, indexInGroup = 0): MelodyItem {
  const def = getMechanic(mechanic);
  const fields = defaultFields(def.itemFields);
  if (def.autoPrice && "price" in fields) fields.price = def.autoPrice(indexInGroup);
  return { id: v4(), fields };
}

export function createGroup(mechanic: MechanicId, number: number): MelodyGroup {
  const def = getMechanic(mechanic);
  return { id: v4(), name: def.groupLabel ? `${def.groupLabel} ${number}` : "", items: [] };
}

export function createRound(mechanic: MechanicId): MelodyRound {
  const def = getMechanic(mechanic);
  return {
    id: v4(), mechanic, name: def.title, intro_text: "", intro_image: null, background_audio: null,
    background_volume: MELODY_DEFAULT_BACKGROUND_VOLUME, theme_id: "",
    settings: defaultFields(def.roundFields),
    groups: [createGroup(mechanic, 1)]
  };
}

export const hasGroups = (round: MelodyRound) => !!getMechanic(round.mechanic).groupLabel;
export const roundItems = (round: MelodyRound): MelodyItem[] => round.groups.flatMap((group) => group.items);
export const countItems = (pack: MelodyPackV2) => pack.rounds.reduce((sum, round) => sum + roundItems(round).length, 0);

// ---- numbers and texts of the fields --------------------------------------------------------------------------------------

export const textOf = (fields: Record<string, FieldValue>, key: string): string => (typeof fields[key] === "string" ? (fields[key] as string) : "");
export const numberOf = (fields: Record<string, FieldValue>, key: string, fallback = 0): number => {
  const value = fields[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
};
export const boolOf = (fields: Record<string, FieldValue>, key: string, fallback = false): boolean => (typeof fields[key] === "boolean" ? (fields[key] as boolean) : fallback);

// ---- media used by a pack ------------------------------------------------------------------------------------------------

function fieldDefsOf(round: MelodyRound): FieldDef[] {
  return getMechanic(round.mechanic).itemFields;
}

export function collectUsed(pack: MelodyPackV2): { media: Set<string>; images: Set<string> } {
  const media = new Set<string>();
  const images = new Set<string>();
  if (pack.start_image) images.add(pack.start_image);
  if (pack.menu_music) media.add(pack.menu_music);
  for (const round of pack.rounds) {
    if (round.background_audio) media.add(round.background_audio);
    if (round.intro_image) images.add(round.intro_image);
    const defs = fieldDefsOf(round);
    for (const item of roundItems(round)) {
      for (const def of defs) {
        const value = item.fields[def.key];
        if (typeof value !== "string" || !value) continue;
        if (def.kind === "audio" || def.kind === "midi") media.add(value);
        else if (def.kind === "image") images.add(value);
      }
    }
  }
  return { media, images };
}

/** The size of the file the pack will be saved to (bytes), without the small description. */
export function estimatePackSize(pack: MelodyPackV2, media: StoredMedia[], images: StoredImage[]): number {
  const used = collectUsed(pack);
  let total = 0;
  for (const item of media) if (used.media.has(item.uuid)) total += item.blob.size;
  for (const item of images) if (used.images.has(item.uuid)) total += item.blob.size;
  return total;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} ГБ`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} МБ`;
  return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}

// ---- checking --------------------------------------------------------------------------------------------------------------

/** The reasons why the pack cannot be saved or played. They are written for the author, one line each. */
export function validateMelodyPackV2(pack: MelodyPackV2, media: StoredMedia[], images: StoredImage[]): string[] {
  const problems: string[] = [];
  const hasMedia = (uuid: string) => media.some((item) => item.uuid === uuid);
  const hasImage = (uuid: string) => images.some((item) => item.uuid === uuid);

  if (!pack.name.trim()) problems.push("Не заполнено название игры (кнопка «Настройки игры»).");
  if (pack.rounds.length === 0) problems.push("В игре нет ни одного тура. Добавьте тур кнопкой «Новый тур».");
  const total = countItems(pack);
  if (total > pack.max_questions) problems.push(`Вопросов ${total}, а в настройках игры разрешено не больше ${pack.max_questions}. Удалите лишние или увеличьте предел.`);

  for (const [roundIndex, round] of pack.rounds.entries()) {
    const def = getMechanic(round.mechanic);
    const roundLabel = `Тур ${roundIndex + 1}${round.name.trim() ? ` «${round.name.trim()}»` : ""}`;
    if (!round.name.trim()) problems.push(`${roundLabel}: не заполнено название тура.`);
    if (round.background_audio && !hasMedia(round.background_audio)) problems.push(`${roundLabel}: файл фоновой музыки не найден. Добавьте его заново.`);
    if (round.intro_image && !hasImage(round.intro_image)) problems.push(`${roundLabel}: картинка подводки не найдена. Добавьте её заново.`);

    for (const field of def.roundFields) {
      const value = round.settings[field.key];
      if (field.kind === "number" && (typeof value !== "number" || (field.min !== undefined && value < field.min) || (field.max !== undefined && value > field.max))) {
        problems.push(`${roundLabel}: «${field.label}» должно быть числом от ${field.min ?? 0} до ${field.max ?? "…"}.`);
      }
    }
    if (round.mechanic === "notes_bet" && numberOf(round.settings, "min_notes", 1) > numberOf(round.settings, "max_notes", 20)) {
      problems.push(`${roundLabel}: наименьшая ставка больше наибольшей.`);
    }

    if (round.groups.length === 0) problems.push(`${roundLabel}: нет ${def.groupLabel ? def.groupLabelPlural?.toLowerCase() : "вопросов"}.`);
    for (const [groupIndex, group] of round.groups.entries()) {
      const groupLabel = def.groupLabel ? `${roundLabel}, ${def.groupLabel.toLowerCase()} ${groupIndex + 1}${group.name.trim() ? ` «${group.name.trim()}»` : ""}` : roundLabel;
      if (def.groupLabel && !group.name.trim()) problems.push(`${groupLabel}: не заполнено название.`);
      if (group.items.length === 0) problems.push(`${groupLabel}: нет ни одного вопроса.`);
      for (const [itemIndex, item] of group.items.entries()) {
        const caption = def.itemTitle(item.fields).trim();
        const label = `${groupLabel}, ${def.itemLabel.toLowerCase()} ${itemIndex + 1}${caption ? ` («${caption.slice(0, 40)}»)` : ""}`;
        for (const field of def.itemFields) {
          const value = item.fields[field.key];
          const empty = value === null || value === undefined || (typeof value === "string" && !value.trim());
          if (field.required && empty) { problems.push(`${label}: не заполнено «${field.label}».`); continue; }
          if (empty) continue;
          if ((field.kind === "audio" || field.kind === "midi") && typeof value === "string" && !hasMedia(value)) problems.push(`${label}: файл «${field.label}» не найден. Добавьте его заново.`);
          if (field.kind === "image" && typeof value === "string" && !hasImage(value)) problems.push(`${label}: картинка «${field.label}» не найдена. Добавьте её заново.`);
          if (field.kind === "number" && typeof value === "number" && ((field.min !== undefined && value < field.min) || (field.max !== undefined && value > field.max))) {
            problems.push(`${label}: «${field.label}» должно быть от ${field.min ?? 0} до ${field.max ?? "…"}.`);
          }
          if ((field.kind === "text" || field.kind === "textarea") && typeof value === "string" && field.maxLength && value.length > field.maxLength) {
            problems.push(`${label}: «${field.label}» длиннее ${field.maxLength} символов.`);
          }
        }
        if (round.mechanic === "missing_word" && !textOf(item.fields, "text").includes("___")) {
          problems.push(`${label}: в тексте нет пропуска. Поставьте на месте слова три подчёркивания ___.`);
        }
      }
    }
  }
  return problems;
}

// ---- moving from the first format and to the current game -----------------------------------------------------------------

export function migrateV1(pack: MelodyPack): MelodyPackV2 {
  const round = createRound("classic");
  round.name = "Угадай песню";
  round.settings = {
    ...round.settings,
    guess_time: pack.guess_time, reveal_time: pack.reveal_time, rounds: pack.rounds, base_points: pack.scoring.base_points,
    artist_hint: pack.artist_hint, letter_hints: pack.letter_hints, letter_random: pack.letter_random,
    speed_bonus: pack.scoring.speed_bonus, streak_bonus: pack.scoring.streak_bonus
  };
  round.groups[0].items = pack.songs.map((song) => ({
    id: song.id,
    fields: {
      audio: song.audio, answer_title: song.title, answer_artist: song.artist, year: song.year, hint_text: song.hint,
      extra_answers: song.extra_answers.join("; "), clip_seconds: song.clip_seconds, start_seconds: song.start_seconds, cover: song.cover
    }
  }));
  return { ...createPackDefaults(), name: pack.name, description: pack.description, author_nick: pack.author_nick, rounds: [round] };
}

/** The current game engine plays only the mechanics "classic" and "artist". The others are skipped until their stage is ready. */
const PLAYABLE_NOW: MechanicId[] = ["classic", "artist"];

export function toLegacyPack(pack: MelodyPackV2): { pack: MelodyPack; skipped: string[] } {
  const legacy = createMelodyDefaults();
  legacy.name = pack.name;
  legacy.description = pack.description;
  legacy.author_nick = pack.author_nick;
  const skipped: string[] = [];
  const songs: MelodySong[] = [];
  let configured = false;
  for (const round of pack.rounds) {
    if (!PLAYABLE_NOW.includes(round.mechanic)) { skipped.push(round.name.trim() || getMechanic(round.mechanic).title); continue; }
    if (!configured) {
      configured = true;
      const s = round.settings;
      if (round.mechanic === "classic") {
        legacy.guess_time = numberOf(s, "guess_time", legacy.guess_time);
        legacy.reveal_time = numberOf(s, "reveal_time", legacy.reveal_time);
        legacy.rounds = numberOf(s, "rounds", legacy.rounds);
        legacy.artist_hint = boolOf(s, "artist_hint");
        legacy.letter_hints = boolOf(s, "letter_hints", true);
        legacy.letter_random = boolOf(s, "letter_random");
        legacy.scoring = { base_points: numberOf(s, "base_points", 1), speed_bonus: boolOf(s, "speed_bonus", true), streak_bonus: boolOf(s, "streak_bonus", true) };
      } else {
        legacy.guess_time = numberOf(s, "answer_time", legacy.guess_time) + 15;
        legacy.scoring = { base_points: 1, speed_bonus: false, streak_bonus: false };
      }
    }
    for (const item of roundItems(round)) {
      const f = item.fields;
      const isArtist = round.mechanic === "artist";
      songs.push({
        id: item.id,
        title: isArtist ? textOf(f, "answer_artist") : textOf(f, "answer_title"),
        artist: isArtist ? "" : textOf(f, "answer_artist"),
        year: textOf(f, "year"),
        hint: textOf(f, "hint_text"),
        extra_answers: textOf(f, "extra_answers").split(";").map((part) => part.trim()).filter(Boolean),
        audio: typeof f.audio === "string" ? f.audio : null,
        full_song: f.full_song === true,
        start_seconds: f.full_song === true ? 0 : numberOf(f, "start_seconds", 0),
        clip_seconds: f.full_song === true ? 0 : numberOf(f, "clip_seconds", 0),
        cover: typeof (isArtist ? f.answer_image : f.cover) === "string" ? ((isArtist ? f.answer_image : f.cover) as string) : null
      });
    }
  }
  legacy.songs = songs;
  legacy.rounds = Math.max(1, Math.min(legacy.rounds, songs.length || 1));
  legacy.menu_music = pack.menu_music;
  return { pack: legacy, skipped };
}

// ---- file ----------------------------------------------------------------------------------------------------------------

const fieldValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const itemSchema = z.object({ id: z.string(), fields: z.record(z.string(), fieldValue).default({}) });
const groupSchema = z.object({ id: z.string(), name: z.string().default(""), items: z.array(itemSchema).default([]) });
const roundSchema = z.object({
  id: z.string(),
  mechanic: z.enum(["categories", "missing_word", "marathon", "artist", "notes_bet", "reverse", "classic"]),
  name: z.string().default(""),
  intro_text: z.string().default(""),
  intro_image: z.string().nullable().default(null),
  background_audio: z.string().nullable().default(null),
  background_volume: z.number().min(0).max(100).default(MELODY_DEFAULT_BACKGROUND_VOLUME),
  theme_id: z.string().default(""),
  settings: z.record(z.string(), fieldValue).default({}),
  groups: z.array(groupSchema).default([])
});
const fileSchemaV2 = z.object({
  game_type: z.string(),
  format_version: z.number().int().positive(),
  created_with_version: z.string().default(APP_VERSION),
  name: z.string().default(""),
  description: z.string().default(""),
  author_nick: z.string().default(""),
  max_players: z.number().int().min(MIN_MAX_PLAYERS).max(MAX_MAX_PLAYERS).default(DEFAULT_MAX_PLAYERS),
  menu_music: z.string().optional(),
  max_questions: z.number().int().min(MIN_MAX_QUESTIONS).max(MELODY_MAX_QUESTIONS).default(DEFAULT_MAX_QUESTIONS),
  filtering: z.string().default(NameFiltering.Medium),
  start_image: z.string().nullable().default(null),
  rounds: z.array(roundSchema).default([]),
  images: z.array(z.object({ uuid: z.string(), name: z.string(), size: z.number(), type: z.string() })).default([]),
  media: z.array(z.object({ uuid: z.string(), name: z.string(), size: z.number(), type: z.string(), kind: z.enum(["audio", "video"]) })).default([])
});

/** Adds the settings and fields that an older pack does not have yet. */
function normalizePack(pack: MelodyPackV2): MelodyPackV2 {
  for (const round of pack.rounds) {
    const def = getMechanic(round.mechanic);
    round.settings = { ...defaultFields(def.roundFields), ...round.settings };
    for (const group of round.groups) for (const item of group.items) item.fields = { ...defaultFields(def.itemFields), ...item.fields };
  }
  return pack;
}

export async function createMelodyBlobV2(pack: MelodyPackV2, images: StoredImage[], media: StoredMedia[], onProgress?: (percent: number) => void): Promise<Blob> {
  const files: Record<string, Uint8Array> = {};
  const used = collectUsed(pack);
  const usedMedia = media.filter((item) => used.media.has(item.uuid));
  const usedImages = images.filter((item) => used.images.has(item.uuid));
  const total = usedMedia.length + usedImages.length + 1;
  let done = 0;
  const tick = () => onProgress?.(Math.round((++done / total) * 100));
  onProgress?.(0);
  for (const item of usedImages) { files[`images/${item.uuid}`] = new Uint8Array(await item.blob.arrayBuffer()); tick(); }
  for (const item of usedMedia) { files[`media/${item.uuid}`] = new Uint8Array(await item.blob.arrayBuffer()); tick(); }
  const output = {
    ...JSON.parse(JSON.stringify(pack)),
    game_type: MELODY_GAME_TYPE,
    format_version: MELODY_FORMAT_VERSION_V2,
    created_with_version: APP_VERSION,
    images: usedImages.map((item) => ({ uuid: item.uuid, name: item.name, size: item.size, type: item.blob.type })),
    media: usedMedia.map((item) => ({ uuid: item.uuid, name: item.name, size: item.size, type: item.mime || item.blob.type || "audio/mpeg", kind: item.kind }))
  };
  files["melody.json"] = strToU8(JSON.stringify(output));
  // the author's own themes of the tours travel inside the pack, with their backgrounds and fonts
  const wanted = new Set(pack.rounds.map((round) => round.theme_id).filter(Boolean));
  const own = readSavedThemes().filter((theme) => wanted.has(theme.id));
  if (own.length) files["themes.json"] = strToU8(JSON.stringify(await Promise.all(own.map(hydrateThemeAssets))));
  tick();
  // The audio is already compressed: the container stores it as it is.
  const zipped = zipSync(files, { level: 0 });
  onProgress?.(100);
  return new Blob([zipped], { type: "application/zip" });
}

/** Reads a pack of any format (an old one is turned into one round), puts its media into the stores and returns the pack. */
export async function readMelodyArchive(file: Blob): Promise<MelodyPackV2> {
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
    let raw: unknown;
    try { raw = JSON.parse(new TextDecoder().decode(archive["melody.json"])); } catch { throw new Error("Описание пака повреждено."); }
    const version = typeof (raw as { format_version?: unknown })?.format_version === "number" ? (raw as { format_version: number }).format_version : 1;

    let pack: MelodyPackV2;
    let imageList: { uuid: string; name: string; size: number; type: string }[];
    let mediaList: { uuid: string; name: string; size: number; type: string; kind: "audio" | "video" }[];
    try {
      if (version >= 2) {
        const parsed = fileSchemaV2.parse(raw);
        if (parsed.game_type !== MELODY_GAME_TYPE) throw new Error(`Этот файл предназначен для другого типа игры: «${parsed.game_type}».`);
        imageList = parsed.images;
        mediaList = parsed.media;
        pack = {
          name: parsed.name, description: parsed.description, author_nick: parsed.author_nick, max_players: parsed.max_players,
          max_questions: parsed.max_questions, menu_music: parsed.menu_music,
          start_image: parsed.start_image,
          filtering: (Object.values(NameFiltering) as string[]).includes(parsed.filtering) ? (parsed.filtering as NameFiltering) : NameFiltering.Medium,
          rounds: parsed.rounds as MelodyRound[]
        };
      } else {
        const parsed = fileSchemaV1.parse(raw);
        if (parsed.game_type !== MELODY_GAME_TYPE) throw new Error(`Этот файл предназначен для другого типа игры: «${parsed.game_type}».`);
        imageList = parsed.images;
        mediaList = parsed.media;
        const { game_type, format_version, created_with_version, images, media, ...v1 } = parsed;
        void game_type; void format_version; void created_with_version; void images; void media;
        pack = migrateV1(v1 as MelodyPack);
      }
    } catch (error) { throw new Error(`Описание пака повреждено: ${error instanceof Error ? error.message : String(error)}`); }

    if (archive["themes.json"]) {
      try {
        const packed = JSON.parse(new TextDecoder().decode(archive["themes.json"])) as VisualTheme[];
        const saved = readSavedThemes();
        const known = new Set(saved.map((theme) => theme.id));
        // a theme that is already on this computer is left as it is
        const added = packed.filter((theme) => theme?.id && !known.has(theme.id));
        if (added.length) await writeSavedThemesWithAssets([...saved, ...added]);
      } catch (error) { console.warn("Темы из пака не загружены", error); }
    }

    const loadedImages: StoredImage[] = [];
    for (const item of imageList) {
      const data = archive[`images/${item.uuid}`];
      if (!data) continue;
      const blob = new Blob([data], { type: item.type || "image/png" });
      loadedImages.push({ uuid: item.uuid, name: item.name, size: item.size, blob });
      void loadImagePreview(blob, item.uuid);
    }
    imageStore.set(loadedImages);

    const loadedMedia: StoredMedia[] = [];
    for (const [index, item] of mediaList.entries()) {
      await progressSet(0.3 + 0.65 * (index / Math.max(1, mediaList.length)), "Загрузка музыки", `${index + 1} из ${mediaList.length}: ${item.name}`);
      const data = archive[`media/${item.uuid}`];
      if (!data) throw new Error(`В файле отсутствует аудио: ${item.name}`);
      const savedType = item.type && item.type !== "application/octet-stream" ? item.type : guessMediaMime(item.name, item.kind);
      const mime = sniffMediaMime(data.subarray(0, 64), item.kind) ?? savedType;
      loadedMedia.push({ uuid: item.uuid, name: item.name, size: item.size, mime, kind: item.kind, blob: new Blob([data], { type: mime }) });
    }
    mediaStore.set(loadedMedia);
    return normalizePack(pack);
  } finally {
    progressDone();
  }
}

/** For the game screens that play the pack: the pack in the shape of the current engine (the other mechanics are not played yet). */
export async function loadMelodyBlobForGame(file: Blob): Promise<MelodyPack> {
  const pack = await readMelodyArchive(file);
  const { pack: legacy, skipped } = toLegacyPack(pack);
  if (skipped.length > 0) {
    void errorDialog("Часть туров пока не играется", `Эти туры пропущены: ${skipped.join(", ")}. Их механики будут добавлены в следующих обновлениях программы. Остальные туры сыграются как обычно.`);
  }
  return legacy;
}
