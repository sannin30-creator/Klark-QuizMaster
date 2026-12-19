import type { ResourceMeta } from "$lib/resourceAuth";
import { v4 } from "uuid";
import { BUILTIN_THEME_DATA } from "./generated/builtInThemes";

export interface ThemeFont {
  id: string;
  name: string;
  format: string;
  dataUrl: string;
}

export type ThemeFontRole = "title" | "question" | "answer" | "meta" | "ui";
export type ThemeScreenKind = "question" | "question-image" | "question-video" | "question-music" | "answer-commentary" | "intro" | "phone" | "results" | "finish" | "final" | "pause" | "menu" | "game-intro" | "melody-play" | "melody-reveal";
export const THEME_SCREEN_KINDS: ThemeScreenKind[] = ["question", "question-image", "question-video", "question-music", "answer-commentary", "intro", "phone", "results", "finish", "final", "pause", "menu", "game-intro", "melody-play", "melody-reveal"];

export interface ThemeScreen {
  background: string;
  background_image: string | null;
  background_fit: "cover" | "contain" | "stretch";
  decorations: ThemeDecoration[];
  layers?: ThemeLayer[];
}

export type ThemeLayerKind = "system" | "user" | "fixed";
export type ThemeAnimatableProperty = "x" | "y" | "width" | "height" | "opacity" | "rotation" | "duration_ms" | "delay_ms" | "amplitude" | "smoothness";
export type ThemeEasing = "linear" | "ease-in" | "ease-out" | "ease-in-out";
export interface ThemeKeyframe { time_ms: number; value: number; easing?: ThemeEasing; }
export type ThemeKeyframeMap = Partial<Record<ThemeAnimatableProperty, ThemeKeyframe[]>>;

export interface ThemeLayer {
  id: string; name: string; kind: ThemeLayerKind; role?: string;
  lockedDelete: boolean; lockedMove: boolean; visible: boolean;
  x: number; y: number; width: number; height: number; opacity: number; rotation: number; zIndex: number;
  keyframes?: ThemeKeyframeMap;
}

export interface ThemeDecoration {
  id: string;
  name: string;
  src: string;
  kind: "image" | "gif";
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  rotation: number;
  /** Horizontal mirror transform for the decoration image. */
  flipX?: boolean;
  zIndex: number;
  animation: "none" | "float" | "drift" | "spin" | "pulse" | "glow" | "breathe";
  duration_ms?: number;
  delay_ms?: number;
  amplitude?: number;
  smoothness?: number;
  loop?: boolean;
  easing?: "linear" | "ease" | "ease-in-out";
  keyframes?: ThemeKeyframeMap;
}

export interface ThemeTextShadow {
  enabled: boolean;
  color: string;
  /** 0..1 */
  opacity: number;
  /** blur radius, px */
  blur: number;
  offset_x: number;
  offset_y: number;
  /** An outline around the letters, px (0 = no outline) */
  thickness: number;
}

export const DEFAULT_TEXT_SHADOW: ThemeTextShadow = { enabled: false, color: "#000000", opacity: 0.55, blur: 6, offset_x: 0, offset_y: 2, thickness: 0 };

export const TEXT_SHADOW_PRESETS: { id: string; label: string; hint: string; value: ThemeTextShadow }[] = [
  { id: "off", label: "Нет", hint: "Без тени", value: { ...DEFAULT_TEXT_SHADOW, enabled: false } },
  { id: "soft", label: "Мягкая", hint: "Лёгкая тень под текстом", value: { enabled: true, color: "#000000", opacity: 0.45, blur: 6, offset_x: 0, offset_y: 2, thickness: 0 } },
  { id: "strong", label: "Плотная", hint: "Заметная тень для светлого фона", value: { enabled: true, color: "#000000", opacity: 0.8, blur: 4, offset_x: 2, offset_y: 3, thickness: 0 } },
  { id: "outline", label: "Контур", hint: "Тонкая обводка букв", value: { enabled: true, color: "#000000", opacity: 0.9, blur: 0, offset_x: 0, offset_y: 0, thickness: 2 } },
  { id: "glow", label: "Свечение", hint: "Мягкий ореол вокруг букв", value: { enabled: true, color: "#ffffff", opacity: 0.7, blur: 14, offset_x: 0, offset_y: 0, thickness: 0 } }
];

export function normalizeTextShadow(value?: Partial<ThemeTextShadow> | null): ThemeTextShadow {
  const merged = { ...DEFAULT_TEXT_SHADOW, ...(value ?? {}) };
  const number = (input: unknown, fallback: number, min: number, max: number) => {
    const n = Number(input);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return {
    enabled: !!merged.enabled,
    color: typeof merged.color === "string" && merged.color ? merged.color : DEFAULT_TEXT_SHADOW.color,
    opacity: number(merged.opacity, DEFAULT_TEXT_SHADOW.opacity, 0, 1),
    blur: number(merged.blur, DEFAULT_TEXT_SHADOW.blur, 0, 60),
    offset_x: number(merged.offset_x, 0, -30, 30),
    offset_y: number(merged.offset_y, 0, -30, 30),
    thickness: number(merged.thickness, 0, 0, 8)
  };
}

/** true when the copy of a theme that lies in a pack misses the text shadow / line spacing / video overlay of the saved theme,
 *  so choosing the theme again must refresh the copy (the older copies were saved without these settings). */
export function themeStyleOutdated(embedded: VisualTheme, source: VisualTheme): boolean {
  return themeFingerprint(embedded) !== themeFingerprint(source);
}

/** Cheap fingerprint of everything that changes how a theme looks (colours of plates, fonts per role, screens, layers).
 *  Large data URLs are reduced to their length and ends, so the comparison stays fast. */
export function themeFingerprint(theme: VisualTheme): string {
  const n = normalizeTheme(theme);
  const short = (value: unknown): unknown => typeof value === "string" && value.length > 256 ? `${value.length}:${value.slice(0, 48)}:${value.slice(-48)}` : value;
  const font = (item: ThemeFont | null | undefined) => item ? [item.name, item.format, short(item.dataUrl)] : null;
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => key !== "id").map(([key, item]) => [key, strip(item)]));
    }
    return short(value);
  };
  return JSON.stringify([
    n.background, n.surface, n.accent, n.accent_text, n.text, n.answer, n.answer_text, n.radius, n.font_scale, n.plate_opacity ?? 1, n.shadow,
    normalizeTextShadow(n.text_shadow), n.line_height ?? null, n.line_heights ?? null, n.video_overlay ?? null,
    font(n.font), Object.entries(n.fonts ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([role, item]) => [role, font(item)]),
    strip(n.screens), strip(n.decorations)
  ]);
}

/** CSS value of `text-shadow` for the theme ("none" when the shadow is off). */
export function textShadowCss(value?: Partial<ThemeTextShadow> | null): string {
  const shadow = normalizeTextShadow(value);
  if (!shadow.enabled) return "none";
  const color = `color-mix(in srgb, ${shadow.color} ${Math.round(shadow.opacity * 100)}%, transparent)`;
  const parts: string[] = [];
  if (shadow.thickness > 0) {
    // An outline is made of the same shadow shifted to the 8 sides.
    const t = shadow.thickness;
    for (const [x, y] of [[t, 0], [-t, 0], [0, t], [0, -t], [t, t], [-t, -t], [t, -t], [-t, t]]) parts.push(`${x}px ${y}px 0 ${color}`);
  }
  if (shadow.blur > 0 || shadow.offset_x !== 0 || shadow.offset_y !== 0 || shadow.thickness === 0) parts.push(`${shadow.offset_x}px ${shadow.offset_y}px ${shadow.blur}px ${color}`);
  return parts.join(", ");
}

export interface VisualTheme {
  resource_meta?: ResourceMeta | null;
  /** The theme was made for the music game: its name is shown with a note */
  game?: "melody";
  id: string;
  name: string;
  description: string;
  background: string;
  surface: string;
  accent: string;
  accent_text: string;
  text: string;
  answer: string;
  answer_text: string;
  radius: number;
  font_scale: number;
  /** Opacity of the plates of answers and comments, 0..1 (1 when absent) */
  plate_opacity?: number;
  line_height: number;
  line_heights?: Partial<Record<ThemeFontRole, number>>;
  shadow: boolean;
  /** Shadow of the text of the game screens (so the text stands out from, or blends into, the background) */
  text_shadow?: ThemeTextShadow;
  font: ThemeFont | null;
  fonts?: Partial<Record<ThemeFontRole, ThemeFont | null>>;
  decorations?: ThemeDecoration[];
  /** Per-screen visual layer. Colors and fonts remain global to the whole theme. */
  screens?: Partial<Record<ThemeScreenKind, ThemeScreen>>;
  video_overlay?: {
    background: string;
    opacity: number;
    text: string;
    border: string;
    border_opacity: number;
    border_width: number;
    radius: number;
    blur: number;
    shadow_opacity: number;
    shadow_blur: number;
  };
}

export const THEME_LIBRARY_KEY = "klark-quizmaster-visual-themes-v1";
export const FONT_LIBRARY_KEY = "klark-quizmaster-fonts-v1";
export const FAVORITE_THEME_LIBRARY_KEY = "klark-quizmaster-favorite-themes-v1";

export const DEFAULT_VIDEO_OVERLAY_STYLE = {
  background: "#111111", opacity: 0.38, text: "#ffffff", border: "#ffffff",
  border_opacity: 0.28, border_width: 1, radius: 18, blur: 14,
  shadow_opacity: 0.28, shadow_blur: 32
};

const SYSTEM_LAYER_PRESETS: Record<ThemeScreenKind, Array<Omit<ThemeLayer, "id">>> = {
  question: [
    { name: "Рамка вопроса", kind: "system", role: "questionFrame", lockedDelete: true, lockedMove: false, visible: true, x: 8, y: 8, width: 84, height: 84, opacity: .95, rotation: 0, zIndex: 10 },
    { name: "Текст вопроса", kind: "system", role: "questionText", lockedDelete: true, lockedMove: false, visible: true, x: 12, y: 20, width: 76, height: 24, opacity: 1, rotation: 0, zIndex: 20 },
    { name: "Панель вариантов", kind: "system", role: "answerPanel", lockedDelete: true, lockedMove: false, visible: true, x: 10, y: 52, width: 80, height: 36, opacity: 1, rotation: 0, zIndex: 20 },
    { name: "Варианты ответов", kind: "system", role: "answerOptions", lockedDelete: true, lockedMove: false, visible: true, x: 12, y: 55, width: 76, height: 30, opacity: 1, rotation: 0, zIndex: 30 },
    { name: "Таймер", kind: "system", role: "timer", lockedDelete: true, lockedMove: false, visible: true, x: 86, y: 3, width: 10, height: 8, opacity: 1, rotation: 0, zIndex: 40 }
  ],
  "question-image": [
    { name: "Рамка вопроса", kind: "system", role: "questionFrame", lockedDelete: true, lockedMove: false, visible: true, x: 5, y: 7, width: 90, height: 86, opacity: .95, rotation: 0, zIndex: 10 },
    { name: "Область изображения", kind: "system", role: "questionImage", lockedDelete: true, lockedMove: false, visible: true, x: 8, y: 12, width: 38, height: 54, opacity: 1, rotation: 0, zIndex: 20 },
    { name: "Текст вопроса", kind: "system", role: "questionText", lockedDelete: true, lockedMove: false, visible: true, x: 50, y: 18, width: 42, height: 28, opacity: 1, rotation: 0, zIndex: 20 },
    { name: "Панель вариантов", kind: "system", role: "answerPanel", lockedDelete: true, lockedMove: false, visible: true, x: 50, y: 52, width: 42, height: 36, opacity: 1, rotation: 0, zIndex: 20 },
    { name: "Таймер", kind: "system", role: "timer", lockedDelete: true, lockedMove: false, visible: true, x: 86, y: 3, width: 10, height: 8, opacity: 1, rotation: 0, zIndex: 40 }
  ],
  "question-music": [
    { name: "Музыкальная заставка", kind: "system", role: "musicVisual", lockedDelete: true, lockedMove: false, visible: true, x: 25, y: 12, width: 50, height: 52, opacity: 1, rotation: 0, zIndex: 20 },
    { name: "Текст музыкального вопроса", kind: "system", role: "questionText", lockedDelete: true, lockedMove: false, visible: true, x: 12, y: 68, width: 76, height: 20, opacity: 1, rotation: 0, zIndex: 30 },
    { name: "Таймер", kind: "system", role: "timer", lockedDelete: true, lockedMove: false, visible: true, x: 86, y: 3, width: 10, height: 8, opacity: 1, rotation: 0, zIndex: 40 }
  ],
  "question-video": [
    { name: "Рамка видео", kind: "system", role: "videoFrame", lockedDelete: true, lockedMove: false, visible: true, x: 6, y: 10, width: 88, height: 60, opacity: 1, rotation: 0, zIndex: 10 },
    { name: "Плашка вопроса поверх видео", kind: "system", role: "videoQuestionOverlay", lockedDelete: true, lockedMove: false, visible: true, x: 8, y: 74, width: 84, height: 20, opacity: 1, rotation: 0, zIndex: 30 },
    { name: "Таймер", kind: "system", role: "timer", lockedDelete: true, lockedMove: false, visible: true, x: 86, y: 3, width: 10, height: 8, opacity: 1, rotation: 0, zIndex: 40 }
  ],
  "answer-commentary": [
    { name: "Панель правильного ответа", kind: "system", role: "correctAnswer", lockedDelete: true, lockedMove: false, visible: true, x: 12, y: 20, width: 76, height: 24, opacity: 1, rotation: 0, zIndex: 20 },
    { name: "Панель комментария", kind: "system", role: "answerCommentary", lockedDelete: true, lockedMove: false, visible: true, x: 10, y: 50, width: 80, height: 34, opacity: 1, rotation: 0, zIndex: 20 }
  ],
  "phone": [
    { name: "Область экрана телефона", kind: "system", role: "phoneScreen", lockedDelete: true, lockedMove: false, visible: true, x: 25, y: 5, width: 50, height: 90, opacity: 1, rotation: 0, zIndex: 10 },
    { name: "Панель ответа телефона", kind: "system", role: "phoneAnswer", lockedDelete: true, lockedMove: false, visible: true, x: 29, y: 58, width: 42, height: 28, opacity: 1, rotation: 0, zIndex: 20 }
  ],
  "melody-play": [
    { name: "Диск с мелодией", kind: "system", role: "melodyDisc", lockedDelete: true, lockedMove: false, visible: true, x: 30, y: 8, width: 40, height: 46, opacity: 1, rotation: 0, zIndex: 20 },
    { name: "Буквы названия", kind: "system", role: "melodyHint", lockedDelete: true, lockedMove: false, visible: true, x: 10, y: 58, width: 80, height: 14, opacity: 1, rotation: 0, zIndex: 30 },
    { name: "Исполнитель и подсказка", kind: "system", role: "melodyArtist", lockedDelete: true, lockedMove: false, visible: true, x: 12, y: 74, width: 76, height: 10, opacity: 1, rotation: 0, zIndex: 30 },
    { name: "Табло команд", kind: "system", role: "melodyScores", lockedDelete: true, lockedMove: false, visible: true, x: 4, y: 87, width: 92, height: 10, opacity: 1, rotation: 0, zIndex: 30 },
    { name: "Таймер", kind: "system", role: "timer", lockedDelete: true, lockedMove: false, visible: true, x: 86, y: 3, width: 10, height: 8, opacity: 1, rotation: 0, zIndex: 40 }
  ],
  "melody-reveal": [
    { name: "Обложка", kind: "system", role: "melodyCover", lockedDelete: true, lockedMove: false, visible: true, x: 8, y: 12, width: 34, height: 62, opacity: 1, rotation: 0, zIndex: 20 },
    { name: "Название и исполнитель", kind: "system", role: "melodyAnswer", lockedDelete: true, lockedMove: false, visible: true, x: 46, y: 18, width: 46, height: 32, opacity: 1, rotation: 0, zIndex: 30 },
    { name: "Кто угадал", kind: "system", role: "melodyWinner", lockedDelete: true, lockedMove: false, visible: true, x: 46, y: 56, width: 46, height: 14, opacity: 1, rotation: 0, zIndex: 30 },
    { name: "Табло команд", kind: "system", role: "melodyScores", lockedDelete: true, lockedMove: false, visible: true, x: 4, y: 87, width: 92, height: 10, opacity: 1, rotation: 0, zIndex: 30 }
  ],
  intro: [{ name: "Заголовок тура", kind: "system", role: "roundTitle", lockedDelete: true, lockedMove: false, visible: true, x: 15, y: 30, width: 70, height: 20, opacity: 1, rotation: 0, zIndex: 20 }, { name: "Описание тура", kind: "system", role: "roundMeta", lockedDelete: true, lockedMove: false, visible: true, x: 20, y: 52, width: 60, height: 18, opacity: 1, rotation: 0, zIndex: 20 }],
  results: [{ name: "Таблица результатов", kind: "system", role: "resultsTable", lockedDelete: true, lockedMove: false, visible: true, x: 12, y: 16, width: 76, height: 68, opacity: 1, rotation: 0, zIndex: 20 }],
  finish: [{ name: "Завершение тура", kind: "system", role: "finishTitle", lockedDelete: true, lockedMove: false, visible: true, x: 10, y: 30, width: 80, height: 40, opacity: 1, rotation: 0, zIndex: 20 }],
  final: [{ name: "Итоговая таблица", kind: "system", role: "finalTable", lockedDelete: true, lockedMove: false, visible: true, x: 10, y: 12, width: 80, height: 76, opacity: 1, rotation: 0, zIndex: 20 }],
  pause: [{ name: "Панель паузы", kind: "system", role: "pauseCard", lockedDelete: true, lockedMove: false, visible: true, x: 20, y: 28, width: 60, height: 44, opacity: 1, rotation: 0, zIndex: 20 }],
  menu: [{ name: "Главное меню", kind: "system", role: "menuContent", lockedDelete: true, lockedMove: false, visible: true, x: 15, y: 18, width: 70, height: 64, opacity: 1, rotation: 0, zIndex: 20 }],
  "game-intro": [
    { name: "Заголовок викторины", kind: "system", role: "gameTitle", lockedDelete: true, lockedMove: false, visible: true, x: 12, y: 25, width: 76, height: 22, opacity: 1, rotation: 0, zIndex: 20 },
    { name: "Подводка викторины", kind: "system", role: "gameIntro", lockedDelete: true, lockedMove: false, visible: true, x: 15, y: 52, width: 70, height: 20, opacity: 1, rotation: 0, zIndex: 20 }
  ]
};

export function defaultSystemLayers(kind: ThemeScreenKind): ThemeLayer[] {
  return (SYSTEM_LAYER_PRESETS[kind] ?? []).map((layer) => ({ ...layer, id: `system-${kind}-${layer.role}` }));
}


export function createThemeId(): string { return v4(); }

export function builtInThemes(): VisualTheme[] {
  // Источник встроенных тем находится в /media/themes/*/theme.json.
  // scripts/prepare-media.mjs проверяет определения и генерирует BUILTIN_THEME_DATA.
  // Возвращаем копию, чтобы редактор не мог мутировать общий каталог тем.
  return JSON.parse(JSON.stringify(BUILTIN_THEME_DATA)) as VisualTheme[];
}

export function readSavedThemes(): VisualTheme[] {
  try {
    const raw = localStorage.getItem(THEME_LIBRARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Newer compact records keep font binaries once in the shared font library.
    // Rehydrate them when a theme is loaded so themes remain fully portable in memory/export.
    const fontMap = new Map(readSavedFonts().map((font) => [font.id, font]));
    const restore = (font: ThemeFont | null | undefined): ThemeFont | null => {
      if (!font) return null;
      const stored = fontMap.get(font.id);
      return stored?.dataUrl ? { ...stored } : (font.dataUrl ? { ...font } : null);
    };
    return parsed.map((rawTheme) => {
      const theme = normalizeTheme(rawTheme);
      return normalizeTheme({
        ...theme,
        font: restore(theme.font),
        fonts: Object.fromEntries(Object.entries(theme.fonts ?? {}).map(([role, font]) => [role, restore(font)]))
      });
    });
  } catch { return []; }
}

export function normalizeTheme(theme: VisualTheme): VisualTheme {
  const normalizeKeyframes = (keyframes: ThemeKeyframeMap | undefined): ThemeKeyframeMap | undefined => {
    if (!keyframes) return undefined;
    const result: ThemeKeyframeMap = {};
    for (const property of ["x", "y", "width", "height", "opacity", "rotation", "duration_ms", "delay_ms", "amplitude", "smoothness"] as ThemeAnimatableProperty[]) {
      const items = keyframes[property];
      if (!Array.isArray(items) || items.length === 0) continue;
      const valid = items.filter((item) => Number.isFinite(item?.time_ms) && Number.isFinite(item?.value));
      if (valid.length) result[property] = valid.map((item) => ({ time_ms: Math.max(0, Number(item.time_ms)), value: Number(item.value), easing: item.easing ?? "ease-in-out" })).sort((a,b) => a.time_ms-b.time_ms);
    }
    return Object.keys(result).length ? result : undefined;
  };
  const normalizedDecorations = (items: ThemeDecoration[] | undefined) => (Array.isArray(items) ? items.map((d) => ({
    ...d,
    duration_ms: d.duration_ms ?? 5000,
    delay_ms: d.delay_ms ?? 0,
    amplitude: d.amplitude ?? 10,
    smoothness: d.smoothness ?? 50,
    loop: d.loop ?? true,
    easing: d.easing ?? "ease-in-out",
    keyframes: normalizeKeyframes(d.keyframes)
  })) : []);
  const legacyDecorations = normalizedDecorations(theme?.decorations);
  const screens = Object.fromEntries(THEME_SCREEN_KINDS.map((kind) => {
    const raw = theme?.screens?.[kind];
    return [kind, {
      background: raw?.background ?? theme.background,
      background_image: raw?.background_image ?? null,
      background_fit: raw?.background_fit ?? "cover",
      decorations: normalizedDecorations(raw?.decorations ?? (kind === "question" ? legacyDecorations : [])),
      layers: (() => {
        const existing = Array.isArray(raw?.layers) ? raw.layers : [];
        const missing = defaultSystemLayers(kind).filter((preset) => !existing.some((layer) => layer.id === preset.id || layer.role === preset.role));
        return [...existing, ...missing].map((layer) => ({ ...layer, keyframes: normalizeKeyframes(layer.keyframes) }));
      })()
    } satisfies ThemeScreen];
  })) as Record<ThemeScreenKind, ThemeScreen>;
  return {
    ...theme,
    text_shadow: normalizeTextShadow(theme?.text_shadow),
    line_height: Math.max(0.5, Math.min(2, Number(theme?.line_height ?? 1.2))),
    line_heights: Object.fromEntries((["title", "question", "answer", "meta", "ui"] as ThemeFontRole[]).map((role) => [role, Math.max(0.5, Math.min(2, Number(theme?.line_heights?.[role] ?? theme?.line_height ?? 1.2)))])) as Partial<Record<ThemeFontRole, number>>,
    video_overlay: { ...DEFAULT_VIDEO_OVERLAY_STYLE, ...(theme?.video_overlay ?? {}) },
    font: theme?.font ?? null,
    fonts: theme?.fonts ?? (theme?.font ? { title: theme.font, question: theme.font, answer: theme.font, meta: theme.font, ui: theme.font } : {}),
    decorations: legacyDecorations,
    screens
  };
}

export function writeSavedThemes(themes: VisualTheme[]) {
  // Keep font binaries in one shared library, never duplicated inside theme records.
  const knownFonts = new Map(readSavedFonts().map((font) => [font.id, font]));
  for (const theme of themes) {
    for (const font of [theme.font, ...Object.values(theme.fonts ?? {})]) {
      if (font?.dataUrl) knownFonts.set(font.id, { ...font });
    }
  }
  const compact = themes.map((theme) => {
    const reference = (font: ThemeFont | null | undefined): ThemeFont | null => font ? { id: font.id, name: font.name, format: font.format, dataUrl: "" } : null;
    return {
      ...theme,
      font: reference(theme.font),
      fonts: Object.fromEntries(Object.entries(theme.fonts ?? {}).map(([role, font]) => [role, reference(font)]))
    };
  });
  const writeThemes = () => localStorage.setItem(THEME_LIBRARY_KEY, JSON.stringify(compact));
  const allFonts = [...knownFonts.values()];
  try {
    // Replace old theme payload first; it may contain inline font data from older versions.
    writeThemes();
    writeSavedFonts(allFonts);
    return;
  } catch (firstError) {
    // Older versions could accumulate large font files that no saved theme uses.
    // On quota errors, retry after pruning only those orphaned binaries.
    const usedIds = new Set<string>();
    for (const theme of themes) {
      if (theme.font?.id) usedIds.add(theme.font.id);
      for (const font of Object.values(theme.fonts ?? {})) if (font?.id) usedIds.add(font.id);
    }
    const referencedFonts = allFonts.filter((font) => usedIds.has(font.id));
    try {
      writeSavedFonts(referencedFonts);
      writeThemes();
      // If this still fails, keep the exception from the final storage operation for diagnostics.
      return;
    } catch (retryError) {
      console.error("Theme storage retry failed after pruning unused fonts", { firstError, retryError });
      throw retryError;
    }
  }
}

export function readFavoriteThemes(): VisualTheme[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(FAVORITE_THEME_LIBRARY_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    // Favorites keep fonts as references (dataUrl: ""); the binaries live in the shared font
    // library. Without restoring them a favorite theme lost its font as soon as it was used.
    return parsed.map((theme) => restoreThemeFonts(theme));
  } catch { return []; }
}

/** Fills empty font binaries of a theme from the shared font library (matched by font id). */
export function restoreThemeFonts(theme: VisualTheme): VisualTheme {
  const library = new Map(readSavedFonts().map((font) => [font.id, font]));
  const restore = (font: ThemeFont | null | undefined): ThemeFont | null => {
    if (!font) return null;
    if (font.dataUrl) return { ...font };
    const stored = library.get(font.id);
    return stored?.dataUrl ? { ...stored } : { ...font };
  };
  const normalized = normalizeTheme(theme);
  return normalizeTheme({
    ...normalized,
    font: restore(normalized.font),
    fonts: Object.fromEntries(Object.entries(normalized.fonts ?? {}).map(([role, font]) => [role, restore(font)]))
  });
}

export function writeFavoriteThemes(themes: VisualTheme[]) {
  // Favorites must not duplicate embedded font binaries already stored in the shared font library.
  // Keep decoration images intact: they are user content and must never be silently discarded.
  const compact = themes.map((theme) => {
    const reference = (font: ThemeFont | null | undefined): ThemeFont | null => font ? { ...font, dataUrl: "" } : null;
    return { ...theme, font: reference(theme.font), fonts: Object.fromEntries(Object.entries(theme.fonts ?? {}).map(([role, font]) => [role, reference(font)])) };
  });
  localStorage.setItem(FAVORITE_THEME_LIBRARY_KEY, JSON.stringify(compact));
}


/** Persists favorites compactly in localStorage and moves large image/GIF data to IndexedDB. */
export async function writeFavoriteThemesWithAssets(themes: VisualTheme[]): Promise<void> {
  const compactThemes: VisualTheme[] = [];
  for (const original of themes) {
    const theme = normalizeTheme(JSON.parse(JSON.stringify(original)));
    const screens = { ...(theme.screens ?? {}) } as VisualTheme["screens"];
    for (const [kind, screen] of Object.entries(screens ?? {})) {
      if (!screen) continue;
      let nextScreen = screen;
      const value = screen.background_image;
      if (typeof value === "string" && value.startsWith("data:")) {
        const key = `${theme.id}:screen:${kind}`;
        await putThemeAsset(key, value);
        nextScreen = { ...nextScreen, background_image: `${THEME_ASSET_PREFIX}${key}` };
      }
      const decorations = await Promise.all((nextScreen.decorations ?? []).map(async (decoration) => {
        const src = decoration.src;
        if (typeof src !== "string" || !src.startsWith("data:")) return decoration;
        const key = `${theme.id}:decoration:${kind}:${decoration.id}`;
        await putThemeAsset(key, src);
        return { ...decoration, src: `${THEME_ASSET_PREFIX}${key}` };
      }));
      screens![kind as keyof typeof screens] = { ...nextScreen, decorations };
    }
    const decorations = await Promise.all((theme.decorations ?? []).map(async (decoration) => {
      const src = decoration.src;
      if (typeof src !== "string" || !src.startsWith("data:")) return decoration;
      const key = `${theme.id}:decoration:legacy:${decoration.id}`;
      await putThemeAsset(key, src);
      return { ...decoration, src: `${THEME_ASSET_PREFIX}${key}` };
    }));
    const reference = (font: ThemeFont | null | undefined): ThemeFont | null => font ? { ...font, dataUrl: "" } : null;
    compactThemes.push(normalizeTheme({ ...theme, screens, decorations, font: reference(theme.font), fonts: Object.fromEntries(Object.entries(theme.fonts ?? {}).map(([role, font]) => [role, reference(font)])) }));
  }
  writeFavoriteThemes(compactThemes);
}

export function themeCss(theme: VisualTheme | null | undefined, screenKind?: ThemeScreenKind): string {
  if (!theme) return "";
  const normalized = normalizeTheme(theme);
  const screen = screenKind ? normalized.screens?.[screenKind] : null;
  const background = screen?.background ?? normalized.background;
  const backgroundImage = screen?.background_image && !/^data:video\//i.test(screen.background_image) ? `url("${screen.background_image.replace(/"/g, '\"')}")` : "none";
  const backgroundFit = screen?.background_fit ?? "cover";
  const roles = normalized.fonts ?? {};
  return [
    `--quiz-theme-background:${background}`,
    `--quiz-theme-background-image:${backgroundImage}`,
    `--quiz-theme-background-fit:${backgroundFit}`,
    `--quiz-theme-surface:${normalized.surface}`,
    `--quiz-theme-accent:${normalized.accent}`,
    `--quiz-theme-accent-text:${normalized.accent_text}`,
    `--quiz-theme-text:${normalized.text}`,
    `--quiz-theme-answer:${normalized.answer}`,
    `--quiz-theme-answer-text:${normalized.answer_text}`,
    `--quiz-theme-answer-bg:color-mix(in srgb, ${normalized.answer} ${Math.round(Math.max(0, Math.min(1, normalized.plate_opacity ?? 1)) * 100)}%, transparent)`,
    `--quiz-theme-radius:${Math.max(0, Math.min(40, normalized.radius))}px`,
    `--quiz-theme-font-scale:${Math.max(.7, Math.min(1.4, normalized.font_scale))}`,
    `--quiz-theme-line-height:${Math.max(0.5, Math.min(2, normalized.line_height ?? 1.2))}`,
    `--quiz-theme-line-height-title:${normalized.line_heights?.title ?? normalized.line_height ?? 1.2}`,
    `--quiz-theme-line-height-question:${normalized.line_heights?.question ?? normalized.line_height ?? 1.2}`,
    `--quiz-theme-line-height-answer:${normalized.line_heights?.answer ?? normalized.line_height ?? 1.2}`,
    `--quiz-theme-line-height-meta:${normalized.line_heights?.meta ?? normalized.line_height ?? 1.2}`,
    `--quiz-theme-line-height-ui:${normalized.line_heights?.ui ?? normalized.line_height ?? 1.2}`,
    `--quiz-theme-font-title:${themeFontFamilyForRole(normalized, "title")}`,
    `--quiz-theme-font-question:${themeFontFamilyForRole(normalized, "question")}`,
    `--quiz-theme-font-answer:${themeFontFamilyForRole(normalized, "answer")}`,
    `--quiz-theme-font-meta:${themeFontFamilyForRole(normalized, "meta")}`,
    `--quiz-theme-font-ui:${themeFontFamilyForRole(normalized, "ui")}`,
    `--quiz-theme-font-family:${themeFontFamily(normalized)}`,
    `--quiz-theme-text-shadow:${textShadowCss(normalized.text_shadow)}`,
    `--quiz-theme-shadow:${normalized.shadow ? "0 18px 50px rgba(0,0,0,.24)" : "none"}`,
    `--quiz-video-overlay-bg:${normalized.video_overlay?.background ?? DEFAULT_VIDEO_OVERLAY_STYLE.background}`,
    `--quiz-video-overlay-opacity:${Math.max(0, Math.min(1, Number(normalized.video_overlay?.opacity ?? DEFAULT_VIDEO_OVERLAY_STYLE.opacity))) * 100}%`,
    `--quiz-video-overlay-text:${normalized.video_overlay?.text ?? DEFAULT_VIDEO_OVERLAY_STYLE.text}`,
    `--quiz-video-overlay-border:${normalized.video_overlay?.border ?? DEFAULT_VIDEO_OVERLAY_STYLE.border}`,
    `--quiz-video-overlay-border-opacity:${Math.max(0, Math.min(1, Number(normalized.video_overlay?.border_opacity ?? DEFAULT_VIDEO_OVERLAY_STYLE.border_opacity))) * 100}%`,
    `--quiz-video-overlay-border-width:${Math.max(0, Number(normalized.video_overlay?.border_width ?? DEFAULT_VIDEO_OVERLAY_STYLE.border_width))}px`,
    `--quiz-video-overlay-radius:${Math.max(0, Number(normalized.video_overlay?.radius ?? DEFAULT_VIDEO_OVERLAY_STYLE.radius))}px`,
    `--quiz-video-overlay-blur:${Math.max(0, Number(normalized.video_overlay?.blur ?? DEFAULT_VIDEO_OVERLAY_STYLE.blur))}px`,
    `--quiz-video-overlay-shadow-opacity:${Math.max(0, Math.min(1, Number(normalized.video_overlay?.shadow_opacity ?? DEFAULT_VIDEO_OVERLAY_STYLE.shadow_opacity))) * 100}%`,
    `--quiz-video-overlay-shadow-blur:${Math.max(0, Number(normalized.video_overlay?.shadow_blur ?? DEFAULT_VIDEO_OVERLAY_STYLE.shadow_blur))}px`,
  ].join(";");
}

export function themeScreen(theme: VisualTheme | null | undefined, screenKind: ThemeScreenKind): ThemeScreen | null {
  if (!theme) return null;
  return normalizeTheme(theme).screens?.[screenKind] ?? null;
}

/** A screen the author did not design: default background colour, no image, no decorations. */
function themeScreenIsBlank(screen: ThemeScreen | null | undefined, theme: VisualTheme): boolean {
  if (!screen) return true;
  return !screen.background_image
    && !(screen.decorations?.length)
    && !(screen.layers ?? []).some((layer) => layer.kind === "user")
    && (!screen.background || screen.background === theme.background);
}

/**
 * Slides that the visual theme does not describe use the start slide ("game-intro") of the selected
 * theme instead of a plain colour. Returns the screen kind whose background and decorations to show.
 */
export function resolveThemeScreenKind(theme: VisualTheme | null | undefined, screenKind: ThemeScreenKind): ThemeScreenKind {
  if (!theme || screenKind === "game-intro") return screenKind;
  const normalized = normalizeTheme(theme);
  if (!themeScreenIsBlank(normalized.screens?.[screenKind], normalized)) return screenKind;
  return themeScreenIsBlank(normalized.screens?.["game-intro"], normalized) ? screenKind : "game-intro";
}

export function cloneTheme(theme: VisualTheme, options: { preserveIds?: boolean } = {}): VisualTheme {
  const normalized = normalizeTheme(theme);
  const preserveIds = options.preserveIds === true;
  return {
    ...normalized,
    id: preserveIds ? normalized.id : createThemeId(),
    font: normalized.font ? { ...normalized.font } : null,
    fonts: Object.fromEntries(Object.entries(normalized.fonts ?? {}).map(([k,v]) => [k, v ? { ...v } : null])),
    decorations: (normalized.decorations ?? []).map((d) => ({ ...d, id: preserveIds ? d.id : createThemeId() })),
    screens: Object.fromEntries(Object.entries(normalized.screens ?? {}).map(([kind, screen]) => [kind, screen ? {
      ...screen,
      decorations: (screen.decorations ?? []).map((d) => ({ ...d, id: preserveIds ? d.id : createThemeId() })),
      layers: (screen.layers ?? []).map((layer) => ({ ...layer, id: layer.kind === "system" || layer.kind === "fixed" || preserveIds ? layer.id : createThemeId() }))
    } : screen]))
  };
}



const THEME_ASSET_DB = "klark-quizmaster-theme-assets-v1";
const THEME_ASSET_STORE = "assets";
const THEME_ASSET_PREFIX = "klark-idb-asset:";

function openThemeAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("IndexedDB недоступен")); return; }
    const request = indexedDB.open(THEME_ASSET_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(THEME_ASSET_STORE)) db.createObjectStore(THEME_ASSET_STORE, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Не удалось открыть хранилище ресурсов темы"));
  });
}

async function putThemeAsset(key: string, dataUrl: string): Promise<void> {
  const db = await openThemeAssetDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(THEME_ASSET_STORE, "readwrite");
      tx.objectStore(THEME_ASSET_STORE).put({ key, dataUrl });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Не удалось сохранить GIF/изображение темы"));
      tx.onabort = () => reject(tx.error ?? new Error("Сохранение ресурса темы отменено"));
    });
  } finally { db.close(); }
}

async function getThemeAsset(key: string): Promise<string | null> {
  const db = await openThemeAssetDb();
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(THEME_ASSET_STORE, "readonly");
      const request = tx.objectStore(THEME_ASSET_STORE).get(key);
      request.onsuccess = () => resolve(typeof request.result?.dataUrl === "string" ? request.result.dataUrl : null);
      request.onerror = () => reject(request.error ?? new Error("Не удалось прочитать ресурс темы"));
    });
  } finally { db.close(); }
}

// Anything bigger than this stays out of localStorage (its quota is only a few megabytes in total;
// exceeding it raised QuotaExceededError and the font/background of the theme was lost).
const ASSET_INLINE_LIMIT = 60_000;

/** Stores backgrounds, decoration images and fonts outside localStorage, which is quota-limited. */
export async function writeSavedThemesWithAssets(themes: VisualTheme[]): Promise<void> {
  const compactThemes: VisualTheme[] = [];
  const isInlineData = (value: unknown): value is string => typeof value === "string" && value.startsWith("data:");
  for (const original of themes) {
    const theme = normalizeTheme(JSON.parse(JSON.stringify(original)));
    const screens = { ...(theme.screens ?? {}) } as VisualTheme["screens"];
    for (const [kind, screen] of Object.entries(screens ?? {})) {
      if (!screen) continue;
      let nextScreen = screen;
      const value = screen.background_image;
      if (isInlineData(value) && (/^data:image\/gif[;,]/i.test(value) || value.length > ASSET_INLINE_LIMIT)) {
        const key = `${theme.id}:screen:${kind}`;
        await putThemeAsset(key, value);
        nextScreen = { ...nextScreen, background_image: `${THEME_ASSET_PREFIX}${key}` };
      }
      const decorations = await Promise.all((nextScreen.decorations ?? []).map(async (decoration) => {
        if (!isInlineData(decoration.src) || decoration.src.length <= ASSET_INLINE_LIMIT) return decoration;
        const key = `${theme.id}:decoration:${kind}:${decoration.id}`;
        await putThemeAsset(key, decoration.src);
        return { ...decoration, src: `${THEME_ASSET_PREFIX}${key}` };
      }));
      screens![kind as keyof typeof screens] = { ...nextScreen, decorations };
    }
    const decorations = await Promise.all((theme.decorations ?? []).map(async (decoration) => {
      if (!isInlineData(decoration.src) || decoration.src.length <= ASSET_INLINE_LIMIT) return decoration;
      const key = `${theme.id}:decoration:legacy:${decoration.id}`;
      await putThemeAsset(key, decoration.src);
      return { ...decoration, src: `${THEME_ASSET_PREFIX}${key}` };
    }));
    const moveFont = async (font: ThemeFont | null | undefined): Promise<ThemeFont | null> => {
      if (!font) return null;
      if (!isInlineData(font.dataUrl) || font.dataUrl.length <= ASSET_INLINE_LIMIT) return font;
      const key = `font:${font.id}`;
      await putThemeAsset(key, font.dataUrl);
      return { ...font, dataUrl: `${THEME_ASSET_PREFIX}${key}` };
    };
    const font = await moveFont(theme.font);
    const fontEntries = await Promise.all(Object.entries(theme.fonts ?? {}).map(async ([role, item]) => [role, await moveFont(item)] as const));
    compactThemes.push(normalizeTheme({ ...theme, screens, decorations, font, fonts: Object.fromEntries(fontEntries) }));
  }
  writeSavedThemes(compactThemes);
}

export async function hydrateThemeAssets(theme: VisualTheme): Promise<VisualTheme> {
  const copy = normalizeTheme(JSON.parse(JSON.stringify(theme)));
  const restoreAsset = async (value: string | null | undefined): Promise<string | null | undefined> => {
    if (typeof value !== "string" || !value.startsWith(THEME_ASSET_PREFIX)) return value;
    return (await getThemeAsset(value.slice(THEME_ASSET_PREFIX.length))) ?? value;
  };
  const screens = { ...(copy.screens ?? {}) } as VisualTheme["screens"];
  for (const [kind, screen] of Object.entries(screens ?? {})) {
    if (!screen) continue;
    const background_image = await restoreAsset(screen.background_image) as string | null;
    const decorations = await Promise.all((screen.decorations ?? []).map(async (decoration) => ({ ...decoration, src: await restoreAsset(decoration.src) as string })));
    screens![kind as keyof typeof screens] = { ...screen, background_image, decorations };
  }
  const decorations = await Promise.all((copy.decorations ?? []).map(async (decoration) => ({ ...decoration, src: await restoreAsset(decoration.src) as string })));
  const restoreFontAsset = async (font: ThemeFont | null | undefined): Promise<ThemeFont | null> =>
    font ? { ...font, dataUrl: (await restoreAsset(font.dataUrl)) as string } : null;
  const font = await restoreFontAsset(copy.font);
  const fontEntries = await Promise.all(Object.entries(copy.fonts ?? {}).map(async ([role, item]) => [role, await restoreFontAsset(item)] as const));
  return normalizeTheme({ ...copy, screens, decorations, font, fonts: Object.fromEntries(fontEntries) });
}

/** True when a theme still carries empty fonts or unresolved IndexedDB placeholders (assets lost on the way into a game). */
export function themeNeedsRepair(theme: VisualTheme): boolean {
  const fonts = [theme.font, ...Object.values(theme.fonts ?? {})];
  if (fonts.some((font) => font && font.name && !font.dataUrl)) return true;
  const unresolved = (value: unknown) => typeof value === "string" && value.startsWith(THEME_ASSET_PREFIX);
  if (fonts.some((font) => unresolved(font?.dataUrl))) return true;
  if ((theme.decorations ?? []).some((item) => unresolved(item.src))) return true;
  return Object.values(theme.screens ?? {}).some((screen) => !!screen && (unresolved(screen.background_image) || (screen.decorations ?? []).some((item) => unresolved(item.src))));
}

/**
 * Makes a theme self-contained: images/GIFs/fonts that were moved to IndexedDB are read back and
 * fonts that were stored by reference are restored from the font library. Must be used before a
 * theme is copied into a game pack or exported; otherwise the copy carries empty placeholders and
 * the font and background never appear in the game.
 */
export async function prepareThemeForGame(theme: VisualTheme): Promise<VisualTheme> {
  let ready = theme;
  try { ready = await hydrateThemeAssets(theme); } catch (error) { console.warn("Не удалось восстановить ресурсы темы из IndexedDB", error); }
  return restoreThemeFonts(ready);
}

export async function hydrateThemeAssetsList(themes: VisualTheme[]): Promise<VisualTheme[]> {
  return Promise.all(themes.map((theme) => hydrateThemeAssets(theme)));
}

export function readSavedFonts(): ThemeFont[] {
  try {
    const raw = localStorage.getItem(FONT_LIBRARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

export function writeSavedFonts(fonts: ThemeFont[]) { localStorage.setItem(FONT_LIBRARY_KEY, JSON.stringify(fonts)); }

export function installThemeFont(theme: VisualTheme | null | undefined) {
  if (!theme || typeof document === "undefined") return;
  const normalized = normalizeTheme(theme);
  const all = [normalized.font, ...Object.values(normalized.fonts ?? {})].filter(Boolean) as ThemeFont[];
  const unique = new Map(all.map((font) => [font.id, font]));
  for (const font of unique.values()) {
    if (!font.dataUrl) continue;
    const id = `klark-theme-font-${font.id}`;
    if (document.getElementById(id)) continue;
    const style = document.createElement("style");
    style.id = id;
    style.textContent = `@font-face{font-family:"${id}";src:url("${font.dataUrl}") format("${font.format}");font-display:swap;font-weight:400;font-style:normal;}`;
    document.head.appendChild(style);
  }
}

export function themeFontFamily(theme: VisualTheme | null | undefined): string {
  const normalized = theme ? normalizeTheme(theme) : null;
  return normalized?.font?.dataUrl ? `"klark-theme-font-${normalized.font.id}"` : "inherit";
}

export function themeFontFamilyForRole(theme: VisualTheme | null | undefined, role: ThemeFontRole): string {
  const normalized = theme ? normalizeTheme(theme) : null;
  // A role that was set explicitly (even to "no font") never borrows the single legacy font of an older theme:
  // that used to give the title the font of the question.
  const roles = normalized?.fonts;
  const font = roles && Object.prototype.hasOwnProperty.call(roles, role) ? (roles[role] ?? null) : (normalized?.font ?? null);
  return font?.dataUrl ? `"klark-theme-font-${font.id}"` : "inherit";
}

/** The name of a theme for lists; the themes of the music game have a note before the name. */
export const themeTitle = (theme: { name: string; game?: string }): string => (theme.game === "melody" && !theme.name.trim().startsWith("🎵") ? `🎵 ${theme.name}` : theme.name);
