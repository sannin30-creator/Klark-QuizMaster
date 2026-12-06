// Reading, writing and validation logic for the portable .quizler file format.
// V23 uses a ZIP container instead of JSON byte arrays. This keeps media binary,
// dramatically reduces temporary memory use, and makes exported quizzes portable.

import { unzip, unzipSync, zipSync, strToU8 } from "fflate";
import { progressDone, progressSet, progressStart } from "$stores/loadProgress";
import { imageStore, loadImagePreview, type StoredImage } from "$stores/imageStore";
import { type Question, type CreateData, type CreateDataRuntime } from "$api/models";
import { type StoredMedia } from "$stores/mediaStore";
import { z } from "zod";
import { v4 } from "uuid";
import { APP_VERSION, DEFAULT_MAX_PLAYERS, DEFAULT_MAX_QUESTIONS, MAX_MAX_PLAYERS, MAX_QUESTIONS, MIN_MAX_PLAYERS, QUIZ_FORMAT_VERSION } from "$lib/constants";
import { CompatibilityError, assertGameCompatible } from "$lib/versions";
import { guessMediaMime, sniffMediaMime } from "$lib/utils/mediaMime";
import { createDataSchema } from "$lib/api/schema/game";
import { exportVisualPack, importVisualPackBytes } from "$lib/visualPack";
import { builtInThemes, cloneTheme, normalizeTheme, prepareThemeForGame, type VisualTheme } from "$lib/visualTheme";
import { CURRENT_GAME_TYPE, type ResourceMeta } from "$lib/resourceAuth";

const compatibilitySchema = z.object({
  created_with_version: z.string().default(APP_VERSION),
  minimum_app_version: z.string().default("0.0.0")
});

const fileFormatSchema = createDataSchema.and(z.object({
  resource_meta: z.any().nullable().optional(),
  // Game family identifier. Legacy .quizler files without it are migrated to quiz.
  game_type: z.string().default(CURRENT_GAME_TYPE),
  // Version of the .quizler container format.
  format_version: z.number().int().positive().default(1),
  // Kept for compatibility with V24 files.
  app_version: z.string().default("0.0.0"),
  // Explicit compatibility information for future versions.
  compatibility: compatibilitySchema.default({
    created_with_version: APP_VERSION,
    minimum_app_version: "0.0.0"
  }),
  images: z.array(z.object({ uuid: z.string().uuid(), name: z.string(), size: z.number(), type: z.string() })).default([]),
  media: z.array(z.object({ uuid: z.string().uuid(), name: z.string(), size: z.number(), type: z.string(), kind: z.enum(["audio", "video"]) })).default([]),
  visual_packs: z.array(z.object({ id: z.string(), theme_id: z.string().optional(), name: z.string(), version: z.string(), author_nick: z.string().optional(), file: z.string() })).default([])
}));

type QuizFormat = z.infer<typeof fileFormatSchema>;
type ProgressCallback = (percent: number) => void;

/**
 * v1.6: games saved by older versions may carry limits that are no longer allowed (up to 50 players) or lack the new
 * "max_questions" field. They are brought into the new limits before the schema checks them, so an old game still opens.
 */
function migrateLimits(raw: any) {
  if (!raw || typeof raw !== "object") return raw;
  const players = Number(raw.max_players);
  raw.max_players = Number.isFinite(players) ? Math.min(MAX_MAX_PLAYERS, Math.max(MIN_MAX_PLAYERS, Math.round(players))) : DEFAULT_MAX_PLAYERS;
  const count = Array.isArray(raw.questions) ? raw.questions.length : 0;
  const limit = Number(raw.max_questions);
  raw.max_questions = Number.isFinite(limit) && limit >= 1
    ? Math.min(MAX_QUESTIONS, Math.max(Math.round(limit), count))
    : Math.min(MAX_QUESTIONS, Math.max(DEFAULT_MAX_QUESTIONS, count));
  return raw;
}

function migrateThreePlusOneGroups(raw: any) {
  migrateLimits(raw);
  const blocks = Array.isArray(raw?.blocks) ? raw.blocks : [];
  const questions = Array.isArray(raw?.questions) ? raw.questions : [];
  for (const block of blocks) {
    if (!block?.three_plus_one) continue;
    const qs = questions.filter((q: any) => q?.block_id === block.id);
    if (!Array.isArray(block.three_plus_one_groups) || block.three_plus_one_groups.length === 0) {
      block.three_plus_one_groups = [];
      for (let i = 0; i < qs.length; i += 3) {
        const id = v4();
        block.three_plus_one_groups.push({ id, name: `Блок ${i / 3 + 1}` });
        qs.slice(i, i + 3).forEach((q: any) => { q.three_plus_one_group_id = id; });
      }
    }
    const groups = block.three_plus_one_groups;
    qs.forEach((q: any, i: number) => {
      if (!q.three_plus_one_group_id) q.three_plus_one_group_id = groups[Math.floor(i / 3)]?.id ?? null;
    });
  }
  return raw;
}

export async function createQuizBlob(
  data: CreateData & { resource_meta?: ResourceMeta | null },
  storeImages: StoredImage[],
  storeMedia: StoredMedia[] = [],
  onProgress?: ProgressCallback
): Promise<Blob> {
  const files: Record<string, Uint8Array> = {};
  const imageMeta: QuizFormat["images"] = [];
  const mediaMeta: QuizFormat["media"] = [];
  // The editor stores themes in Svelte reactive state. Convert the entire
  // snapshot to plain JSON data before packaging; this avoids leaking proxies
  // into ZIP metadata and makes export deterministic.
  let plainData: CreateData & { resource_meta?: ResourceMeta | null };
  try {
    plainData = JSON.parse(JSON.stringify(data)) as CreateData & { resource_meta?: ResourceMeta | null };
  } catch (error) {
    throw new Error(`Не удалось подготовить викторину к сохранению: ${error instanceof Error ? error.message : String(error)}`);
  }
  const rawThemes = Array.isArray((plainData as any).themes)
    ? ((plainData as any).themes as VisualTheme[]).map((theme, index) => {
        try {
          return normalizeTheme(theme);
        } catch (error) {
          const name = typeof (theme as any)?.name === "string" ? (theme as any).name : `№${index + 1}`;
          throw new Error(`Не удалось подготовить визуальную тему «${name}» к сохранению: ${error instanceof Error ? error.message : String(error)}`);
        }
      })
    : [];
  // Bring every theme back to a self-contained state (images/GIFs/fonts kept in IndexedDB or in the
  // font library by reference) before it is packed; otherwise the pack carries empty placeholders.
  const themes: VisualTheme[] = [];
  for (const theme of rawThemes) themes.push(await prepareThemeForGame(theme));
  const total = storeImages.length + storeMedia.length + themes.length + 1;
  let done = 0;

  const tick = () => onProgress?.(++done / total * 100);
  onProgress?.(0);

  for (const image of storeImages) {
    const bytes = new Uint8Array(await image.blob.arrayBuffer());
    files[`images/${image.uuid}`] = bytes;
    imageMeta.push({ uuid: image.uuid, name: image.name, size: image.size, type: image.blob.type });
    tick();
  }

  for (const [index, theme] of themes.entries()) {
    try {
      const packBytes = exportVisualPack(theme);
      // The file name must be unique per theme in the game. Copies of one author theme share the same
      // resource_id, so naming by resource_id made packs overwrite each other.
      const fileName = `visual-packs/${theme.id}.klarkpack`;
      files[fileName] = packBytes;
      tick();
    } catch (error) {
      throw new Error(`Ошибка упаковки визуальной темы «${theme.name || `№${index + 1}`}»: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  for (const item of storeMedia) {
    const bytes = new Uint8Array(await item.blob.arrayBuffer());
    files[`media/${item.uuid}`] = bytes;
    mediaMeta.push({ uuid: item.uuid, name: item.name, size: item.size, type: item.mime || item.blob.type || (item.kind === "audio" ? "audio/mpeg" : "video/mp4"), kind: item.kind });
    tick();
  }

  // Keep the quiz.json metadata compact: large images, GIFs, and font binaries are
  // already embedded in each .klarkpack. Duplicating base64 data in quiz.json both
  // bloated the game file and tripped the old 12 MB schema limit.
  const compactThemes = themes.map((theme) => {
    const copy = JSON.parse(JSON.stringify(theme)) as VisualTheme;
    const compactFont = (font: any) => font ? { ...font, dataUrl: "" } : null;
    const screens = Object.fromEntries(Object.entries(copy.screens ?? {}).map(([kind, screen]) => [kind, screen ? {
      ...screen, background_image: null,
      decorations: (screen.decorations ?? []).map((decoration) => ({ ...decoration, src: "" }))
    } : screen]));
    return { ...copy, font: compactFont(copy.font), fonts: Object.fromEntries(Object.entries(copy.fonts ?? {}).map(([role, font]) => [role, compactFont(font)])),
      decorations: (copy.decorations ?? []).map((decoration) => ({ ...decoration, src: "" })), screens };
  });
  const output: QuizFormat = {
    ...plainData,
    themes: compactThemes,
    format_version: QUIZ_FORMAT_VERSION,
    app_version: APP_VERSION,
    compatibility: {
      created_with_version: APP_VERSION,
      minimum_app_version: APP_VERSION
    },
    game_type: CURRENT_GAME_TYPE,
    images: imageMeta,
    media: mediaMeta,
    visual_packs: themes.map((theme) => ({
      id: theme.resource_meta?.resource_id || theme.id,
      theme_id: theme.id,
      name: theme.name,
      version: theme.resource_meta?.version ?? "1.0",
      author_nick: theme.resource_meta?.author_nick,
      file: `visual-packs/${theme.id}.klarkpack`
    }))
  };
  try {
    files["quiz.json"] = strToU8(JSON.stringify(output));
  } catch (error) {
    throw new Error(`Не удалось сформировать описание файла викторины: ${error instanceof Error ? error.message : String(error)}`);
  }
  tick();

  // Media is already compressed (JPEG/PNG/MP3/MP4), so don't waste memory/CPU
  // trying to deflate it again. The container remains a single portable file.
  let zipped: Uint8Array;
  try {
    zipped = zipSync(files, { level: 0 });
  } catch (error) {
    throw new Error(`Не удалось собрать архив .quizler (${Object.keys(files).length} файлов): ${error instanceof Error ? error.message : String(error)}`);
  }
  onProgress?.(100);
  return new Blob([zipped], { type: "application/zip" });
}

/** Reads only visual packs embedded in a .quizler without importing the game itself. */
export async function loadQuizVisualPacks(file: Blob): Promise<VisualTheme[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(...bytes.subarray(0, Math.min(bytes.length, 1))) === "{") return [];
  let archive: Record<string, Uint8Array>;
  try { archive = unzipSync(bytes); } catch { throw new Error("Файл игры повреждён или имеет неверный формат."); }
  const quizJson = archive["quiz.json"];
  if (!quizJson) throw new Error("В файле отсутствует описание викторины.");
  const raw = JSON.parse(new TextDecoder().decode(quizJson));
  assertGameCompatible({
    name: raw?.name,
    format_version: Number(raw?.format_version ?? 1) || 1,
    created_with_version: raw?.compatibility?.created_with_version ?? raw?.app_version,
    minimum_app_version: raw?.compatibility?.minimum_app_version ?? raw?.app_version
  });
  const entries = Array.isArray(raw.visual_packs) ? raw.visual_packs : [];
  const themes: VisualTheme[] = [];
  for (const entry of entries) {
    if (!entry?.file || !archive[entry.file]) continue;
    try { themes.push(importVisualPackBytes(archive[entry.file])); }
    catch (error) {
      // A pack from a newer program is reported; a damaged pack is skipped, the others are still offered.
      if (error instanceof CompatibilityError) throw error;
      console.warn("Не удалось прочитать визуальный пак игры", entry.file, error);
    }
  }
  return themes;
}

/** Loads the current ZIP-based format and older JSON exports for compatibility. */
/** Unpacks the archive without blocking the page (fflate runs it in a worker); falls back to the synchronous variant. */
function unzipAsync(bytes: Uint8Array): Promise<Record<string, Uint8Array>> {
  return new Promise((resolve, reject) => {
    try {
      unzip(bytes, (error, result) => {
        if (!error && result) { resolve(result); return; }
        try { resolve(unzipSync(bytes)); } catch (inner) { reject(inner); }
      });
    } catch {
      try { resolve(unzipSync(bytes)); } catch (inner) { reject(inner); }
    }
  });
}

/** Loads a game pack (.quizler) and shows a progress bar while it is being read. */
export async function loadQuizBlob(file: Blob): Promise<CreateDataRuntime> {
  progressStart("Загрузка пака с игрой", "Чтение файла…");
  try {
    return await loadQuizBlobInner(file);
  } finally {
    progressDone();
  }
}

async function loadQuizBlobInner(file: Blob): Promise<CreateDataRuntime> {
  await progressSet(0.02, "Чтение файла…");
  const bytes = new Uint8Array(await file.arrayBuffer());
  await progressSet(0.1, "Распаковка архива…", `${Math.round(bytes.length / 1048576)} МБ`);
  let obj: QuizFormat;
  let archiveForThemes: Record<string, Uint8Array> | null = null;

  // Legacy V20/V21/V22 format was plain JSON containing media as number arrays.
  const first = String.fromCharCode(...bytes.subarray(0, Math.min(bytes.length, 1)));
  if (first === "{") {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    const legacySchema = createDataSchema.and(z.object({
      images: z.array(z.object({ uuid: z.string().uuid(), name: z.string(), size: z.number(), type: z.string(), data: z.array(z.number()) })).default([]),
      media: z.array(z.object({ uuid: z.string().uuid(), name: z.string(), size: z.number(), type: z.string(), kind: z.enum(["audio", "video"]), data: z.array(z.number()) })).default([])
    }));
    const legacy = legacySchema.parse(migrateThreePlusOneGroups(parsed));
    for (const item of legacy.images) {
      const blob = new Blob([new Uint8Array(item.data)], { type: item.type });
      imageStore.update((store) => [...store.filter((value) => value.uuid !== item.uuid), { uuid: item.uuid, name: item.name, size: item.size, blob }]);
      loadImagePreview(blob, item.uuid);
    }
    const { mediaStore } = await import("$stores/mediaStore");
    for (const item of legacy.media ?? []) {
      const blob = new Blob([new Uint8Array(item.data)], { type: item.type });
      mediaStore.update((store) => [...store.filter((m) => m.uuid !== item.uuid), { uuid:item.uuid, name:item.name, size:item.size, mime:item.type, kind:item.kind, blob }]);
    }
    obj = { ...legacy, format_version: 1, app_version: "0.0.0", game_type: CURRENT_GAME_TYPE, compatibility: { created_with_version: "0.0.0", minimum_app_version: "0.0.0" } };
  } else {
    let archive: Record<string, Uint8Array>;
    try { archive = await unzipAsync(bytes); archiveForThemes = archive; }
    catch { throw new Error("Файл викторины повреждён или имеет неверный формат"); }

    await progressSet(0.32, "Чтение описания викторины…");
    if (archive["melody.json"] && !archive["quiz.json"]) {
      throw new Error("Это пак игры «Угадай мелодию». Откройте его после выбора игры «Угадай мелодию» (кнопка «Сменить игру» на главном экране).");
    }
    const quizJson = archive["quiz.json"];
    if (!quizJson) throw new Error("В файле отсутствует описание викторины");
    const rawQuiz = migrateThreePlusOneGroups(JSON.parse(new TextDecoder().decode(quizJson)));
    // Version check first: a game saved by a newer program may not fit today's schema, and the user must then see
    // "install a newer version", not "the file is damaged".
    assertGameCompatible({
      name: rawQuiz?.name,
      format_version: Number(rawQuiz?.format_version ?? 1) || 1,
      created_with_version: rawQuiz?.compatibility?.created_with_version ?? rawQuiz?.app_version,
      minimum_app_version: rawQuiz?.compatibility?.minimum_app_version ?? rawQuiz?.app_version
    });
    obj = fileFormatSchema.parse(rawQuiz);
    if (obj.game_type !== CURRENT_GAME_TYPE) {
      throw new Error(`Этот файл игры предназначен для другого типа игры: «${obj.game_type}». Текущая версия Klark.QuizMaster работает с «Квиз».`);
    }
    if (obj.resource_meta && !obj.resource_meta.game_type) obj.resource_meta.game_type = CURRENT_GAME_TYPE;

    // Format / version compatibility was checked above (assertGameCompatible), before the schema.

    const imageTotal = obj.images.length;
    for (const [imageIndex, item] of obj.images.entries()) {
      await progressSet(0.38 + 0.2 * (imageIndex / Math.max(1, imageTotal)), "Загрузка изображений", `${imageIndex + 1} из ${imageTotal}`);
      const data = archive[`images/${item.uuid}`];
      if (!data) throw new Error(`В файле отсутствует изображение: ${item.name}`);
      const blob = new Blob([data], { type: item.type });
      imageStore.update((store) => [...store.filter((value) => value.uuid !== item.uuid), { uuid: item.uuid, name: item.name, size: item.size, blob }]);
      loadImagePreview(blob, item.uuid);
    }

    const { mediaStore } = await import("$stores/mediaStore");
    const mediaTotal = (obj.media ?? []).length;
    for (const [mediaIndex, item] of (obj.media ?? []).entries()) {
      await progressSet(0.58 + 0.27 * (mediaIndex / Math.max(1, mediaTotal)), "Загрузка музыки и видео", `${mediaIndex + 1} из ${mediaTotal}: ${item.name}`);
      const data = archive[`media/${item.uuid}`];
      if (!data) throw new Error(`В файле отсутствует медиафайл: ${item.name}`);
      // The real type is read from the file itself (games saved earlier may carry a wrong type, and the browser then refuses the
      // file); the saved type and the name are the fallback.
      const savedType = item.type && item.type !== "application/octet-stream" ? item.type : guessMediaMime(item.name, item.kind);
      const mime = sniffMediaMime(data.subarray(0, 64), item.kind) ?? savedType;
      const blob = new Blob([data], { type: mime });
      mediaStore.update((store) => [...store.filter((m) => m.uuid !== item.uuid), { uuid:item.uuid, name:item.name, size:item.size, mime, kind:item.kind, blob }]);
      try {
        const request = indexedDB.open("klark-quizmaster-projector-media-v1", 1);
        request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("media")) request.result.createObjectStore("media"); };
        request.onsuccess = () => { const tx = request.result.transaction("media", "readwrite"); tx.objectStore("media").put({ blob, mime }, item.uuid); tx.oncomplete = () => request.result.close(); tx.onerror = () => request.result.close(); };
      } catch {}
    }
  }

  await progressSet(0.86, "Подготовка вопросов…");
  obj.questions.forEach((value) => { (value as Question).id = v4(); });

  // Rehydrate full themes from embedded .klarkpack files. The quiz.json theme
  // entries intentionally contain only compact metadata; assets live in packs.
  // Every embedded pack must reach the game: a pack without a matching metadata
  // entry (older or hand-edited files) is added as a theme of its own instead of
  // being silently dropped.
  if (Array.isArray((obj as any).visual_packs)) {
    const stubs: VisualTheme[] = Array.isArray(obj.themes) ? (obj.themes as VisualTheme[]) : [];
    const restored = new Map<string, VisualTheme>();
    const standalone: VisualTheme[] = [];
    const packEntries = (obj as any).visual_packs as Array<{ id: string; theme_id?: string; file: string }>;
    for (const [packIndex, entry] of packEntries.entries()) {
      await progressSet(0.88 + 0.1 * (packIndex / Math.max(1, packEntries.length)), "Загрузка визуальных тем", `${packIndex + 1} из ${packEntries.length}`);
      const packedBytes = archiveForThemes?.[entry.file];
      if (!packedBytes) continue;
      // New files name the exact theme; older files only know the resource id.
      const stub = (entry.theme_id ? stubs.find((theme) => theme.id === entry.theme_id) : undefined)
        ?? stubs.find((theme) => (theme.resource_meta?.resource_id || theme.id) === entry.id);
      try {
        const imported = importVisualPackBytes(packedBytes);
        if (stub) {
          restored.set(stub.id, normalizeTheme({ ...imported, id: stub.id, resource_meta: stub.resource_meta ?? imported.resource_meta }));
        } else {
          const standaloneId = entry.theme_id || imported.id;
          if (!stubs.some((theme) => theme.id === standaloneId) && !standalone.some((theme) => theme.id === standaloneId)) {
            standalone.push(normalizeTheme({ ...imported, id: standaloneId }));
          }
        }
      } catch (error) {
        if (error instanceof CompatibilityError) throw error;
        console.warn("Не удалось восстановить встроенный визуальный пак", entry.file, error);
      }
    }
    obj.themes = [...stubs.map((stub) => restored.get(stub.id) ?? stub), ...standalone] as any;
  }

  // Older packs may have no game-level visual theme. Give them the same
  // default as newly created quizzes: a cloned built-in "Классическая" theme.
  const themes = Array.isArray(obj.themes) ? obj.themes.map((theme) => normalizeTheme(theme)) : [];
  let defaultThemeId = obj.default_theme_id ?? null;
  if (!defaultThemeId || !themes.some((theme) => theme.id === defaultThemeId)) {
    const existingClassic = themes.find((theme) => theme.name === "Классическая");
    if (existingClassic) {
      defaultThemeId = existingClassic.id;
    } else {
      const classic = cloneTheme(builtInThemes()[0]);
      themes.push(classic);
      defaultThemeId = classic.id;
    }
  }

  return {
    name: obj.name,
    text: obj.text,
    organizer_comments_enabled: obj.organizer_comments_enabled ?? false,
    organizer_comments: obj.organizer_comments ?? "",
    max_players: obj.max_players,
    max_questions: obj.max_questions,
    filtering: obj.filtering,
    show_intermediate_results_at_end: obj.show_intermediate_results_at_end,
    reveal_control: obj.reveal_control,
    start_slide_enabled: obj.start_slide_enabled,
    start_slide_text: obj.start_slide_text,
    start_slide_image: obj.start_slide_image ?? null,
    game_audio: obj.game_audio ?? null,
    animation_preset: obj.animation_preset,
    themes,
    default_theme_id: defaultThemeId,
    blocks: (obj.blocks ?? []).map((b) => ({ ...b, theme_id: b.theme_id && themes.some((theme) => theme.id === b.theme_id) ? b.theme_id : null, background_audio: b.background_audio ?? null, answer_audio: b.answer_audio ?? null })),
    no_block_settings: obj.no_block_settings ?? { show_correct_answers: false, background_audio: null, answer_audio: null, answer_time: 15000, show_intermediate_results: false, intro_text: "" },
    questions: obj.questions as Question[],
    resource_meta: (obj as any).resource_meta ?? null
  };
}
