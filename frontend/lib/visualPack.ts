import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { createThemeId, normalizeTheme, type ThemeDecoration, type ThemeFont, type VisualTheme } from "$lib/visualTheme";
import { CURRENT_GAME_TYPE, type ResourceMeta, type GameType } from "$lib/resourceAuth";
import { APP_VERSION, VISUAL_PACK_FORMAT_VERSION } from "$lib/constants";
import { assertThemeCompatible } from "$lib/versions";

export interface VisualPackManifest {
  /** 1-2: packs of older programs. 3 (v1.4): the manifest also carries the program versions below. */
  format: number;
  type: "klarkpack";
  /** Program version that exported the pack (v1.4+). */
  created_with_version?: string;
  /** The lowest program version that may open the pack (v1.4+). Older programs refuse it by the format number. */
  minimum_app_version?: string;
  /** Game family this visual pack is compatible with. */
  game_type: GameType;
  name: string;
  version: string;
  description?: string;
  theme_file: string;
  assets: string[];
  resource_meta?: ResourceMeta | null;
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mime: string } {
  const match = /^data:([^;,]+)?(?:;[^,]*)?;base64,(.*)$/s.exec(dataUrl);
  if (!match) return { bytes: strToU8(dataUrl), mime: "text/plain" };
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { bytes, mime: match[1] || "application/octet-stream" };
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return `data:${mime};base64,${btoa(binary)}`;
}

function extForMime(mime: string, fallback = "bin") {
  const m = mime.toLowerCase();
  // Video backgrounds must keep a video extension. Before, a video was stored as ".webp" and came back as an
  // image, so only GIF backgrounds were shown in the game.
  if (m.startsWith("video/")) {
    if (m.includes("webm")) return "webm";
    if (m.includes("ogg")) return "ogv";
    if (m.includes("quicktime")) return "mov";
    return "mp4";
  }
  if (m.includes("svg")) return "svg";
  if (m.includes("png")) return "png";
  if (m.includes("jpeg")) return "jpg";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  if (m.includes("woff2")) return "woff2";
  if (m.includes("woff")) return "woff";
  if (m.includes("opentype")) return "otf";
  if (m.includes("truetype")) return "ttf";
  return fallback;
}

function safeName(name: string) {
  return name.replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^\.+/, "") || "asset";
}

function fontAsset(font: ThemeFont, path: string) {
  const { bytes, mime } = dataUrlToBytes(font.dataUrl);
  const ext = extForMime(mime, font.format === "opentype" ? "otf" : font.format);
  return { path: `${path}/${safeName(font.name)}.${ext}`, bytes };
}

export function exportVisualPack(theme: VisualTheme): Uint8Array {
  // Svelte 5 state objects are proxies. Convert the input to a plain serializable
  // object BEFORE normalization so no reactive proxy can leak into nested data.
  let plainTheme: VisualTheme;
  try {
    plainTheme = JSON.parse(JSON.stringify(theme)) as VisualTheme;
  } catch (error) {
    throw new Error(`Не удалось подготовить визуальную тему к сохранению: ${error instanceof Error ? error.message : String(error)}`);
  }
  const normalized = normalizeTheme(plainTheme);
  const files: Record<string, Uint8Array> = {};
  const exported = JSON.parse(JSON.stringify(normalized)) as VisualTheme;
  const assets: string[] = [];

  const allDecorations: ThemeDecoration[] = [];
  for (const screen of Object.values(exported.screens ?? {})) allDecorations.push(...(screen?.decorations ?? []));
  for (const decoration of allDecorations) {
    const original = [...(Object.values(normalized.screens ?? {}).flatMap((screen) => screen?.decorations ?? [])), ...(normalized.decorations ?? [])].find((d) => d.id === decoration.id);
    if (!original?.src?.startsWith("data:")) continue;
    const { bytes, mime } = dataUrlToBytes(original.src);
    const ext = extForMime(mime, original.kind === "gif" ? "gif" : "webp");
    const path = `assets/decorations/${safeName(original.name.replace(/\.[^.]+$/, ""))}-${original.id}.${ext}`;
    files[path] = bytes;
    decoration.src = path;
    assets.push(path);
  }


  for (const [kind, screen] of Object.entries(exported.screens ?? {})) {
    const original = normalized.screens?.[kind as keyof typeof normalized.screens];
    if (!screen || !original?.background_image?.startsWith("data:")) continue;
    const { bytes, mime } = dataUrlToBytes(original.background_image);
    const ext = extForMime(mime, "webp");
    const path = `assets/backgrounds/${safeName(`${normalized.name}-${kind}`)}.${ext}`;
    files[path] = bytes;
    screen.background_image = path;
    assets.push(path);
  }

  const fontMap = new Map<string, string>();
  const allFonts = [normalized.font, ...Object.values(normalized.fonts ?? {})].filter(Boolean) as ThemeFont[];
  for (const font of allFonts) {
    if (!font.dataUrl || fontMap.has(font.id)) continue;
    const asset = fontAsset(font, "assets/fonts");
    files[asset.path] = asset.bytes;
    fontMap.set(font.id, asset.path);
    assets.push(asset.path);
  }
  const replaceFont = (font: ThemeFont | null | undefined): ThemeFont | null | undefined => {
    if (!font) return font;
    const path = fontMap.get(font.id);
    return path ? { ...font, dataUrl: path } : font;
  };
  exported.font = replaceFont(exported.font) as ThemeFont | null;
  exported.fonts = Object.fromEntries(Object.entries(exported.fonts ?? {}).map(([k, v]) => [k, replaceFont(v)]));

  files["theme.json"] = strToU8(JSON.stringify(exported, null, 2));
  const manifest: VisualPackManifest = { format: VISUAL_PACK_FORMAT_VERSION, type: "klarkpack", created_with_version: APP_VERSION, minimum_app_version: APP_VERSION, game_type: normalized.resource_meta?.game_type ?? CURRENT_GAME_TYPE, name: normalized.name, version: normalized.resource_meta?.version ?? "1.0", description: normalized.description, theme_file: "theme.json", assets, resource_meta: normalized.resource_meta ?? null };
  files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
  files["README_RU.md"] = strToU8(`# ${normalized.name}\n\nПак визуальной темы Klark.QuizMaster.\nТип игры: Квиз (quiz). Импортируется через «Импорт темы».\n`);
  return zipSync(files, { level: 6 });
}

/** MP4/MOV ("ftyp"), WebM/Matroska (EBML header) or Ogg containers. */
function sniffVideoMime(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (ascii(4, 8) === "ftyp") return ascii(8, 12).startsWith("qt") ? "video/quicktime" : "video/mp4";
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "video/webm";
  if (ascii(0, 4) === "OggS") return "video/ogg";
  return null;
}

function readAsset(zipped: Record<string, Uint8Array>, path: string, fallbackMime = "application/octet-stream") {
  const bytes = zipped[path];
  if (!bytes) return "";
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  // Packs exported by earlier versions stored videos under an image extension; recognise them by content.
  const sniffed = sniffVideoMime(bytes);
  const videoMime = ext === "webm" ? "video/webm" : ext === "mp4" || ext === "m4v" ? "video/mp4" : ext === "ogv" ? "video/ogg" : ext === "mov" ? "video/quicktime" : sniffed;
  if (videoMime) return bytesToDataUrl(bytes, videoMime);
  const mime = ext === "svg" ? "image/svg+xml" : ext === "png" ? "image/png" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : ext === "woff2" ? "font/woff2" : ext === "woff" ? "font/woff" : ext === "otf" ? "font/otf" : ext === "ttf" ? "font/ttf" : fallbackMime;
  return bytesToDataUrl(bytes, mime);
}

function normalizedGameTypeFromMeta(meta?: ResourceMeta | null): GameType {
  return meta?.game_type ?? CURRENT_GAME_TYPE;
}

/**
 * Packs assembled by hand (Compress-Archive, a zipped folder, macOS) may store names with backslashes, wrap everything in
 * one folder, or spell manifest.json in another case. The program accepts all of these, so such a pack is not silently lost.
 */
export function normalizePackEntries(zipped: Record<string, Uint8Array>): Record<string, Uint8Array> {
  const clean = Object.entries(zipped)
    .filter(([name]) => !name.endsWith("/") && !name.startsWith("__MACOSX/"))
    .map(([name, data]) => [name.replace(/\\/g, "/").replace(/^\.\//, ""), data] as const);
  let prefix = "";
  if (!clean.some(([name]) => name.toLowerCase() === "manifest.json")) {
    const nested = clean.find(([name]) => /(^|\/)manifest\.json$/i.test(name));
    if (nested) prefix = nested[0].slice(0, nested[0].length - "manifest.json".length);
  }
  const result: Record<string, Uint8Array> = {};
  for (const [name, data] of clean) result[prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name] = data;
  for (const required of ["manifest.json", "theme.json"]) {
    if (result[required]) continue;
    const key = Object.keys(result).find((candidate) => candidate.toLowerCase() === required);
    if (key) result[required] = result[key];
  }
  return result;
}

export function importVisualPackBytes(bytes: Uint8Array): VisualTheme {
  const zipped = normalizePackEntries(unzipSync(bytes));
  const manifestRaw = zipped["manifest.json"];
  if (!manifestRaw) throw new Error("В паке отсутствует manifest.json.");
  const manifest = JSON.parse(strFromU8(manifestRaw)) as VisualPackManifest;
  const themeRaw = zipped["theme.json"] ?? zipped[String(manifest.theme_file ?? "")];
  if (!themeRaw) throw new Error("В паке отсутствует theme.json.");
  const packFormat = Number(manifest.format);
  if (manifest.type !== "klarkpack" || !Number.isInteger(packFormat) || packFormat < 1) throw new Error("Неподдерживаемый формат Klark Pack.");
  // A pack made by a newer program (newer format or newer minimum version) is refused with an explanation.
  assertThemeCompatible({
    name: manifest.name,
    format: packFormat,
    created_with_version: manifest.created_with_version,
    minimum_app_version: manifest.minimum_app_version
  });
  const gameType = manifest.game_type ?? normalizedGameTypeFromMeta(manifest.resource_meta);
  if (gameType !== CURRENT_GAME_TYPE) throw new Error(`Этот визуальный пак предназначен для другого типа игры: «${gameType}». Текущий редактор работает с «Квиз».`);
  const theme = JSON.parse(strFromU8(themeRaw)) as VisualTheme;
  if (!theme.resource_meta && manifest.resource_meta) theme.resource_meta = manifest.resource_meta;
  if (theme.resource_meta && !theme.resource_meta.game_type) theme.resource_meta.game_type = gameType;
  if ((theme.resource_meta?.game_type ?? gameType) !== CURRENT_GAME_TYPE) throw new Error(`Этот визуальный пак предназначен для другого типа игры: «${theme.resource_meta?.game_type ?? gameType}». Текущий редактор работает с «Квиз».`);
  if (!theme?.name || !theme?.background || !theme?.accent) throw new Error("В паке отсутствует корректная тема.");
  const restoreDecoration = (d: ThemeDecoration): ThemeDecoration => ({ ...d, id: createThemeId(), src: d.src.startsWith("data:") ? d.src : readAsset(zipped, d.src) || d.src });
  const decorations: ThemeDecoration[] = (theme.decorations ?? []).map(restoreDecoration);
  const screens = Object.fromEntries(Object.entries(theme.screens ?? {}).map(([kind, screen]) => [kind, {
    ...screen,
    background_image: screen.background_image?.startsWith("data:") ? screen.background_image : (screen.background_image ? readAsset(zipped, screen.background_image) || screen.background_image : null),
    decorations: (screen.decorations ?? []).map(restoreDecoration)
  }]));
  const restoredFontIds = new Map<string, string>();
  const restoreFont = (font: ThemeFont | null | undefined) => {
    if (!font || !font.dataUrl || font.dataUrl.startsWith("data:")) return font;
    const dataUrl = readAsset(zipped, font.dataUrl);
    // The same font used for several roles keeps one id (a fresh id per role made the copies drift apart)
    if (dataUrl && !restoredFontIds.has(font.id)) restoredFontIds.set(font.id, createThemeId());
    return dataUrl ? { ...font, id: restoredFontIds.get(font.id)!, dataUrl } : font;
  };
  return normalizeTheme({ ...theme, id: createThemeId(), decorations, screens, font: restoreFont(theme.font), fonts: Object.fromEntries(Object.entries(theme.fonts ?? {}).map(([k, v]) => [k, restoreFont(v)])) });
}

export async function importVisualPack(file: File): Promise<VisualTheme> {
  return importVisualPackBytes(new Uint8Array(await file.arrayBuffer()));
}
