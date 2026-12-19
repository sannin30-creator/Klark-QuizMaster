<script lang="ts">
  import { get } from "svelte/store";
  import { gameKind } from "$stores/gameKind";
  import GuideDialog from "$lib/components/GuideDialog.svelte";
  import { melodyThemeGuide, themeGuide } from "$lib/guides";
  let themeGuideVisible = $state(false);
  import { onMount, onDestroy } from "svelte";
  import { recordInfo } from "$stores/errorLogStore";
  import Back from "$assets/icons/back.svg?component";
  import stateContext from "$lib/context/state";
  import { TEXT_SHADOW_PRESETS, normalizeTextShadow, textShadowCss, type ThemeTextShadow, builtInThemes, cloneTheme, createThemeId, installThemeFont, normalizeTheme, DEFAULT_VIDEO_OVERLAY_STYLE, readSavedFonts, readSavedThemes, readFavoriteThemes, hydrateThemeAssets, hydrateThemeAssetsList, prepareThemeForGame, themeCss, writeSavedFonts, writeSavedThemesWithAssets, writeFavoriteThemesWithAssets, defaultSystemLayers, type ThemeDecoration, type ThemeFont, type ThemeFontRole, type VisualTheme, type ThemeScreenKind, type ThemeScreen, type ThemeLayer, type ThemeAnimatableProperty, type ThemeEasing, type ThemeKeyframe } from "$lib/visualTheme";
  import { themeTitle } from "$lib/visualTheme";
  import { melodyTourThemes } from "$lib/utils/melodyTourThemes";
  import { acceptUpload } from "$lib/utils/file";
  import { startDownload } from "$lib/utils/file";
  import { buildThemeAssetsZip } from "$lib/utils/themeAssetsExport";
  import { pickQuizFolder, saveLocalFile } from "$lib/api/http";
  import { exportVisualPack, importVisualPack } from "$lib/visualPack";
  import { errorTitle } from "$lib/versions";
  import { CURRENT_GAME_TYPE } from "$lib/resourceAuth";
  import { loadQuizVisualPacks } from "$lib/utils/format";
  import { errorDialog, confirmDialog } from "$stores/dialogStore.svelte.ts";
  import { createData } from "$stores/createStore";
  import HelpTooltip from "$components/editor/HelpTooltip.svelte";
  import ResourceAuthModal from "$components/editor/ResourceAuthModal.svelte";
  import AdminAccess from "$components/editor/AdminAccess.svelte";
  import { bumpOwnedResource, createResourceMeta, isProtectedForeign, verifySecondName, rememberOwnedResource, type ResourceMeta } from "$lib/resourceAuth";

  const app = stateContext.get();
  const builtins = get(gameKind) === "melody" ? melodyTourThemes() : builtInThemes();
  const fontRoles: { id: ThemeFontRole; label: string }[] = [
    { id: "title", label: "Заголовки" },
    { id: "question", label: "Вопросы" },
    { id: "answer", label: "Варианты ответа" },
    { id: "meta", label: "Служебный текст / подписи" },
    { id: "ui", label: "Кнопки и элементы интерфейса" }
  ];
  const allScreenKinds = [
    { id: "question", label: "❓ Вопрос" },
    { id: "question-image", label: "🖼️ Вопрос с изображением" },
    { id: "question-video", label: "🎥 Вопрос с видео" },
    { id: "question-music", label: "🎵 Музыкальный вопрос" },
    { id: "answer-commentary", label: "💡 Комментарий к правильному ответу" },
    { id: "intro", label: "🎬 Подводка к туру" },
    { id: "phone", label: "📱 Экран мобильного телефона" },
    { id: "results", label: "📊 Результаты" },
    { id: "finish", label: "🏁 Тур завершён" },
    { id: "final", label: "🏆 Финал" },
    { id: "pause", label: "⏸ Пауза" },
    { id: "menu", label: "🏠 Главное меню" },
    { id: "game-intro", label: "🎬 Вступление к викторине" },
    { id: "melody-play", label: "🎵 Мелодия играет" },
    { id: "melody-reveal", label: "🎤 Ответ на мелодию" }
  ];
  // v1.9: every game shows only its own screens
  const QUIZ_ONLY = ["question", "question-image", "question-video", "question-music", "answer-commentary", "intro", "finish"];
  const MELODY_ONLY = ["melody-play", "melody-reveal"];
  const MELODY_LABELS: Record<string, string> = { results: "🏁 Тур завершён (итоги)", pause: "⏸ Пауза" };
  const screenKinds = $derived(
    $gameKind === "melody"
      ? allScreenKinds.filter((item) => !QUIZ_ONLY.includes(item.id)).map((item) => MELODY_LABELS[item.id] ? { ...item, label: MELODY_LABELS[item.id] } : item)
      : allScreenKinds.filter((item) => !MELODY_ONLY.includes(item.id))
  );

  let saved = $state<VisualTheme[]>(readSavedThemes());
  let favorites = $state<VisualTheme[]>(readFavoriteThemes());
  let selectedId = $state<string>(builtins[0].id);
  let editing = $state<VisualTheme>(normalizeTheme({ ...builtins[0] }));
  let customMode = $state(false);
  let fonts = $state<ThemeFont[]>(readSavedFonts());
  let fontRole = $state<ThemeFontRole>("question");
  let screenKind = $state($gameKind === "melody" ? "melody-play" : "question");
  let selectedDecorationId = $state<string | null>(editing.screens?.[screenKind as ThemeScreenKind]?.decorations?.[0]?.id ?? null);
  let selectedLayerId = $state<string | null>(editing.screens?.[screenKind as ThemeScreenKind]?.layers?.[0]?.id ?? null);
  let contextMenu = $state<{ x: number; y: number; layerId: string } | null>(null);
  let gridEnabled = $state(false);
  let snapEnabled = $state(false);
  let guidesEnabled = $state(false);
  let showAnimation = $state(false);
  let animationTargetId = $state<string | null>(null);
  let timelineTimeMs = $state(0);
  let timelineDurationMs = $state(10000);
  let timelinePlaying = $state(false);
  let timelineTimer: number | null = null;
  type KeyframeDrag = { property: ThemeAnimatableProperty; originalTime: number; trackLeft: number; trackWidth: number };
  let keyframeDrag = $state<KeyframeDrag | null>(null);
  // Состояние перетаскивания слоёв. Без этого состояния вкладка «Слои экрана»
  // обращалась к несуществующей переменной layerDrag и ломалась при открытии.
  type LayerDrag = { id: string; overId: string | null; position: "before" | "after" };
  let layerDrag = $state<LayerDrag | null>(null);
  const animatableProperties: Array<{ id: ThemeAnimatableProperty; label: string; min: number; max: number; step: number }> = [
    { id: "x", label: "X", min: -100, max: 200, step: 0.1 },
    { id: "y", label: "Y", min: -100, max: 200, step: 0.1 },
    { id: "width", label: "Ширина", min: 1, max: 100, step: 0.1 },
    { id: "height", label: "Высота", min: 1, max: 100, step: 0.1 },
    { id: "opacity", label: "Прозрачность", min: 0, max: 1, step: 0.01 },
    { id: "rotation", label: "Поворот", min: -360, max: 360, step: 1 }
  ];
  const decorationAnimationProperties: Array<{ id: ThemeAnimatableProperty; label: string; min: number; max: number; step: number }> = [
    { id: "duration_ms", label: "Длительность анимации, мс", min: 250, max: 120000, step: 250 },
    { id: "delay_ms", label: "Задержка анимации, мс", min: 0, max: 60000, step: 100 },
    { id: "amplitude", label: "Амплитуда, %", min: 0, max: 100, step: 1 },
    { id: "smoothness", label: "Плавность анимации", min: 0, max: 100, step: 1 }
  ];
  let history = $state<VisualTheme[]>([]);
  let future = $state<VisualTheme[]>([]);
  type EditorGuide = { id: string; orientation: "vertical" | "horizontal"; position: number };
  type GuideEdit = { id: string; orientation: "vertical" | "horizontal"; startX: number; startY: number; startPosition: number; width: number; height: number };
  type PointerEdit = { mode: "move" | "resize" | "rotate"; handle?: string; startX: number; startY: number; start: ThemeDecoration; previewW: number; previewH: number; centerX: number; centerY: number; startAngle?: number };
  const GUIDE_LIBRARY_KEY = "klark-quizmaster-editor-guides-v1";
  let guides = $state<EditorGuide[]>([]);
  let selectedGuideId = $state<string | null>(null);
  let guideEdit = $state<GuideEdit | null>(null);
  let pointerEdit = $state<PointerEdit | null>(null);
  let authVisible = $state(false);
  let authMode = $state<"create" | "use">("create");
  // "use" mode: "edit" = confirm the rights to edit a theme, "add" = the password asked before the theme goes to "My themes".
  let authAction = $state<"edit" | "add">("edit");
  let authError = $state("");
  let pendingTheme = $state<VisualTheme | null>(null);
  let developerAccess = $state(typeof localStorage !== "undefined" && sessionStorage.getItem("klark-developer-access") === "1");
  let gamePacksVisible = $state(false);
  let gamePacks = $state<VisualTheme[]>([]);
  const PANEL_LAYOUT_KEY = "klark-quizmaster-visual-editor-panels-v1";
  const EDITOR_DRAFT_PREFIX = "klark-quizmaster-visual-editor-draft-v1:";
  let objectChangesSavedAt = $state<number | null>(null);
  let sectionApplyStatus = $state("");
  let sectionApplyTimer: number | null = null;
  let animationPreviewRevision = $state(0);
  const PANEL_LIMITS = { libraryMin: 220, libraryMax: 520, inspectorMin: 280, inspectorMax: 620 };
  let libraryWidth = $state(300);
  let inspectorWidth = $state(360);
  let panelResize: { kind: "library" | "inspector"; startX: number; startWidth: number } | null = null;
  type EditorTabId = "about" | "colors" | "fonts" | "layers" | "instructions";
  const editorTabs: Array<{ id: EditorTabId; icon: string; label: string; hint: string }> = [
    { id: "about", icon: "🏷️", label: "Название", hint: "Название, описание и фон выбранного экрана" },
    { id: "colors", icon: "🎨", label: "Цвет", hint: "Цвета, размеры, скругление и тень" },
    { id: "fonts", icon: "🔤", label: "Шрифты", hint: "Шрифты и роли текста" },
    { id: "layers", icon: "🗂️", label: "Слои экрана", hint: "Порядок слоёв как кальки: низ → верх" },
    { id: "instructions", icon: "❔", label: "Инструкция", hint: "Основные действия редактора" }
  ];
  let editorTab = $state<EditorTabId>("about");


  async function persistThemes(next: VisualTheme[]): Promise<boolean> {
    try { await writeSavedThemesWithAssets(next); return true; }
    catch (error) {
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      errorDialog("Не удалось сохранить визуальную тему", `Не удалось сохранить тему или её фоновые ресурсы. GIF и большие фоновые изображения теперь хранятся отдельно от локальной библиотеки; проверьте, что браузер разрешает IndexedDB и не работает в приватном режиме. Техническая причина: ${reason}`);
      console.error("Не удалось сохранить библиотеку визуальных тем", error);
      return false;
    }
  }
  function persistFonts(next: ThemeFont[]): boolean {
    try { writeSavedFonts(next); return true; }
    catch (error) {
      errorDialog("Не удалось сохранить шрифты", "В браузере закончилось место для локальных данных. Экспортируйте нужные темы и удалите неиспользуемые шрифты или уменьшите их размер.");
      console.error("Не удалось сохранить библиотеку шрифтов", error);
      return false;
    }
  }
  async function persistFavorites(next: VisualTheme[]): Promise<boolean> {
    try { await writeFavoriteThemesWithAssets(next); return true; }
    catch (error) {
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      errorDialog("Не удалось сохранить избранное", `Не удалось сохранить тему или её изображения в IndexedDB. Проверьте доступность локального хранилища браузера. Причина: ${reason}`);
      console.error("Не удалось сохранить избранные темы", error);
      return false;
    }
  }

  // Fonts of the theme being edited are installed as soon as they change (this used to need the "Применить" button).
  $effect(() => { installThemeFont(editing); });

  async function applyEditorSection(section: EditorTabId) {
    sectionApplyStatus = "";
    installThemeFont(editing);
    if (section === "fonts" && typeof document !== "undefined" && document.fonts) {
      const roleFonts = fontRoles.map((role) => editing.fonts?.[role.id] ?? editing.font).filter((font): font is ThemeFont => Boolean(font?.dataUrl));
      const uniqueFonts = [...new Map(roleFonts.map((font) => [font.id, font])).values()];
      const results = await Promise.all(uniqueFonts.map(async (font) => {
        const family = `"klark-theme-font-${font.id}"`;
        try {
          await document.fonts.load(`16px ${family}`, "Аа Бб Вв Ёё 0123");
          return document.fonts.check(`16px ${family}`, "Аа Бб Вв Ёё 0123");
        } catch { return false; }
      }));
      const failed = uniqueFonts.filter((_, index) => !results[index]);
      sectionApplyStatus = failed.length
        ? `Не удалось загрузить: ${failed.map((font) => font.name).join(", ")}. Проверьте, что файл содержит кириллицу и не повреждён.`
        : "Шрифты применены к макету справа. Проверьте заголовок, вопрос и варианты ответа.";
    } else {
      sectionApplyStatus = section === "layers"
        ? "Порядок и видимость слоёв обновлены в макете справа."
        : "Изменения применены к макету справа. Они сохранятся в теме после нажатия «Сохранить тему».";
    }
    animationPreviewRevision += 1;
    if (sectionApplyTimer !== null) window.clearTimeout(sectionApplyTimer);
    sectionApplyTimer = window.setTimeout(() => { sectionApplyStatus = ""; sectionApplyTimer = null; }, 7000);
  }

  function loadPanelWidths() {
    try {
      const raw = JSON.parse(localStorage.getItem(PANEL_LAYOUT_KEY) || "{}");
      if (Number.isFinite(raw.libraryWidth)) libraryWidth = clamp(Number(raw.libraryWidth), PANEL_LIMITS.libraryMin, PANEL_LIMITS.libraryMax);
      if (Number.isFinite(raw.inspectorWidth)) inspectorWidth = clamp(Number(raw.inspectorWidth), PANEL_LIMITS.inspectorMin, PANEL_LIMITS.inspectorMax);
    } catch {}
  }
  function savePanelWidths() {
    try { localStorage.setItem(PANEL_LAYOUT_KEY, JSON.stringify({ libraryWidth, inspectorWidth })); } catch {}
  }
  function beginPanelResize(event: PointerEvent, kind: "library" | "inspector") {
    if (window.innerWidth < 900) return;
    panelResize = { kind, startX: event.clientX, startWidth: kind === "library" ? libraryWidth : inspectorWidth };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }
  function updatePanelResize(event: PointerEvent) {
    const resize = panelResize;
    if (!resize) return;
    const delta = event.clientX - resize.startX;
    if (resize.kind === "library") {
      libraryWidth = clamp(resize.startWidth + delta, PANEL_LIMITS.libraryMin, PANEL_LIMITS.libraryMax);
    } else {
      inspectorWidth = clamp(resize.startWidth - delta, PANEL_LIMITS.inspectorMin, PANEL_LIMITS.inspectorMax);
    }
  }
  function finishPanelResize() {
    if (!panelResize) return;
    panelResize = null;
    savePanelWidths();
  }
  let gamePacksFileName = $state("");
  let visualMusic: HTMLAudioElement | undefined = $state();
  let gameVolume = $state(1);
  function applyGameVolume(value: number) {
    gameVolume = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1));
    if (visualMusic) visualMusic.volume = 0.32 * gameVolume;
  }
  function startVisualMusic() {
    if (!visualMusic) return;
    visualMusic.volume = 0.32 * gameVolume;
    void visualMusic.play().catch(() => {});
  }
  function handleGameVolumeChanged(event: Event) {
    const value = (event as CustomEvent<number>).detail;
    applyGameVolume(Number(value));
  }
  function handleStorage(event: StorageEvent) {
    if (event.key !== "klark-quizmaster-game-volume" || event.newValue == null) return;
    applyGameVolume(Number(event.newValue));
  }
  onMount(() => {
    // A record of the real arrangement of the panels: if they ever jump, the error log shows why.
    const probe = setTimeout(() => {
      const box = (selector: string) => { const r = document.querySelector(selector)?.getBoundingClientRect(); return r ? `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}` : "нет"; };
      const layout = document.querySelector(".layout");
      recordInfo("Визуал: раскладка панелей", { window: `${innerWidth}x${innerHeight}`, dpr: devicePixelRatio, columns: layout ? getComputedStyle(layout).gridTemplateColumns : "", library: box(".library"), workspace: box(".workspace") });
    }, 800);
    onDestroy(() => clearTimeout(probe));
    // Сетка, привязка и направляющие выключены при каждом открытии редактора.
    gridEnabled = false; snapEnabled = false; guidesEnabled = false;
    void hydrateThemeAssetsList(readSavedThemes()).then((items) => { saved = items; }).catch((error) => console.warn("Не удалось восстановить фоновые ресурсы визуальных тем", error));
    void hydrateThemeAssetsList(readFavoriteThemes()).then(async (items) => {
      favorites = items;
      // Migrate old favorites with inline large images out of localStorage.
      await writeFavoriteThemesWithAssets(items);
    }).catch((error) => console.warn("Не удалось восстановить фоновые ресурсы избранных тем", error));
    loadPanelWidths();
    const savedVolume = Number(localStorage.getItem("klark-quizmaster-game-volume"));
    if (Number.isFinite(savedVolume)) applyGameVolume(savedVolume);
    startVisualMusic();
    window.addEventListener("pointerdown", startVisualMusic);
    window.addEventListener("klark-game-volume-changed", handleGameVolumeChanged);
    window.addEventListener("storage", handleStorage);
    window.addEventListener("pointermove", updatePanelResize);
    window.addEventListener("pointerup", finishPanelResize);
    window.addEventListener("pointercancel", finishPanelResize);
    window.addEventListener("pointermove", updateKeyframeDrag);
    window.addEventListener("pointerup", finishKeyframeDrag);
    window.addEventListener("pointercancel", finishKeyframeDrag);
  });
  onDestroy(() => {
    stopTimeline();
    window.removeEventListener("pointerdown", startVisualMusic);
    window.removeEventListener("klark-game-volume-changed", handleGameVolumeChanged);
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener("pointermove", updatePanelResize);
    window.removeEventListener("pointerup", finishPanelResize);
    window.removeEventListener("pointercancel", finishPanelResize);
    window.removeEventListener("pointermove", updateKeyframeDrag);
    window.removeEventListener("pointerup", finishKeyframeDrag);
    window.removeEventListener("pointercancel", finishKeyframeDrag);
    if (sectionApplyTimer !== null) window.clearTimeout(sectionApplyTimer);
  });

  $effect(() => { installThemeFont(editing); });

  function cloneForHistory(theme: VisualTheme): VisualTheme { return JSON.parse(JSON.stringify(theme)); }
  function pushHistory() { history = [...history.slice(-39), cloneForHistory(editing)]; future = []; }
  function undo() { if (!history.length) return; const previous = history[history.length - 1]; future = [cloneForHistory(editing), ...future.slice(0, 39)]; history = history.slice(0, -1); editing = normalizeTheme(previous); selectedDecorationId = selectedDecorationId; }
  function redo() { if (!future.length) return; const next = future[0]; history = [...history.slice(-39), cloneForHistory(editing)]; future = future.slice(1); editing = normalizeTheme(next); }
  function clamp(n: number, min: number, max: number) { return Math.max(min, Math.min(max, n)); }
  function snapValue(value: number, step = 5) { return snapEnabled ? Math.round(value / step) * step : value; }
  function screenForPointer(target: HTMLElement) { return target.closest(".visual-editor-canvas") as HTMLElement | null; }

  function guideStorageKey(theme: VisualTheme = editing, kind: string = screenKind) { return `${themeResourceKey(theme)}::${kind}`; }
  function readGuides() {
    try { const raw = JSON.parse(localStorage.getItem(GUIDE_LIBRARY_KEY) || "{}"); return Array.isArray(raw[guideStorageKey()]) ? raw[guideStorageKey()] : []; }
    catch { return []; }
  }
  function writeGuides(next: EditorGuide[]) {
    try { const raw = JSON.parse(localStorage.getItem(GUIDE_LIBRARY_KEY) || "{}"); raw[guideStorageKey()] = next; localStorage.setItem(GUIDE_LIBRARY_KEY, JSON.stringify(raw)); } catch {}
  }
  function loadGuides() {
    const stored = readGuides();
    guides = stored.length ? stored : [
      { id: createThemeId(), orientation: "vertical", position: 50 },
      { id: createThemeId(), orientation: "horizontal", position: 50 }
    ];
    selectedGuideId = null;
  }
  function addGuide(orientation: EditorGuide["orientation"]) {
    const item: EditorGuide = { id: createThemeId(), orientation, position: 50 };
    guides = [...guides, item]; selectedGuideId = item.id; writeGuides(guides);
  }
  function removeGuide() {
    if (!selectedGuideId) return; guides = guides.filter((guide) => guide.id !== selectedGuideId); selectedGuideId = guides[0]?.id ?? null; writeGuides(guides);
  }
  function beginGuideEdit(event: PointerEvent, guide: EditorGuide) {
    if (!customMode || !guidesEnabled) return;
    const canvas = screenForPointer(event.currentTarget as HTMLElement); if (!canvas) return;
    const rect = canvas.getBoundingClientRect(); selectedGuideId = guide.id;
    guideEdit = { id: guide.id, orientation: guide.orientation, startX: event.clientX, startY: event.clientY, startPosition: guide.position, width: rect.width, height: rect.height };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId); event.preventDefault(); event.stopPropagation();
  }
  function updateGuidePosition(event: PointerEvent) {
    const edit = guideEdit; if (!edit) return;
    const delta = edit.orientation === "vertical" ? (event.clientX - edit.startX) / edit.width * 100 : (event.clientY - edit.startY) / edit.height * 100;
    const position = clamp(edit.startPosition + delta, 0, 100);
    guides = guides.map((guide) => guide.id === edit.id ? { ...guide, position: snapEnabled ? snapValue(position, 1) : position } : guide);
  }

  function beginPointerEdit(event: PointerEvent, mode: "move" | "resize" | "rotate", handle?: string, decoration?: ThemeDecoration) {
    if (!customMode) return;
    const d = decoration ?? selectedDecoration(); if (!d) return;
    // Всегда синхронизируем выделение с объектом, по которому нажали.
    // Это предотвращает ситуацию, когда после изменения параметра в панели
    // drag продолжает работать со старым selectedDecorationId.
    selectedDecorationId = d.id;
    selectedLayerId = `deco-${d.id}`;
    animationTargetId = `deco-${d.id}`;
    const canvas = screenForPointer(event.currentTarget as HTMLElement); if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    // Берём именно фактически отображаемое состояние объекта. Это важно,
    // если перед перетаскиванием пользователь уже менял параметр или
    // находится не на нулевом кадре анимации. Объект не должен
    // "прыгать" в исходную позицию после любой операции с панелью.
    const start = {
      ...d,
      x: animatedValue(d, "x", d.x),
      y: animatedValue(d, "y", d.y),
      width: animatedValue(d, "width", d.width),
      height: animatedValue(d, "height", d.height),
      opacity: animatedValue(d, "opacity", d.opacity),
      rotation: animatedValue(d, "rotation", d.rotation)
    };
    const centerX = rect.left + rect.width * start.x / 100;
    const centerY = rect.top + rect.height * start.y / 100;
    pushHistory();
    pointerEdit = { mode, handle, startX: event.clientX, startY: event.clientY, start, previewW: rect.width, previewH: rect.height, centerX, centerY, startAngle: Math.atan2(event.clientY - centerY, event.clientX - centerX) * 180 / Math.PI };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    event.preventDefault(); event.stopPropagation();
  }

  function updateDraggedDecoration(patch: Partial<ThemeDecoration>) {
    // Если у параметра уже есть анимация, редактируем её в текущей точке
    // времени (при необходимости создаём ключ). Иначе меняем обычное
    // значение объекта. Благодаря этому перетаскивание продолжает работать
    // и после настройки ключевых кадров/ползунков.
    for (const [property, value] of Object.entries(patch)) {
      const key = property as ThemeAnimatableProperty;
      const decoration = selectedDecoration();
      if (timelineTimeMs > 0 || decoration?.keyframes?.[key]?.length) updateAnimatedTarget(key, Number(value));
      else updateDecoration({ [property]: value } as Partial<ThemeDecoration>);
    }
  }

  function handlePointerMove(event: PointerEvent) {
    if (guideEdit) { updateGuidePosition(event); return; }
    const edit = pointerEdit; if (!edit) return;
    const dx = event.clientX - edit.startX;
    const dy = event.clientY - edit.startY;
    if (edit.mode === "move") {
      let x = edit.start.x + dx / edit.previewW * 100;
      let y = edit.start.y + dy / edit.previewH * 100;
      if (guidesEnabled) { if (Math.abs(x - 50) < 1.8) x = 50; if (Math.abs(y - 50) < 1.8) y = 50; }
      updateDraggedDecoration({ x: clamp(snapValue(x), -100, 200), y: clamp(snapValue(y), -100, 200) });
      return;
    }
    if (edit.mode === "rotate") {
      const angle = Math.atan2(event.clientY - edit.centerY, event.clientX - edit.centerX) * 180 / Math.PI;
      let rotation = edit.start.rotation + angle - (edit.startAngle ?? 0);
      if (event.shiftKey) rotation = Math.round(rotation / 15) * 15;
      updateDraggedDecoration({ rotation: Math.round(rotation * 10) / 10 });
      return;
    }
    const h = edit.handle ?? "se";
    let width = edit.start.width; let height = edit.start.height;
    let x = edit.start.x; let y = edit.start.y;
    const dxPct = dx / edit.previewW * 100; const dyPct = dy / edit.previewH * 100;
    if (h.includes("e")) { width = edit.start.width + dxPct; x = edit.start.x + dxPct / 2; }
    if (h.includes("w")) { width = edit.start.width - dxPct; x = edit.start.x + dxPct / 2; }
    if (h.includes("s")) { height = edit.start.height + dyPct; y = edit.start.y + dyPct / 2; }
    if (h.includes("n")) { height = edit.start.height - dyPct; y = edit.start.y + dyPct / 2; }
    if (event.shiftKey) {
      const ratio = edit.start.width / Math.max(.1, edit.start.height);
      if (Math.abs(dxPct) >= Math.abs(dyPct)) {
        height = Math.max(1, width / ratio); y = h.includes("n") ? edit.start.y + (edit.start.height - height) / 2 : edit.start.y + (height - edit.start.height) / 2;
      } else {
        width = Math.max(1, height * ratio); x = h.includes("w") ? edit.start.x + (edit.start.width - width) / 2 : edit.start.x + (width - edit.start.width) / 2;
      }
    }
    updateDraggedDecoration({ x: clamp(snapValue(x, 1), -100, 200), y: clamp(snapValue(y, 1), -100, 200), width: clamp(snapValue(width, 1), 1, 100), height: clamp(snapValue(height, 1), 1, 100) });
  }

  function endPointerEdit() { if (guideEdit) writeGuides(guides); guideEdit = null; pointerEdit = null; }

  function handleEditorKeydown(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;
    const typing = !!target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !typing) { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y" && !typing) { event.preventDefault(); redo(); }
    else if ((event.key === "Delete" || event.key === "Backspace") && !typing && selectedGuideId) { event.preventDefault(); removeGuide(); }
    else if ((event.key === "Delete" || event.key === "Backspace") && !typing && selectedDecoration()) { event.preventDefault(); pushHistory(); removeDecoration(); }
    else if (event.key === "Escape") pointerEdit = null;
  }

  $effect(() => {
    window.addEventListener("keydown", handleEditorKeydown);
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", endPointerEdit);
    return () => { window.removeEventListener("keydown", handleEditorKeydown); window.removeEventListener("pointermove", handlePointerMove); window.removeEventListener("pointerup", endPointerEdit); };
  });

  async function selectTheme(theme: VisualTheme) {
    selectedId = theme.id;
    const hydratedTheme = await hydrateThemeAssets(theme);
    if (selectedId !== theme.id) return;
    editing = normalizeTheme({ ...hydratedTheme });
    objectChangesSavedAt = null;
    customMode = false;
    selectedDecorationId = editing.screens?.[screenKind as ThemeScreenKind]?.decorations?.[0]?.id ?? null;
    loadGuides();
  }

  function editorDraftKey(theme: VisualTheme) { return `${EDITOR_DRAFT_PREFIX}${themeResourceKey(theme)}`; }
  function hasCustomKeys(target: ThemeDecoration | ThemeLayer | null): boolean {
    return Boolean(target && Object.values(target.keyframes ?? {}).some((keys) => Array.isArray(keys) && keys.length > 0));
  }
  function currentAnimationDurationMs(): number {
    const targets: Array<ThemeDecoration | ThemeLayer> = [...currentDecorations(), ...currentLayers().filter((layer) => layer.kind !== "user")];
    const keyTimes = targets.flatMap((target) => Object.values(target.keyframes ?? {}).flat().map((key: any) => Number(key?.time_ms) || 0));
    return Math.max(1000, 10000, ...keyTimes);
  }
  function hasAnyCurrentAnimation(): boolean {
    return [...currentDecorations(), ...currentLayers().filter((layer) => layer.kind !== "user")].some((target) => hasCustomKeys(target));
  }

  function saveObjectChanges() {
    // Промежуточное сохранение не должно создавать новые id объектов. cloneTheme()
    // предназначен для создания копии темы и намеренно меняет id декораций.
    // Здесь сохраняем тот же объект, чтобы animationTargetId не потерял связь.
    const snapshot = normalizeTheme(JSON.parse(JSON.stringify(editing)));
    try { sessionStorage.setItem(editorDraftKey(snapshot), JSON.stringify(snapshot)); } catch {}
    // Применяем отдельный снимок темы к редактору. Это важно для предпросмотра:
    // при включённой «Анимации» экран должен немедленно использовать именно
    // сохранённые значения/ключи объекта, а не старую ссылку на объект.
    editing = snapshot;
    objectChangesSavedAt = Date.now();
    animationPreviewRevision += 1;
    // Таймлайн относится ко всему текущему экрану, а не только к выбранному
    // объекту. Поэтому после сохранения одного объекта остальные анимированные
    // объекты продолжают проигрываться одновременно.
    timelineDurationMs = Math.max(timelineDurationMs, currentAnimationDurationMs());
    timelineTimeMs = clamp(timelineTimeMs, 0, timelineDurationMs);
    // Принудительно обновляем реактивное состояние предпросмотра, не выключая
    // режим «Анимация». Текущий кадр таймлайна при этом сохраняется.
    showAnimation = Boolean(showAnimation);
    if (showAnimation && hasAnyCurrentAnimation() && !timelinePlaying) toggleTimeline();
  }
  function clearEditorDraft(theme: VisualTheme = editing) { try { sessionStorage.removeItem(editorDraftKey(theme)); } catch {} }

  function cancelVisualEditor() {
    // При отмене возвращаем именно сохранённую версию темы, а не рабочую копию
    // редактора. Для новой несохранённой темы возвращаем первую встроенную тему.
    const savedVersion = saved.find((theme) => theme.id === editing.id || (editing.resource_meta?.resource_id && theme.resource_meta?.resource_id === editing.resource_meta.resource_id));
    const fallback = builtins.find((theme) => theme.id === editing.id) ?? builtins[0];
    selectTheme(savedVersion ?? fallback);
    clearEditorDraft(editing);
  }

  function enterVisualEditor(theme: VisualTheme) {
    // Встроенные темы неизменяемы даже в режиме разработчика. Для редактирования
    // нужно сначала создать отдельную копию с новым ID и собственным авторством.
    if (builtins.some((item) => item.id === theme.id)) return;
    // Редактор должен работать с копией данных, но НЕ с новым идентификатором.
    // Раньше cloneTheme() выдавал новый id при каждом входе в редактор. В итоге
    // после сохранения изменённая тема считалась новой, а при выходе редактор
    // мог оставить выбранным объект, которого нет в «Моих темах».
    const copy = cloneTheme(theme, { preserveIds: true });
    try {
      const raw = sessionStorage.getItem(editorDraftKey(theme));
      if (raw) {
        const draft = JSON.parse(raw);
        if (draft?.id === theme.id) Object.assign(copy, normalizeTheme(draft));
      }
    } catch {}
    editing = normalizeTheme(copy);
    objectChangesSavedAt = null;
    selectedId = copy.id;
    customMode = true;
    animationTargetId = null;
    stopTimeline();
    selectedDecorationId = copy.screens?.[screenKind as ThemeScreenKind]?.decorations?.[0]?.id ?? null;
    selectedLayerId = copy.screens?.[screenKind as ThemeScreenKind]?.decorations?.[0]?.id ? `deco-${copy.screens?.[screenKind as ThemeScreenKind]?.decorations?.[0]?.id}` : null;
    loadGuides();
  }

  // Only themes of "Мои темы" can be edited. Built-in, favourite and foreign themes are copied there first.
  function isMine(theme: VisualTheme): boolean { return saved.some((item) => item.id === theme.id); }

  // v1.5: a theme from a game or from a file first goes to "Избранное" (it is the only place the visual packs of a game can be
  // added to). From there "Добавить в «Мои темы»" asks for the password (second name) of the theme. A theme whose author
  // set no password is open: it is added at once and no window appears.
  async function addToMyThemes(theme: VisualTheme) {
    if (isMine(theme)) return;
    if (isProtectedForeign(theme.resource_meta, developerAccess)) {
      authMode = "use"; authAction = "add"; authVisible = true; authError = ""; pendingTheme = theme;
      return;
    }
    await moveThemeToMyThemes(theme);
  }

  async function moveThemeToMyThemes(theme: VisualTheme): Promise<boolean> {
    try {
      if (theme.resource_meta) rememberOwnedResource(theme.resource_meta);
      const added = normalizeTheme(cloneTheme(theme, { preserveIds: true }));
      const key = themeResourceKey(added);
      const nextFavorites = favorites.filter((item) => themeResourceKey(item) !== key);
      if (!await persistFavorites(nextFavorites)) return false;
      favorites = nextFavorites;
      const nextSaved = [...saved.filter((item) => item.id !== added.id && themeResourceKey(item) !== key), added];
      if (!(await persistThemes(nextSaved))) return false;
      saved = nextSaved;
      await selectTheme(added);
      sectionApplyStatus = "Тема добавлена в «Мои темы».";
      return true;
    } catch (error) {
      errorDialog("Не удалось добавить тему", error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  function copyBuiltinTheme(theme: VisualTheme) {
    if (!builtins.some((item) => item.id === theme.id)) return;
    // Копия получает новый ID темы и пользовательских объектов, а исходная
    // встроенная тема остаётся нетронутой. Авторские данные будут запрошены
    // при первом сохранении копии.
    const copy = normalizeTheme({ ...cloneTheme(theme), name: `${theme.name} — копия`, resource_meta: undefined });
    enterVisualEditor(copy);
  }

  function editTheme(theme: VisualTheme) {
    if (builtins.some((item) => item.id === theme.id)) {
      copyBuiltinTheme(theme);
      return;
    }
    if (isProtectedForeign(theme.resource_meta, developerAccess)) {
      authMode = "use"; authAction = "edit"; authVisible = true; authError = ""; pendingTheme = theme;
      return;
    }
    enterVisualEditor(theme);
  }

  function newTheme() {
    objectChangesSavedAt = null;
    editing = normalizeTheme({ ...builtins[0], id: createThemeId(), name: "Моя тема", game: get(gameKind) === "melody" ? "melody" : undefined, description: "", background: "linear-gradient(135deg,#202020,#503080)", accent: "#b76cff", font: null, fonts: {}, decorations: [] });
    customMode = true;
    selectedId = editing.id;
    selectedDecorationId = null;
    selectedLayerId = null;
    guides = []; selectedGuideId = null;
    loadGuides();
  }

  function setScreenKind(kind: string) {
    screenKind = kind;
    selectedDecorationId = editing.screens?.[kind as ThemeScreenKind]?.decorations?.[0]?.id ?? null;
    const firstDecoration = editing.screens?.[kind as ThemeScreenKind]?.decorations?.[0];
    selectedLayerId = firstDecoration ? `deco-${firstDecoration.id}` : null;
    timelineDurationMs = Math.max(1000, currentAnimationDurationMs());
    timelineTimeMs = clamp(timelineTimeMs, 0, timelineDurationMs);
    if (showAnimation && hasAnyCurrentAnimation() && !timelinePlaying) toggleTimeline();
    loadGuides();
  }

  function currentScreen() { return editing.screens?.[screenKind as ThemeScreenKind] ?? null; }
  function currentDecorations() { return currentScreen()?.decorations ?? []; }
  function currentLayers(): ThemeLayer[] {
    const screen = currentScreen(); if (!screen) return [];
    const system = (screen.layers ?? defaultSystemLayers(screenKind as ThemeScreenKind)).filter((l) => l.kind !== "user");
    const user = currentDecorations().map((d) => ({ id: `deco-${d.id}`, name: d.name, kind: "user" as const, role: "decoration", lockedDelete: false, lockedMove: false, visible: true, x: d.x, y: d.y, width: d.width, height: d.height, opacity: d.opacity, rotation: d.rotation, zIndex: d.zIndex, keyframes: d.keyframes }));
    return [...system, ...user].sort((a, b) => a.zIndex - b.zIndex);
  }
  function layerForId(id: string | null): ThemeLayer | null { return id ? currentLayers().find((l) => l.id === id) ?? null : null; }
  function targetDecoration(): ThemeDecoration | null { if (!animationTargetId?.startsWith("deco-")) return null; return currentDecorations().find((d) => `deco-${d.id}` === animationTargetId) ?? null; }
  function targetLayer(): ThemeLayer | null { if (!animationTargetId || animationTargetId.startsWith("deco-")) return null; return layerForId(animationTargetId); }
  function animationTarget(): ThemeDecoration | ThemeLayer | null { return targetDecoration() ?? targetLayer(); }
  const selectedLayerForEditor = $derived(layerForId(selectedLayerId));
  function easingValue(name: ThemeEasing, t: number) { const x=clamp(t,0,1); if(name==="linear") return x; if(name==="ease-in") return x*x; if(name==="ease-out") return 1-(1-x)*(1-x); return x<.5?2*x*x:1-Math.pow(-2*x+2,2)/2; }
  function animationTiming(smoothness: number) {
    const s = clamp(Number(smoothness) || 0, 0, 100) / 100;
    const c1 = 0.5 - 0.45 * s;
    const c2 = 0.5 + 0.45 * s;
    return `cubic-bezier(${c1.toFixed(3)},0.15,${c2.toFixed(3)},0.85)`;
  }
  function animationPropertiesForTarget(target: ThemeDecoration | ThemeLayer | null) {
    return target && "animation" in target ? [...animatableProperties, ...decorationAnimationProperties] : animatableProperties;
  }
  function animationSmoothness(target: ThemeDecoration | ThemeLayer | null, time=timelineTimeMs) {
    if (!target || !("animation" in target)) return 50;
    const keys = target.keyframes?.smoothness ?? [];
    if (!keys.length) return Number((target as ThemeDecoration).smoothness ?? 50);
    return animatedValue(target, "smoothness", Number((target as ThemeDecoration).smoothness ?? 50), time);
  }
  function animatedValue(target: ThemeDecoration | ThemeLayer | null, property: ThemeAnimatableProperty, fallback: number, time=timelineTimeMs) {
    const keys=target?.keyframes?.[property]??[];
    if(!keys.length)return fallback;
    // До первого ключа сохраняем обычное (базовое) состояние объекта.
    // Благодаря этому ключ, поставленный например на 4-й секунде, не
    // переносит объект на это состояние уже на нулевом кадре.
    if(time<keys[0].time_ms)return fallback;
    if(time===keys[0].time_ms)return keys[0].value;
    const last=keys[keys.length-1];
    if(time>=last.time_ms)return last.value;
    for(let i=1;i<keys.length;i++){
      const a=keys[i-1],b=keys[i];
      if(time<=b.time_ms){
        const t=(time-a.time_ms)/Math.max(1,b.time_ms-a.time_ms);
        const easing=b.easing??"ease-in-out";
        if(property === "smoothness") return a.value+(b.value-a.value)*easingValue(easing,t);
        const smooth=clamp(animationSmoothness(target,time)/100,0,1);
        const eased=easingValue(easing,t);
        const blended=t+(eased-t)*smooth;
        return a.value+(b.value-a.value)*blended;
      }
    }
    return fallback;
  }
  function propertyValue(target: ThemeDecoration | ThemeLayer, property: ThemeAnimatableProperty) { return animatedValue(target,property,Number((target as any)[property] ?? 0)); }
  function hasKey(target: ThemeDecoration | ThemeLayer, property: ThemeAnimatableProperty) { return Boolean(target.keyframes?.[property]?.some((key)=>key.time_ms===timelineTimeMs)); }
  function applyAnimationPatch(target: ThemeDecoration | ThemeLayer, patch: any) { if(targetDecoration()) updateScreen({decorations:currentDecorations().map((d)=>d.id===target.id?{...d,...patch}:d)}); else { const screen=currentScreen(); if(!screen)return; const layers=(screen.layers??defaultSystemLayers(screenKind as ThemeScreenKind)).map((l)=>l.id===target.id?{...l,...patch}:l); updateScreen({layers}); } }
  function setKeyframe(property: ThemeAnimatableProperty) {
    const target=animationTarget(); if(!target)return;
    const map={...(target.keyframes??{})};
    const keys=[...(map[property]??[])];
    // Запекаем именно текущее визуальное значение на таймлайне, а не базовое
    // значение объекта. Иначе при создании ключа на 4-й секунде объект
    // мог мгновенно вернуться в положение нулевого кадра.
    const fallback = Number((target as any)[property] ?? 0);
    const value=Number(propertyValue(target,property) ?? fallback);
    const i=keys.findIndex((k)=>k.time_ms===timelineTimeMs);
    const key:ThemeKeyframe={time_ms:timelineTimeMs,value,easing:"ease-in-out"};
    if(i>=0)keys[i]=key; else keys.push(key);
    keys.sort((a,b)=>a.time_ms-b.time_ms); map[property]=keys;
    applyAnimationPatch(target,{keyframes:map});
    timelineDurationMs=Math.max(timelineDurationMs,timelineTimeMs,1000);
  }
  function deleteKeyframe(property: ThemeAnimatableProperty) { const target=animationTarget(); if(!target)return; const map={...(target.keyframes??{})}; const keys=(map[property]??[]).filter((k)=>k.time_ms!==timelineTimeMs); if(keys.length)map[property]=keys; else delete map[property]; applyAnimationPatch(target,{keyframes:Object.keys(map).length?map:undefined}); }
  function updateAnimatedTarget(property: ThemeAnimatableProperty,value:number) {
    const target=animationTarget(); if(!target)return;
    const keys=target.keyframes?.[property]??[];
    if(keys.length){
      const map={...(target.keyframes??{})};
      const i=keys.findIndex((k)=>k.time_ms===timelineTimeMs);
      map[property]=i>=0?keys.map((k,n)=>n===i?{...k,value}:k):[...keys,{time_ms:timelineTimeMs,value,easing:"ease-in-out"}].sort((a,b)=>a.time_ms-b.time_ms);
      applyAnimationPatch(target,{keyframes:map});
    } else if (timelineTimeMs > 0) {
      // Работаем как в монтажном редакторе: изменение параметра не в нулевой
      // точке сразу создаёт ключ, а исходное состояние объекта остаётся на 0 с.
      const map={...(target.keyframes??{})};
      map[property]=[{time_ms:timelineTimeMs,value,easing:"ease-in-out"}];
      applyAnimationPatch(target,{keyframes:map});
      timelineDurationMs=Math.max(timelineDurationMs,timelineTimeMs,1000);
    } else {
      applyAnimationPatch(target,{[property]:value});
    }
  }
  function keyTimes(target: ThemeDecoration | ThemeLayer | null) {
    if (!target) return [];
    return [...new Set(Object.values(target.keyframes ?? {}).flat().map((key) => Number(key?.time_ms)).filter(Number.isFinite))].sort((a,b)=>a-b);
  }
  function jumpToPreviousKey() {
    const times=keyTimes(animationTarget());
    const previous=[...times].reverse().find((time)=>time < timelineTimeMs - 0.5);
    if (previous !== undefined) setTimelineTime(previous);
  }
  function jumpToNextKey() {
    const times=keyTimes(animationTarget());
    const next=times.find((time)=>time > timelineTimeMs + 0.5);
    if (next !== undefined) setTimelineTime(next);
  }
  function openAnimationEditor(layer: ThemeLayer) {
    if (!customMode) enterVisualEditor(editing);
    // Открытие/обновление панели объекта не должно сбрасывать текущую
    // позицию таймлайна. В частности, после перемещения объекта мышью
    // браузер вызывает click, который снова попадает сюда. Раньше это
    // возвращало ползунок на 0 с и визуально отменяло редактирование
    // на текущем кадре. Теперь текущий кадр сохраняется.
    const currentTime = timelineTimeMs;
    animationTargetId = layer.id;
    selectedLayerId = layer.id;
    if (layer.kind === "user") selectedDecorationId = layer.id.replace(/^deco-/, "");
    timelineDurationMs = Math.max(1000, currentAnimationDurationMs());
    timelineTimeMs = clamp(currentTime, 0, timelineDurationMs);
    contextMenu = null;
    showAnimation = true;
  }
  function stopTimeline() { timelinePlaying=false; if(timelineTimer!==null){window.clearInterval(timelineTimer);timelineTimer=null;} }
  function toggleTimeline() {
    if (timelinePlaying) { stopTimeline(); return; }
    if (!hasAnyCurrentAnimation()) return;
    timelineDurationMs = Math.max(1000, currentAnimationDurationMs());
    timelinePlaying = true;
    if (timelineTimer !== null) window.clearInterval(timelineTimer);
    timelineTimer = window.setInterval(() => {
      timelineTimeMs += 40;
      if (timelineTimeMs >= timelineDurationMs) {
        // Зацикливаем предпросмотр: переход по объектам и экранам не должен
        // останавливать уже запущенную анимацию.
        timelineTimeMs = 0;
      }
    }, 40);
  }
  function toggleAnimationPreview() {
    showAnimation = !showAnimation;
    if (showAnimation) {
      timelineDurationMs = Math.max(1000, currentAnimationDurationMs());
      if (hasAnyCurrentAnimation() && !timelinePlaying) toggleTimeline();
    } else {
      stopTimeline();
    }
  }
  function setTimelineTime(value:number) { timelineTimeMs=clamp(Number(value)||0,0,timelineDurationMs); }
  function beginKeyframeDrag(event: PointerEvent, property: ThemeAnimatableProperty, keyTime: number) {
    if (event.button !== 0) return;
    const track = event.currentTarget as HTMLElement | null;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    keyframeDrag = { property, originalTime: keyTime, trackLeft: rect.left, trackWidth: rect.width };
    timelineTimeMs = keyTime;
  }
  function updateKeyframeDrag(event: PointerEvent) {
    const drag = keyframeDrag;
    if (!drag) return;
    const target = animationTarget();
    if (!target) return;
    const raw = clamp(((event.clientX - drag.trackLeft) / drag.trackWidth) * timelineDurationMs, 0, timelineDurationMs);
    const keys = [...(target.keyframes?.[drag.property] ?? [])].sort((a,b)=>a.time_ms-b.time_ms);
    const index = keys.findIndex((key) => key.time_ms === drag.originalTime);
    if (index < 0) return;
    const previous = keys[index - 1]?.time_ms;
    const next = keys[index + 1]?.time_ms;
    const minTime = previous === undefined ? 0 : previous + 10;
    const maxTime = next === undefined ? timelineDurationMs : next - 10;
    const newTime = Math.round(clamp(raw, minTime, Math.max(minTime, maxTime)) / 10) * 10;
    if (newTime === keys[index].time_ms) {
      timelineTimeMs = newTime;
      return;
    }
    const map = { ...(target.keyframes ?? {}) };
    const moved = { ...keys[index], time_ms: newTime };
    keys[index] = moved;
    keys.sort((a,b)=>a.time_ms-b.time_ms);
    map[drag.property] = keys;
    applyAnimationPatch(target, { keyframes: map });
    timelineTimeMs = newTime;
    drag.originalTime = newTime;
    keyframeDrag = drag;
  }
  function finishKeyframeDrag() {
    keyframeDrag = null;
  }
  function selectLayer(layer: ThemeLayer) { selectedLayerId = layer.id; if (layer.kind === "user") selectedDecorationId = layer.id.replace(/^deco-/, ""); contextMenu = null; openAnimationEditor(layer); }
  function openEditorTab(tab: EditorTabId) { editorTab = tab; }
  function updateLayer(patch: Partial<ThemeLayer>) {
    const layer = layerForId(selectedLayerId); if (!layer) return;
    if (layer.kind === "user") {
      const decoration = targetDecoration();
      for (const [property, value] of Object.entries(patch)) {
        const key = property as ThemeAnimatableProperty;
        if (decoration?.keyframes?.[key]?.length) updateAnimatedTarget(key, Number(value));
        else updateDecoration({ [property]: value } as Partial<ThemeDecoration>);
      }
      return;
    }
    if (layer.lockedMove && Object.keys(patch).some((key) => ["x","y","width","height","rotation"].includes(key))) return;
    const screen = currentScreen(); if (!screen) return; const layers = (screen.layers ?? defaultSystemLayers(screenKind as ThemeScreenKind)).map((item) => item.id === layer.id ? { ...item, ...patch } : item); updateScreen({ layers });
  }
  function applyLayerStackOrder(ordered: ThemeLayer[]) {
    const screen = currentScreen();
    if (!screen) return;
    const systemIds = new Set((screen.layers ?? defaultSystemLayers(screenKind as ThemeScreenKind)).map((layer) => layer.id));
    const nextSystem = new Map((screen.layers ?? defaultSystemLayers(screenKind as ThemeScreenKind)).map((layer) => [layer.id, { ...layer }]));
    const nextDecorations = currentDecorations().map((decoration) => ({ ...decoration }));
    const decorationById = new Map(nextDecorations.map((decoration) => [`deco-${decoration.id}`, decoration]));

    ordered.forEach((layer, index) => {
      const zIndex = index + 1;
      if (layer.kind === "user" || layer.id.startsWith("deco-")) {
        const decoration = decorationById.get(layer.id);
        if (decoration) decoration.zIndex = zIndex;
      } else if (systemIds.has(layer.id)) {
        const systemLayer = nextSystem.get(layer.id);
        if (systemLayer) systemLayer.zIndex = zIndex;
      }
    });

    updateScreen({
      layers: [...nextSystem.values()],
      decorations: nextDecorations
    });
  }

  function finishLayerDrag() { layerDrag = null; }

  function beginLayerDrag(event: DragEvent, layer: ThemeLayer) {
    if (event.button !== undefined && event.button !== 0) return;
    layerDrag = { id: layer.id, overId: null, position: "after" };
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", layer.id);
    }
  }

  function overLayerDrag(event: DragEvent, target: ThemeLayer) {
    if (!layerDrag || layerDrag.id === target.id) return;
    event.preventDefault();
    const row = event.currentTarget as HTMLElement;
    const rect = row.getBoundingClientRect();
    const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
    layerDrag = { ...layerDrag, overId: target.id, position };
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  }

  function dropLayerDrag(event: DragEvent, target: ThemeLayer) {
    if (!layerDrag || layerDrag.id === target.id) { finishLayerDrag(); return; }
    event.preventDefault();
    const ordered = currentLayers().slice();
    const sourceIndex = ordered.findIndex((layer) => layer.id === layerDrag?.id);
    const targetIndex = ordered.findIndex((layer) => layer.id === target.id);
    if (sourceIndex < 0 || targetIndex < 0) { finishLayerDrag(); return; }
    const [moved] = ordered.splice(sourceIndex, 1);
    let insertIndex = ordered.findIndex((layer) => layer.id === target.id);
    if (layerDrag?.position === "after") insertIndex += 1;
    ordered.splice(Math.max(0, insertIndex), 0, moved);
    pushHistory();
    applyLayerStackOrder(ordered);
    finishLayerDrag();
  }
  function resetSystemLayers() { updateScreen({ layers: defaultSystemLayers(screenKind as ThemeScreenKind) }); const firstDecoration = currentDecorations()[0]; selectedLayerId = firstDecoration ? `deco-${firstDecoration.id}` : null; }
  function openLayerContext(event: MouseEvent, layer: ThemeLayer) { event.preventDefault(); event.stopPropagation(); selectLayer(layer); contextMenu = { x: event.clientX, y: event.clientY, layerId: layer.id }; }
  type LayerPointerEdit = { id: string; startX: number; startY: number; start: ThemeLayer; width: number; height: number };
  let layerPointerEdit = $state<LayerPointerEdit | null>(null);
  function beginLayerPointerEdit(event: PointerEvent, layer: ThemeLayer) {
    if (!customMode || layer.lockedMove) return; const canvas = (event.currentTarget as HTMLElement).closest(".visual-editor-canvas") as HTMLElement | null; const rect = canvas?.getBoundingClientRect(); if (!rect) return;
    selectLayer(layer); layerPointerEdit = { id: layer.id, startX: event.clientX, startY: event.clientY, start: { ...layer }, width: rect.width, height: rect.height }; window.addEventListener("pointermove", moveLayerPointer); window.addEventListener("pointerup", endLayerPointer);
  }
  function moveLayerPointer(event: PointerEvent) { const edit = layerPointerEdit; if (!edit) return; const dx=(event.clientX-edit.startX)/edit.width*100, dy=(event.clientY-edit.startY)/edit.height*100; updateLayer({x:clamp(edit.start.x+dx,0,100-edit.start.width),y:clamp(edit.start.y+dy,0,100-edit.start.height)}); }
  function endLayerPointer() { layerPointerEdit=null; window.removeEventListener("pointermove",moveLayerPointer); window.removeEventListener("pointerup",endLayerPointer); }

  function updateScreen(patch: Partial<ThemeScreen>) {
    const kind = screenKind as ThemeScreenKind;
    const current = currentScreen();
    if (!current) return;
    editing = normalizeTheme({ ...editing, screens: { ...(editing.screens ?? {}), [kind]: { ...current, ...patch } } });
  }

  async function uploadScreenBackground() {
    const file = await acceptUpload("image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,.png,.jpg,.jpeg,.webp,.gif,.apng,.mp4,.webm");
    if (!file) return;
    const isVideo = /^video\//i.test(file.type) || /\.(mp4|webm)$/i.test(file.name);
    const maxBytes = isVideo ? 50 * 1024 * 1024 : 20 * 1024 * 1024;
    if (file.size > maxBytes) { errorDialog("Слишком большой фон", isVideo ? "Видео-фон ограничен 50 МБ. Для плавности используйте MP4 (H.264) или WebM (VP9), без звуковой дорожки." : "Фон экрана ограничен 20 МБ."); return; }
    updateScreen({ background_image: await fileToDataUrl(file) });
  }
  function isVideoBackground(src: string | null | undefined): boolean { return !!src && /^data:video\//i.test(src); }

  function clearScreenBackground() { updateScreen({ background_image: null }); }

  let savingTheme = $state(false);
  async function saveTheme() {
    if (savingTheme) return;
    // Never overwrite a built-in theme; save a user-owned copy instead.
    if (builtins.some((theme) => theme.id === editing.id)) {
      errorDialog("Базовая тема защищена", "Встроенные темы нельзя изменять напрямую. Нажмите «Создать копию» или «Новая тема», затем сохраните пользовательскую тему.");
      return;
    }
    const currentMeta = editing.resource_meta ?? null;
    if (currentMeta && isProtectedForeign(currentMeta, developerAccess)) {
      authError = "Этот авторский пак защищён. Сначала подтвердите второе имя автора.";
      errorDialog("Нет прав на сохранение", authError);
      return;
    }
    if (!currentMeta) {
      // Keep a detached snapshot while the author dialog is open, so later edits
      // or reactive updates cannot mutate the object waiting to be saved.
      authMode = "create"; authVisible = true; authError = "";
      pendingTheme = normalizeTheme(JSON.parse(JSON.stringify({ ...editing, name: editing.name.trim() || "Моя тема" })));
      return;
    }
    savingTheme = true;
    try {
      const copy = normalizeTheme({ ...editing, name: editing.name.trim() || "Моя тема", resource_meta: bumpOwnedResource(currentMeta) });
      const resourceId = copy.resource_meta?.resource_id;
      const index = saved.findIndex((theme) => theme.id === copy.id || (resourceId && theme.resource_meta?.resource_id === resourceId));
      const nextSaved = index >= 0 ? saved.map((theme, i) => i === index ? copy : theme) : [...saved, copy];
      if (!(await persistThemes(nextSaved))) return;
      saved = nextSaved; selectedId = copy.id; editing = copy; customMode = false; clearEditorDraft(copy); objectChangesSavedAt = null;
      sectionApplyStatus = "Тема успешно сохранена.";
    } catch (error) {
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      authError = `Не удалось сохранить тему: ${reason}`;
      errorDialog("Не удалось сохранить визуальную тему", `${authError} Изменения остались в редакторе; попробуйте экспортировать тему в файл и проверьте доступность локального хранилища.`);
      console.error("Ошибка сохранения визуальной темы", error);
    } finally { savingTheme = false; }
  }

  async function submitAuth(value: { nick?: string; secondName: string }) {
    if (authMode === "use" && pendingTheme?.resource_meta) {
      if (!(await verifySecondName(pendingTheme.resource_meta, value.secondName))) { authError = authAction === "add" ? "Неверный пароль. Тема не добавлена." : "Второе имя не совпадает. Право редактирования не предоставлено."; return; }
      if (authAction === "add") {
        const theme = pendingTheme;
        authVisible = false; pendingTheme = null; authError = "";
        await moveThemeToMyThemes(theme);
        return;
      }
      rememberOwnedResource(pendingTheme.resource_meta);
      const unlocked = normalizeTheme(cloneTheme(pendingTheme, { preserveIds: true }));
      const nextFavorites = favorites.filter((t) => t.id !== unlocked.id);
      if (!await persistFavorites(nextFavorites)) return;
      favorites = nextFavorites;
      const nextSaved = [...saved.filter((t) => t.id !== unlocked.id), unlocked];
      if (!(await persistThemes(nextSaved))) return;
      saved = nextSaved;
      authVisible = false; pendingTheme = null; authError = "";
      // Второе имя подтверждено: сразу закрываем окно проверки и открываем редактор.
      enterVisualEditor(unlocked);
      return;
    }
    if (authMode === "create" && pendingTheme && value.nick) {
      savingTheme = true;
      try {
        const meta = await createResourceMeta("visual-pack", value.nick, value.secondName, pendingTheme.resource_meta ?? undefined);
        const copy = normalizeTheme({ ...pendingTheme, resource_meta: meta });
        const resourceId = copy.resource_meta?.resource_id;
        const index = saved.findIndex((theme) => theme.id === copy.id || (resourceId && theme.resource_meta?.resource_id === resourceId));
        const nextSaved = index >= 0 ? saved.map((theme, i) => i === index ? copy : theme) : [...saved, copy];
        if (!(await persistThemes(nextSaved))) return;
        saved = nextSaved; selectedId = copy.id; editing = copy; customMode = false; clearEditorDraft(copy); objectChangesSavedAt = null;
        authVisible = false; pendingTheme = null; authError = "";
        sectionApplyStatus = "Тема успешно сохранена в «Мои темы».";
      } catch (error) {
        const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        authError = `Сохранение не выполнено: ${reason}`;
        errorDialog("Не удалось сохранить визуальную тему", `${authError} Проверьте локальное хранилище и попробуйте снова. Ваши изменения остаются в редакторе.`);
        console.error("Ошибка создания авторских данных темы", error);
      } finally { savingTheme = false; }
    }
  }

  function saveBuiltIn(theme: VisualTheme) { editTheme(theme); saveTheme(); }

  async function removeSaved(theme: VisualTheme) {
    const nextSaved = saved.filter((item) => item.id !== theme.id);
    if (!(await persistThemes(nextSaved))) return;
    saved = nextSaved;
    if (selectedId === theme.id) selectTheme(builtins[0]);
  }

  async function exportPack(theme: VisualTheme) {
    if (isProtectedForeign(theme.resource_meta, developerAccess)) return;
    // Images, GIFs and fonts may be stored by reference (IndexedDB / font library); bring them back first,
    // otherwise the exported pack would miss the font and the backgrounds.
    const bytes = exportVisualPack(await prepareThemeForGame(theme));
    startDownload(`${theme.name.replace(/[^\p{L}\p{N}_-]+/gu, "_")}.klarkpack`, new Blob([bytes], { type: "application/zip" }));
  }

  // Только администратор: исходные картинки, видео и шрифты открытой темы одним архивом.
  let extracting = $state(false);
  async function exportThemeAssets() {
    if (!developerAccess || extracting) return;
    extracting = true;
    try {
      const folder = await pickQuizFolder();
      if (!folder) return;
      const { bytes, count, problems } = await buildThemeAssetsZip(await prepareThemeForGame(editing));
      if (!count && !problems.length) { errorDialog("Нечего выгружать", "В этой теме нет картинок, видео и своих шрифтов."); return; }
      const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
      const path = await saveLocalFile(new Blob([bytes as BlobPart], { type: "application/zip" }), folder, `${editing.name} — материалы ${stamp}.zip`);
      await confirmDialog("Материалы выгружены", `Файлов темы: ${count}. Архив: ${path}${problems.length ? `. Замечаний: ${problems.length}, они перечислены в файле СОСТАВ.txt.` : ""}`);
    } catch (error) {
      errorDialog("Не удалось выгрузить материалы", error instanceof Error ? error.message : "Неизвестная ошибка");
    } finally {
      extracting = false;
    }
  }

  async function importTheme() {
    const file = await acceptUpload(".klarktheme,.klarkpack,application/json,application/zip");
    if (!file) return;
    try {
      const lower = file.name.toLowerCase();
      let imported: VisualTheme;
      if (lower.endsWith(".klarkpack") || lower.endsWith(".zip")) {
        imported = await importVisualPack(file);
      } else {
        const data = JSON.parse(await file.text());
        const raw = data?.theme;
        if (!raw?.name || !raw?.background || !raw?.accent) throw new Error("Это не файл темы Klark.QuizMaster.");
        const importedGameType = raw?.game_type ?? raw?.theme?.resource_meta?.game_type ?? CURRENT_GAME_TYPE;
        if (importedGameType !== CURRENT_GAME_TYPE) throw new Error(`Эта визуальная тема предназначена для другого типа игры: «${importedGameType}». Текущий редактор работает с «Квиз».`);
        const rawTheme = raw?.theme && typeof raw.theme === "object" ? raw.theme : raw;
        if (rawTheme?.resource_meta && !rawTheme.resource_meta.game_type) rawTheme.resource_meta.game_type = CURRENT_GAME_TYPE;
        imported = normalizeTheme({ ...builtins[0], ...rawTheme, id: rawTheme.id ?? createThemeId() });
      }
      selectTheme(imported);
    } catch (error) {
      errorDialog(errorTitle(error, "Не удалось импортировать тему"), error instanceof Error ? error.message : "Файл темы повреждён или имеет неподдерживаемый формат.");
    }
  }

  async function openGameVisualPacks() {
    const file = await acceptUpload(".quizler,application/zip");
    if (!file) return;
    try {
      const themes = await loadQuizVisualPacks(file);
      gamePacks = themes;
      gamePacksFileName = file.name;
      gamePacksVisible = true;
      if (themes.length === 0) errorDialog("В игре нет визуальных паков", "В выбранном .quizler не найдено встроенных визуальных паков.");
    } catch (error) {
      errorDialog(errorTitle(error, "Не удалось открыть визуальные паки"), error instanceof Error ? error.message : "Файл игры повреждён или имеет неподдерживаемый формат.");
    }
  }

  function previewGamePack(theme: VisualTheme) {
    selectTheme(theme);
    gamePacksVisible = false;
  }

  function pickerValue(value: string) { return /^#[0-9a-fA-F]{6}$/.test(value) ? value : "#ffffff"; }
  function updateVideoOverlay(patch: Partial<NonNullable<VisualTheme["video_overlay"]>>) {
    editing = { ...editing, video_overlay: { ...DEFAULT_VIDEO_OVERLAY_STYLE, ...(editing.video_overlay ?? {}), ...patch } };
  }

  const textShadowValue = $derived(normalizeTextShadow(editing.text_shadow));
  function setTextShadow(patch: Partial<ThemeTextShadow>) {
    editing = { ...editing, text_shadow: normalizeTextShadow({ ...normalizeTextShadow(editing.text_shadow), ...patch }) };
  }
  function applyShadowPreset(value: ThemeTextShadow) {
    editing = { ...editing, text_shadow: normalizeTextShadow(value) };
  }
  function setColor(key: "accent" | "accent_text" | "text" | "answer" | "answer_text" | "surface", value: string) { editing = { ...editing, [key]: value }; }

  function fontFormat(file: File) {
    const ext = file.name.toLowerCase().split(".").pop();
    if (ext === "woff2") return "woff2" as const;
    if (ext === "woff") return "woff" as const;
    if (ext === "otf") return "opentype" as const;
    return "truetype" as const;
  }

  async function fileToDataUrl(file: File) {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file);
    });
  }

  async function uploadFont() {
    const file = await acceptUpload(".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf");
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { errorDialog("Слишком большой файл шрифта", "Для переноса вместе с викториной размер файла шрифта ограничен 8 МБ."); return; }
    const font: ThemeFont = { id: createThemeId(), name: file.name.replace(/\.(woff2?|ttf|otf)$/i, ""), format: fontFormat(file), dataUrl: await fileToDataUrl(file) };
    // Register the font before it is selected so the preview can use it immediately.
    installThemeFont({ ...editing, fonts: { ...(editing.fonts ?? {}), [fontRole]: font } });
    const nextFonts = [...fonts, font];
    if (!persistFonts(nextFonts)) return;
    fonts = nextFonts; chooseFont(font);
  }

  function chooseFont(font: ThemeFont | null) {
    editing = normalizeTheme({ ...editing, fonts: { ...(editing.fonts ?? {}), [fontRole]: font ? { ...font } : null } });
  }

  function removeFont(font: ThemeFont) {
    const nextFonts = fonts.filter((item) => item.id !== font.id);
    if (!persistFonts(nextFonts)) return;
    fonts = nextFonts;
    const next = { ...(editing.fonts ?? {}) };
    for (const role of Object.keys(next)) if (next[role as ThemeFontRole]?.id === font.id) next[role as ThemeFontRole] = null;
    editing = normalizeTheme({ ...editing, fonts: next });
  }

  async function uploadDecoration() {
    const file = await acceptUpload("image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif");
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { errorDialog("Слишком большой файл", "Изображение или GIF ограничены 8 МБ."); return; }
    const nextZIndex = currentLayers().reduce((max, layer) => Math.max(max, Number(layer.zIndex) || 0), 0) + 1;
    const item: ThemeDecoration = { id: createThemeId(), name: file.name, src: await fileToDataUrl(file), kind: /\.gif$/i.test(file.name) ? "gif" : "image", x: 4, y: 6, width: 12, height: 12, opacity: .9, rotation: 0, zIndex: nextZIndex, animation: "none", duration_ms: 5000, delay_ms: 0, amplitude: 10, smoothness: 50, loop: true, easing: "ease-in-out" };
    updateScreen({ decorations: [...currentDecorations(), item] });
    selectedDecorationId = item.id;
  }

  function updateDecoration(patch: Partial<ThemeDecoration>) {
    const id = selectedDecorationId; if (!id) return;
    updateScreen({ decorations: currentDecorations().map((d) => d.id === id ? { ...d, ...patch } : d) });
  }

  function removeDecoration() {
    if (!selectedDecorationId) return;
    const next = currentDecorations().filter((d) => d.id !== selectedDecorationId);
    updateScreen({ decorations: next }); selectedDecorationId = next[0]?.id ?? null;
  }


  function themeResourceKey(theme: VisualTheme) { return theme.resource_meta?.resource_id || theme.id; }
  function isFavorite(theme: VisualTheme) { return favorites.some((item) => themeResourceKey(item) === themeResourceKey(theme)); }

  async function addToFavorites(theme: VisualTheme) {
    if (builtins.some((item) => item.id === theme.id)) return;
    if (saved.some((item) => themeResourceKey(item) === themeResourceKey(theme)) && !isProtectedForeign(theme.resource_meta, developerAccess)) return;
    let plainTheme: VisualTheme;
    try { plainTheme = JSON.parse(JSON.stringify(theme)) as VisualTheme; }
    catch (error) { console.error("Не удалось подготовить тему для избранного", error); errorDialog("Не удалось добавить тему в избранное", "Не удалось подготовить данные темы. Попробуйте выбрать её повторно."); return; }
    const nextFavorites = [...favorites.filter((item) => themeResourceKey(item) !== themeResourceKey(plainTheme)), cloneTheme(plainTheme, { preserveIds: true })];
    if (!await persistFavorites(nextFavorites)) return;
    favorites = await hydrateThemeAssetsList(nextFavorites);
  }

  async function removeFromFavorites(theme: VisualTheme) {
    const nextFavorites = favorites.filter((item) => themeResourceKey(item) !== themeResourceKey(theme));
    if (!await persistFavorites(nextFavorites)) return;
    favorites = nextFavorites;
  }

  function currentRoleFont() { return editing.fonts?.[fontRole] ?? editing.font ?? null; }
  function selectedDecoration() { return currentDecorations().find((d) => d.id === selectedDecorationId) ?? null; }
</script>

<audio bind:this={visualMusic} src="/media/Transcendence-chosic.com_.mp3" loop preload="auto" aria-hidden="true"></audio>
<main class="main">
  <header class="topbar"><button class="btn btn--icon" onclick={app.setHome}><Back /><span>Назад</span></button><div><h1>Создание визуала игры <HelpTooltip id="visuals-main" text="Здесь можно настроить общий цветовой стиль и шрифты пака, а фон, иконки и анимацию — отдельно для каждого экрана. Начните с готовой темы и при необходимости создайте её копию." /></h1><p>Оформление всех основных экранов, декоративных элементов и отдельных шрифтов.</p></div><div class="top-actions" data-tour="visuals-actions"><button class="btn" onclick={importTheme}>📥 Импорт темы</button><button class="btn" type="button" data-tour="visuals-guide" onclick={() => (themeGuideVisible = true)} title="Пошаговая инструкция по созданию визуальной темы">📘 Как создать тему?</button><button class="btn" onclick={openGameVisualPacks}>📦 Визуальные паки из игры</button><button class="btn" onclick={newTheme}>＋ Новая тема</button>{#if developerAccess}<button class="btn" type="button" onclick={exportThemeAssets} disabled={extracting}>{extracting ? "Выгрузка…" : "🗂 Выгрузить материалы темы"}</button>{/if}</div></header>
  <div class="layout" style={`--library-width:${libraryWidth}px;--inspector-width:${inspectorWidth}px`}>
    <aside class="library" data-tour="visuals-library">
      {#if animationTarget()}
        {@const target = animationTarget()}
        <div class="object-editor-panel">
          <div class="panel-heading">
            <div><h2>Настройки объекта и анимация</h2><p>Настройки выбранного объекта. Чтобы редактировать другой объект, просто щёлкните по нему на сцене.</p></div>
            <button class="btn" type="button" aria-label="Закрыть настройки объекта" onclick={() => { animationTargetId = null; selectedLayerId = null; stopTimeline(); }}>✕</button>
          </div>
          {#if selectedLayerForEditor}
            <div class="object-save-row">
              <button class="btn primary" type="button" onclick={saveObjectChanges}>💾 Сохранить изменения</button>
              {#if objectChangesSavedAt}<span class="object-save-status">✓ Изменения применены к текущей теме</span>{:else}<span class="object-save-status muted">Это промежуточное сохранение. «Сохранить тему» сохранит всю тему.</span>{/if}
            </div>
            <div class="object-editor-name"><b>{selectedLayerForEditor.name}</b>{selectedLayerForEditor.kind === "system" ? " · системный объект" : " · пользовательский объект"}</div>
            <div class="grid object-grid object-controls">
              <label>Позиция X, %<div class="object-slider"><input type="range" min="-100" max="200" step="0.1" value={selectedLayerForEditor.x} disabled={selectedLayerForEditor.lockedMove} oninput={(e)=>updateLayer({x:e.currentTarget.valueAsNumber})}><output>{Number(selectedLayerForEditor.x).toFixed(1)}</output></div></label>
              <label>Позиция Y, %<div class="object-slider"><input type="range" min="-100" max="200" step="0.1" value={selectedLayerForEditor.y} disabled={selectedLayerForEditor.lockedMove} oninput={(e)=>updateLayer({y:e.currentTarget.valueAsNumber})}><output>{Number(selectedLayerForEditor.y).toFixed(1)}</output></div></label>
              <label>Ширина, %<div class="object-slider"><input type="range" min="1" max="100" step="0.1" value={selectedLayerForEditor.width} disabled={selectedLayerForEditor.lockedMove} oninput={(e)=>updateLayer({width:e.currentTarget.valueAsNumber})}><output>{Number(selectedLayerForEditor.width).toFixed(1)}</output></div></label>
              <label>Высота, %<div class="object-slider"><input type="range" min="1" max="100" step="0.1" value={selectedLayerForEditor.height} disabled={selectedLayerForEditor.lockedMove} oninput={(e)=>updateLayer({height:e.currentTarget.valueAsNumber})}><output>{Number(selectedLayerForEditor.height).toFixed(1)}</output></div></label>
              <label>Прозрачность<div class="object-slider"><input type="range" min="0" max="1" step="0.01" value={selectedLayerForEditor.opacity} oninput={(e)=>updateLayer({opacity:e.currentTarget.valueAsNumber})}><output>{Math.round(Number(selectedLayerForEditor.opacity)*100)}%</output></div></label>
              <label>Поворот, °<div class="object-slider"><input type="range" min="-360" max="360" step="1" value={selectedLayerForEditor.rotation} disabled={selectedLayerForEditor.lockedMove} oninput={(e)=>updateLayer({rotation:e.currentTarget.valueAsNumber})}><output>{Math.round(Number(selectedLayerForEditor.rotation))}°</output></div></label>
            </div>
            {#if selectedLayerForEditor.kind === "user"}
              {@const selectedDeco = selectedDecoration()}
              <label class="object-flip-control"><input type="checkbox" checked={!!selectedDeco?.flipX} onchange={(e) => updateDecoration({ flipX: e.currentTarget.checked })} /> Отразить по горизонтали (зеркально)</label>
            {/if}
            <div class="panel-actions object-layer-actions">
              {#if selectedLayerForEditor.kind === "user"}<button class="btn danger" type="button" onclick={removeDecoration}>Удалить</button>{/if}
            </div>
            <div class="object-animation-section">
              <h3>Анимация</h3>
              <div class="timeline-toolbar">
                <button class="btn primary" type="button" onclick={toggleTimeline}>{timelinePlaying ? "⏸ Пауза" : "▶ Воспроизвести"}</button>
                <button class="btn timeline-key-nav" type="button" title="Предыдущий ключ" aria-label="Предыдущий ключ" onclick={jumpToPreviousKey}>◀</button>
                <button class="btn timeline-key-nav" type="button" title="Следующий ключ" aria-label="Следующий ключ" onclick={jumpToNextKey}>▶</button>
                <label>Время, с<input class="input timeline-time" type="number" min="0" max="120" step="0.1" value={(timelineTimeMs/1000).toFixed(1)} oninput={(e)=>setTimelineTime(Number(e.currentTarget.value)*1000)}></label>
                <label>Длительность, с<input class="input timeline-time" type="number" min="1" max="120" step="0.5" value={(timelineDurationMs/1000).toFixed(1)} oninput={(e)=>timelineDurationMs=Math.max(1000,Number(e.currentTarget.value)*1000)}></label>
              </div>
              <div class="timeline-range-field">
                <span class="slider-label">Позиция на таймлайне</span>
                <div class="timeline-range-row"><input class="timeline-range" type="range" min="0" max={timelineDurationMs} step="10" value={timelineTimeMs} oninput={(e)=>setTimelineTime(Number(e.currentTarget.value))}></div>
              </div>
              <div class="timeline-scale"><span>0 с</span><span>{(timelineDurationMs/2000).toFixed(1)} с</span><span>{(timelineDurationMs/1000).toFixed(1)} с</span></div>
              {#if targetDecoration()}
                {@const d = targetDecoration()}
                <div class="animation-options">
                  <div class="animation-options-title"><b>Параметры анимации</b><span>Настройки элемента теперь находятся здесь, а не в отдельном блоке декораций.</span></div>
                  <div class="animation-option-grid">
                    <label>Тип анимации<select class="input" value={d.animation} onchange={(e)=>updateDecoration({animation:e.currentTarget.value as ThemeDecoration["animation"]})}><option value="none">Нет</option><option value="float">Плавное плавание</option><option value="drift">Плавное смещение</option><option value="spin">Вращение</option><option value="pulse">Пульсация</option><option value="glow">Свечение</option><option value="breathe">Дыхание</option></select></label>
                    <label>Кривая анимации<select class="input" value={d.easing ?? "ease-in-out"} onchange={(e)=>updateDecoration({easing:e.currentTarget.value as ThemeDecoration["easing"]})}><option value="ease-in-out">Плавная</option><option value="ease">Мягкая</option><option value="linear">Равномерная</option></select></label>
                  </div>
                  <label class="switch"><input type="checkbox" checked={d.loop ?? true} onchange={(e)=>updateDecoration({loop:e.currentTarget.checked})}> Зациклить анимацию</label>
                </div>
              {/if}
              <div class="keyframe-rows">
                {#each animationPropertiesForTarget(target) as prop}
                  {@const keys=target.keyframes?.[prop.id]??[]}
                  <div class="keyframe-row object-keyframe-row">
                    <div class="keyframe-property">
                      <b>{prop.label}</b>
                      <div class="keyframe-value-slider"><input type="range" min={prop.min} max={prop.max} step={prop.step} value={propertyValue(target,prop.id)} oninput={(e)=>updateAnimatedTarget(prop.id,e.currentTarget.valueAsNumber)}><output>{prop.id === "opacity" ? `${Math.round(Number(propertyValue(target,prop.id))*100)}%` : prop.id === "rotation" ? `${Math.round(Number(propertyValue(target,prop.id)))}°` : prop.id === "duration_ms" ? `${(Number(propertyValue(target,prop.id))/1000).toFixed(2)} с` : prop.id === "delay_ms" ? `${(Number(propertyValue(target,prop.id))/1000).toFixed(2)} с` : prop.id === "smoothness" ? `${Math.round(Number(propertyValue(target,prop.id)))}%` : Number(propertyValue(target,prop.id)).toFixed(prop.step < 1 ? 1 : 0)}</output></div>
                    </div>
                    <button class:active={hasKey(target,prop.id)} class="key-btn" title="Создать/обновить ключ" onclick={()=>setKeyframe(prop.id)}>◆</button>
                    <button class="key-btn danger" disabled={!hasKey(target,prop.id)} title="Удалить ключ" onclick={()=>deleteKeyframe(prop.id)}>×</button>
                    <div class="key-track" onclick={(e)=>{const r=(e.currentTarget as HTMLElement).getBoundingClientRect();setTimelineTime(((e.clientX-r.left)/r.width)*timelineDurationMs)}}>{#each keys as key}<button class:current={key.time_ms===timelineTimeMs} class:dragging={keyframeDrag?.property===prop.id && keyframeDrag?.originalTime===key.time_ms} class="key-dot" style={`left:${(key.time_ms/timelineDurationMs)*100}%`} title={`${(key.time_ms/1000).toFixed(2)} с · перетащите ключ мышью`} onpointerdown={(e)=>beginKeyframeDrag(e,prop.id,key.time_ms)} onclick={(e)=>{e.stopPropagation();setTimelineTime(key.time_ms)}}>◆</button>{/each}</div>
                  </div>
                {/each}
              </div>
              <p class="keyframe-note">Числовые параметры редактируются ползунком и могут иметь отдельные ключи. Переход между ключами можно просматривать стрелками ◀ ▶. Готовый ключ можно зажать ЛКМ и перетащить по временной шкале, чтобы изменить момент его срабатывания. Порядок слоёв здесь не анимируется.</p>
            </div>
          {/if}
        </div>
      {:else}
      <h2>Базовые темы <HelpTooltip id="visuals-builtins" text="Это встроенные темы Klark.QuizMaster. Они всегда поставляются вместе с программой и не редактируются обычным пользователем." /></h2>
      <div class="cards">{#each builtins as theme}<button class:selected={selectedId === theme.id} class="theme-card" onclick={() => selectTheme(theme)}><span class="swatch" style={`background:${theme.background}`}></span><b>{themeTitle(theme)}</b><small>{theme.description}</small></button>{/each}</div>
      <h2>Избранное <HelpTooltip id="visuals-favorites" text="Здесь находятся понравившиеся авторские темы. Их можно использовать в играх, но редактировать можно только после подтверждения второго имени автора." /></h2>
      {#if favorites.length === 0}<p class="empty">Пока нет тем в избранном.</p>{/if}
      <div class="cards">{#each favorites as theme}<button class:selected={selectedId === theme.id} class="theme-card" onclick={() => selectTheme(theme)}><span class="swatch" style={`background:${theme.background}`}></span><b>{themeTitle(theme)}</b><small>{theme.resource_meta ? `Автор: ${theme.resource_meta.author_nick} · v${theme.resource_meta.version}` : theme.description}</small></button>{/each}</div>
      <h2>Мои темы <HelpTooltip id="visuals-mythemes" text="Здесь находятся темы, которые вы создали или права на редактирование которых подтвердили вторым именем автора." /></h2>
      {#if saved.length === 0}<p class="empty">Пока нет собственных тем.</p>{/if}
      <div class="cards">{#each saved as theme}<button class:selected={selectedId === theme.id} class="theme-card" onclick={() => selectTheme(theme)}><span class="swatch" style={`background:${theme.background}`}></span><b>{themeTitle(theme)}</b><small>{theme.resource_meta ? `Автор: ${theme.resource_meta.author_nick} · v${theme.resource_meta.version}` : theme.description}</small></button>{/each}</div>
      {/if}
    </aside>
    <div class="panel-resizer panel-resizer-library" role="separator" aria-label="Изменить ширину левой панели" title="Перетащите, чтобы изменить ширину панели" onpointerdown={(event) => beginPanelResize(event, "library")}><span></span></div>
    <section class="workspace">
      {#if customMode}<div class="canvas-tools"><b>Макет экрана</b><span class="editor-mode-note">Объекты можно перемещать на сцене. Порядок слоёв — только в блоке «Слои экрана».</span><button class:active={gridEnabled} class="tool-btn" onclick={() => gridEnabled = !gridEnabled}>▦ Сетка</button><button class:active={snapEnabled} class="tool-btn" onclick={() => snapEnabled = !snapEnabled}>🧲 Привязка</button><button class:active={guidesEnabled} class="tool-btn" onclick={() => guidesEnabled = !guidesEnabled}>┼ Направляющие</button><button class="tool-btn" disabled={!guidesEnabled} onclick={() => addGuide("vertical")}>＋ Вертикальная</button><button class="tool-btn" disabled={!guidesEnabled} onclick={() => addGuide("horizontal")}>＋ Горизонтальная</button><button class="tool-btn" disabled={!selectedGuideId} onclick={removeGuide}>✕ Удалить направляющую</button><button class:active={showAnimation} class="tool-btn" onclick={toggleAnimationPreview}>▶ Анимация</button><button class="tool-btn" disabled={!history.length} onclick={undo}>↶ Отменить</button><button class="tool-btn" disabled={!future.length} onclick={redo}>↷ Повторить</button><HelpTooltip id="visuals-transform-tools" text="Выделите иконку мышью: тяните за объект для перемещения, за угловые маркеры для изменения размера, за маркер ↻ для вращения. Shift сохраняет пропорции при масштабировании и фиксирует вращение по 15°. Ctrl+Z — отмена, Ctrl+Y или Ctrl+Shift+Z — повтор, Delete — удалить элемент. Привязка помогает ровно поставить объект, а направляющие показывают центр сцены." /></div>{/if}
      <div class="screen-tabs" data-tour="visuals-screens"><span class="section-hint">Экраны <HelpTooltip id="visuals-screens" text="Переключайтесь между экранами, чтобы увидеть и настроить актуальные сцены игры: обычный вопрос, вопрос с изображением, видео или только музыкой, показ правильного ответа и комментария, подводка тура, результаты, завершение тура, финал, пауза и служебные экраны." /></span>{#each screenKinds as screen}<button class:active={screenKind === screen.id} class="screen-tab" onclick={() => setScreenKind(screen.id)}>{screen.label}</button>{/each}</div>
      <div class="preview visual-editor-canvas" data-tour="visuals-canvas" style={themeCss(editing, screenKind as ThemeScreenKind)} style:background-image={currentScreen()?.background_image && !isVideoBackground(currentScreen()?.background_image) ? `url("${currentScreen()?.background_image}")` : "none"}>
        {#if isVideoBackground(currentScreen()?.background_image)}<video class="theme-video-background" autoplay muted loop playsinline src={currentScreen()?.background_image ?? ""}></video>{/if}
        {#if customMode && gridEnabled}<div class="editor-grid" aria-hidden="true"></div>{/if}
        {#if customMode && guidesEnabled}
          {#each guides as guide}
            <div class:selected={selectedGuideId === guide.id} class={`guide guide-${guide.orientation === "vertical" ? "v" : "h"}`} style={guide.orientation === "vertical" ? `left:${guide.position}%` : `top:${guide.position}%`} role="separator" aria-label={`${guide.orientation === "vertical" ? "Вертикальная" : "Горизонтальная"} направляющая ${Math.round(guide.position)}%`} onpointerdown={(event) => beginGuideEdit(event, guide)}></div>
          {/each}
        {/if}
        {#if customMode}
          {#each currentLayers().filter((layer) => layer.kind !== "user" && layer.visible) as layer}
            <div class="system-layer-box" aria-hidden="true" style={`left:${layer.x}%;top:${layer.y}%;width:${layer.width}%;height:${layer.height}%;opacity:${Math.min(.7,layer.opacity)};z-index:${layer.zIndex};transform:rotate(${layer.rotation}deg)`}></div>
          {/each}
        {/if}
        {#each currentDecorations() as decoration}
          {#key `${decoration.id}:${animationPreviewRevision}`}
          <div class:selected={selectedDecorationId === decoration.id} class="decoration-wrap" style={`left:${animatedValue(decoration,"x",decoration.x)}%;top:${animatedValue(decoration,"y",decoration.y)}%;width:${animatedValue(decoration,"width",decoration.width)}%;height:${animatedValue(decoration,"height",decoration.height)}%;opacity:${animatedValue(decoration,"opacity",decoration.opacity)};z-index:${layerForId(`deco-${decoration.id}`)?.zIndex ?? decoration.zIndex}`} onclick={(e) => { const layer = layerForId(`deco-${decoration.id}`); if (layer) openAnimationEditor(layer); e.stopPropagation(); }} onpointerdown={(e) => beginPointerEdit(e, "move", undefined, decoration)}>

            <img class:float={showAnimation && !hasCustomKeys(decoration) && decoration.animation === "float"} class:drift={showAnimation && !hasCustomKeys(decoration) && decoration.animation === "drift"} class:spin={showAnimation && !hasCustomKeys(decoration) && decoration.animation === "spin"} class:pulse={showAnimation && !hasCustomKeys(decoration) && decoration.animation === "pulse"} class:glow={showAnimation && !hasCustomKeys(decoration) && decoration.animation === "glow"} class:breathe={showAnimation && !hasCustomKeys(decoration) && decoration.animation === "breathe"} class="decoration" src={decoration.src} alt="" draggable="false" style={`transform:scaleX(${decoration.flipX ? -1 : 1}) rotate(${animatedValue(decoration,"rotation",decoration.rotation)}deg);opacity:${animatedValue(decoration,"opacity",decoration.opacity)};--deco-duration:${animatedValue(decoration,"duration_ms",decoration.duration_ms ?? 5000)}ms;--deco-delay:${animatedValue(decoration,"delay_ms",decoration.delay_ms ?? 0)}ms;--deco-amplitude:${animatedValue(decoration,"amplitude",decoration.amplitude ?? 10)};--deco-easing:${animationTiming(animatedValue(decoration,"smoothness",decoration.smoothness ?? 50))}`} />
            {#if customMode && selectedDecorationId === decoration.id}
              <div class="transform-box" style={`transform:rotate(${animatedValue(decoration,"rotation",decoration.rotation)}deg)`}>
                {#each ["nw","n","ne","e","se","s","sw","w"] as handle}<button class={`handle handle-${handle}`} aria-label={`Изменить размер: ${handle}`} onpointerdown={(e) => beginPointerEdit(e, "resize", handle)}></button>{/each}
                <button class="rotate-handle" aria-label="Повернуть элемент" onpointerdown={(e) => beginPointerEdit(e, "rotate")}>↻</button>
                
              </div>
            {/if}
          </div>
          {/key}
        {/each}
        {#if screenKind === "question"}
          <div class="screen-question"><div class="meta">ТУР №1 · 15 сек.</div><div class="question-kicker">Выберите один вариант ответа</div><h2>Какой вариант лучше всего подходит для оформления этой викторины?</h2><div class="answers"><div><b>A</b><span>Классический вариант</span></div><div><b>B</b><span>Яркий вариант</span></div><div><b>C</b><span>Тематический вариант</span></div><div><b>D</b><span>Другой вариант</span></div></div></div>
        {:else if screenKind === "question-image"}
          <div class="screen-question screen-question-media"><div class="meta">ТУР №1 · 15 сек.</div><div class="media-placeholder">🖼️<span>Изображение вопроса</span></div><div class="question-side"><div class="question-kicker">Вопрос с изображением</div><h2>Как будет выглядеть вопрос, если справа или слева разместить иллюстрацию?</h2></div></div>
        {:else if screenKind === "question-music"}
          <div class="screen-center screen-music-question"><div class="meta">🎵 МУЗЫКАЛЬНЫЙ ВОПРОС · 15 СЕК.</div><div class="music-disc" aria-hidden="true">♫</div><h1>Послушайте музыкальный фрагмент</h1><p>Вопрос сопровождается аудиозаписью</p><div class="music-wave" aria-hidden="true">▂ ▄ ▆ ▃ ▇ ▄ ▂ ▅ ▇ ▃ ▄ ▆ ▂</div></div>
        {:else if screenKind === "question-video"}
          <div class="screen-question screen-question-media"><div class="meta">ТУР №1 · видео</div><div class="video-placeholder">▶<span>Область видео</span></div><div class="video-question-preview"><span>Вопрос поверх видео</span><strong>Какой фильм или событие показано в ролике?</strong></div></div>
        {:else if screenKind === "answer-commentary"}
          <div class="screen-center"><div class="meta">ПРАВИЛЬНЫЙ ОТВЕТ</div><h1>Вариант B</h1><div class="commentary-placeholder"><b>Комментарий к правильному ответу</b><p>Здесь в будущем можно будет отдельно настроить размеры и оформление плашки комментария.</p></div></div>
        {:else if screenKind === "melody-play"}
<div class="screen-center screen-music-question"><div class="meta">🎵 МЕЛОДИЯ 3 ИЗ 10 · 30 СЕК.</div><div class="music-disc" aria-hidden="true">♫</div><h1>К _ _ _ _ _   К _ _ _ _</h1><p>Исполнитель: Кино · из фильма</p><div class="fake-table"><b>Звёзды · 5</b><b>Орбита · 4</b><b>Комета · 2</b></div></div>
{:else if screenKind === "melody-reveal"}
<div class="screen-center"><div class="meta">ОТВЕТ</div><div class="media-placeholder">🖼️<span>Обложка</span></div><h1>Группа крови</h1><p>Кино · 1988</p><p>Угадали: команда «Звёзды» +3</p></div>
{:else if screenKind === "game-intro"}
          <div class="screen-center"><div class="meta">KLARK.QUIZMASTER</div><h1>Название викторины</h1><p>Добро пожаловать! Викторина скоро начнётся.</p></div>
        {:else if screenKind === "intro"}
          <div class="screen-center"><div class="meta">СЛЕДУЮЩИЙ ТУР</div><h1>Тайны космоса</h1><p>10 вопросов · 30 секунд на вопрос · 100 баллов</p><p>Экспресс-повторы в конце тура есть</p></div>
        {:else if screenKind === "results"}
          <div class="screen-center"><div class="meta">{$gameKind === "melody" ? "ТУР ЗАВЕРШЁН · ИТОГИ ТУРА 1 ИЗ 3" : "ПРОМЕЖУТОЧНЫЕ РЕЗУЛЬТАТЫ"}</div><h1>{$gameKind === "melody" ? "Угадай по первым нотам" : "Результаты тура"}</h1><div class="fake-table"><b>1. Команда «Звёзды»</b><strong>850</strong><b>2. Команда «Орбита»</b><strong>720</strong><b>3. Команда «Комета»</b><strong>610</strong></div></div>
        {:else if screenKind === "finish"}
          <div class="screen-center"><h1>Тур завершён</h1></div>
        {:else if screenKind === "final"}
          <div class="screen-center"><div class="meta">ИГРА ЗАВЕРШЕНА</div><h1>Победители</h1><div class="fake-table"><b>🥈 Команда «Орбита»</b><strong>2 место</strong><b>🥉 Команда «Комета»</b><strong>3 место</strong><b>🥇 Команда «Звёзды»</b><strong>1 место</strong></div></div>
        {:else if screenKind === "pause"}
          <div class="screen-center"><div class="meta">ИГРА ПРИОСТАНОВЛЕНА</div><h1>ПАУЗА</h1><p>Ожидайте продолжения игры</p></div>
        {:else if screenKind === "phone"}
          <div class="phone-preview"><div class="phone-frame"><div class="phone-notch"></div><div class="phone-screen-content"><div class="meta">KLARK.QUIZMASTER</div><h3>Ваш ответ</h3><button>A</button><button>B</button><button>C</button><button>D</button></div></div></div>
        {:else}
          <div class="screen-center"><div class="meta">KLARK.QUIZMASTER</div><h1>Первые в науке</h1><p>Готово к запуску</p></div>
        {/if}
      </div>

      {#if customMode}
        <div class="panel-resizer panel-resizer-inspector" role="separator" aria-label="Изменить ширину панели настроек" title="Перетащите, чтобы изменить ширину панели настроек" onpointerdown={(event) => beginPanelResize(event, "inspector")}><span></span></div>
        <div class="editor-panel">
          <div class="editor-panel-heading"><div><h2>Редактор визуальной темы <HelpTooltip id="visuals-editor" text="Настройка визуального пака разделена на отдельные блоки. Выберите нужный значок — ниже откроется только соответствующее окно." /></h2></div></div>
          <div class="editor-tabbar" data-tour="visuals-tabs" role="tablist" aria-label="Разделы редактора визуальной темы">
            {#each editorTabs as tab}
              <button class:active={editorTab === tab.id} class="editor-tab" type="button" role="tab" aria-selected={editorTab === tab.id} aria-label={tab.label} title={`${tab.label}. ${tab.hint}`} onclick={(event) => { event.preventDefault(); event.stopPropagation(); openEditorTab(tab.id); }} onpointerdown={(event) => event.stopPropagation()}><span class="editor-tab-icon">{tab.icon}</span><span class="editor-tab-label">{tab.label}</span><span class="editor-tab-dot"></span></button>
            {/each}
          </div>

          {#if editorTab === "about"}
            <div class="editor-tab-window">
          <label>Название <HelpTooltip id="visuals-name" text="Название темы, под которым она будет отображаться в списке. Например: «Космос — детский» или «Музыкальная викторина»." /><input class="input" bind:value={editing.name} maxlength="70"></label><label>Описание <HelpTooltip id="visuals-description" text="Короткое описание назначения или особенностей темы. Оно помогает отличать похожие варианты в списке тем." /><textarea class="input" rows="2" bind:value={editing.description}></textarea></label>
          <div class="screen-background-panel"><h3>Фон экрана «{screenKinds.find((item) => item.id === screenKind)?.label ?? screenKind}» <HelpTooltip id="visuals-screen-background" text="Фон настраивается отдельно для каждого экрана. Цветовая палитра и шрифты при этом остаются общими для всего пака." /></h3><div class="grid"><label>Фон (CSS / градиент)<input class="input" value={currentScreen()?.background ?? editing.background} oninput={(e) => updateScreen({ background: e.currentTarget.value })}></label><label>Масштаб фоновой картинки<select class="input" value={currentScreen()?.background_fit ?? "cover"} onchange={(e) => updateScreen({ background_fit: e.currentTarget.value as "cover" | "contain" | "stretch" })}><option value="cover">Заполнить экран</option><option value="contain">Вписать целиком</option><option value="stretch">Растянуть</option></select></label></div><div class="panel-actions"><button class="btn" type="button" onclick={uploadScreenBackground}>🖼️ Загрузить фон (изображение / MP4 / WebM)</button>{#if currentScreen()?.background_image}<button class="btn danger" type="button" onclick={clearScreenBackground}>Удалить картинку фона</button>{/if}</div><p class="font-note">Фон, иконки и анимации принадлежат только выбранному экрану. Цвета, акценты и шрифты ниже общие для всего пака.</p></div></div>
          {:else if editorTab === "colors"}
            <div class="editor-tab-window">
<h3>Цвета и оформление <HelpTooltip id="visuals-global-colors" text="Эти параметры едины для всего визуального пака. Переключение экрана не меняет их. После изменения сразу проверьте результат на макете." /></h3>

          <section class="color-section">
            <h4>🎨 Основные цвета</h4>
            <div class="grid">{#each [["surface","Поверхность (панели, табло)"],["text","Цвет текста"],["accent","Акцент (таймер, выделение)"],["accent_text","Текст на акценте"]] as item}{@const key = item[0] as "accent" | "text" | "accent_text" | "surface"}<label>{item[1]} <HelpTooltip id={`visuals-color-${key}`} text="Настройте цвет этого элемента темы. После изменения сразу проверьте его на макете справа." /><div class="color-control"><input class="color-swatch" type="color" value={pickerValue(editing[key])} oninput={(e) => setColor(key, e.currentTarget.value)}><input class="input" value={editing[key]} oninput={(e) => setColor(key, e.currentTarget.value)}></div></label>{/each}</div>
          </section>

          <section class="color-section">
            <h4>🗂 Карточки ответов</h4>
            <div class="grid">{#each [["answer","Цвет карточек"],["answer_text","Текст карточек"]] as item}{@const key = item[0] as "answer" | "answer_text"}<label>{item[1]} <HelpTooltip id={`visuals-color-${key}`} text="Настройте цвет этого элемента темы. После изменения сразу проверьте его на макете справа." /><div class="color-control"><input class="color-swatch" type="color" value={pickerValue(editing[key])} oninput={(e) => setColor(key, e.currentTarget.value)}><input class="input" value={editing[key]} oninput={(e) => setColor(key, e.currentTarget.value)}></div></label>{/each}</div>
            <label class="switch"><input type="checkbox" bind:checked={editing.shadow}> Мягкая тень карточек <HelpTooltip id="visuals-shadow" text="Добавляет мягкую тень карточкам с вопросами и ответами. Она помогает отделить содержимое от фона, особенно на светлых темах." /></label>
          </section>

          <section class="color-section">
            <h4>✍️ Тень текста <HelpTooltip id="visuals-text-shadow" text="Тень и обводка букв на экранах игры. Помогают тексту читаться на пёстком фоне и красиво сливаться с ним. В таблицах и карточках ответов тень не применяется." /></h4>
            <label class="switch"><input type="checkbox" checked={textShadowValue.enabled} onchange={(e) => setTextShadow({ enabled: e.currentTarget.checked })}> Включить тень текста</label>
            <div class="shadow-presets" role="group" aria-label="Готовые варианты тени">
              {#each TEXT_SHADOW_PRESETS as preset (preset.id)}<button type="button" class="btn btn--small" class:active={preset.id === "off" ? !textShadowValue.enabled : false} title={preset.hint} onclick={() => applyShadowPreset(preset.value)}>{preset.label}</button>{/each}
            </div>
            {#if textShadowValue.enabled}
              <div class="grid">
                <label>Цвет тени <div class="color-control"><input class="color-swatch" type="color" value={pickerValue(textShadowValue.color)} oninput={(e) => setTextShadow({ color: e.currentTarget.value })}><input class="input" value={textShadowValue.color} oninput={(e) => setTextShadow({ color: e.currentTarget.value })}></div></label>
              </div>
              <label class="range-line"><span>Плотность</span><input type="range" min="0" max="1" step="0.05" value={textShadowValue.opacity} oninput={(e) => setTextShadow({ opacity: Number(e.currentTarget.value) })}><output>{textShadowValue.opacity}</output></label>
              <label class="range-line"><span>Размытие, px</span><input type="range" min="0" max="40" step="1" value={textShadowValue.blur} oninput={(e) => setTextShadow({ blur: Number(e.currentTarget.value) })}><output>{textShadowValue.blur}</output></label>
              <label class="range-line"><span>Сдвиг по горизонтали, px</span><input type="range" min="-20" max="20" step="1" value={textShadowValue.offset_x} oninput={(e) => setTextShadow({ offset_x: Number(e.currentTarget.value) })}><output>{textShadowValue.offset_x}</output></label>
              <label class="range-line"><span>Сдвиг по вертикали, px</span><input type="range" min="-20" max="20" step="1" value={textShadowValue.offset_y} oninput={(e) => setTextShadow({ offset_y: Number(e.currentTarget.value) })}><output>{textShadowValue.offset_y}</output></label>
              <label class="range-line"><span>Обводка букв, px</span><input type="range" min="0" max="6" step="1" value={textShadowValue.thickness} oninput={(e) => setTextShadow({ thickness: Number(e.currentTarget.value) })}><output>{textShadowValue.thickness}</output></label>
            {/if}
            <div class="shadow-preview" style={`text-shadow:${textShadowCss(textShadowValue)}`}><b>Пример текста на фоне</b><span>Какой вариант лучше всего подходит?</span></div>
          </section>

          <section class="color-section">
            <h4>📐 Форма и размер</h4>
            <div class="grid"><label>Скругление <HelpTooltip id="visuals-radius" text="Радиус скругления карточек и других элементов. Небольшое значение даёт строгий стиль, большое — более мягкий и современный вид." /><input class="input" type="number" min="0" max="40" bind:value={editing.radius}></label><label>Общий масштаб текста <HelpTooltip id="visuals-font-scale" text="Меняет общий размер текста темы. Используйте его, если надписи выглядят слишком мелкими или крупными на проекторе." /><input class="input" type="number" min="0.7" max="1.4" step="0.01" bind:value={editing.font_scale}></label><label>Прозрачность плашек <HelpTooltip id="visuals-plate-opacity" text="Насколько прозрачны плашки ответов и комментариев: 100% — сплошные, меньшее значение пропускает фон сквозь плашку. Текст остаётся чётким." /><input class="input" type="range" min="0" max="1" step="0.05" value={editing.plate_opacity ?? 1} oninput={(e) => (editing.plate_opacity = Number(e.currentTarget.value))}><span class="slider-label">{Math.round((editing.plate_opacity ?? 1) * 100)}%</span></label></div>
          </section>

          {#if screenKind === "question-video"}
          <div class="video-overlay-settings"><h3>🎥 Плашка вопроса поверх видео</h3><p class="font-note">Во время ролика вопрос постоянно находится внизу экрана поверх видео. После окончания ролика плашка исчезает — дальше вопрос показывается штатно, вместе с вариантами ответов и таймером.</p><div class="grid">
          <label>Цвет плашки<div class="color-control"><input class="color-swatch" type="color" value={pickerValue(editing.video_overlay?.background ?? DEFAULT_VIDEO_OVERLAY_STYLE.background)} oninput={(e) => updateVideoOverlay({background:e.currentTarget.value})}><input class="input" value={editing.video_overlay?.background ?? DEFAULT_VIDEO_OVERLAY_STYLE.background} oninput={(e) => updateVideoOverlay({background:e.currentTarget.value})}></div></label>
          <label>Цвет текста<div class="color-control"><input class="color-swatch" type="color" value={pickerValue(editing.video_overlay?.text ?? DEFAULT_VIDEO_OVERLAY_STYLE.text)} oninput={(e) => updateVideoOverlay({text:e.currentTarget.value})}><input class="input" value={editing.video_overlay?.text ?? DEFAULT_VIDEO_OVERLAY_STYLE.text} oninput={(e) => updateVideoOverlay({text:e.currentTarget.value})}></div></label>
          <label>Прозрачность плашки<input class="input" type="number" min="0" max="1" step="0.01" value={editing.video_overlay?.opacity ?? DEFAULT_VIDEO_OVERLAY_STYLE.opacity} oninput={(e) => updateVideoOverlay({opacity:Number(e.currentTarget.value)})}></label>
          <label>Размытие под плашкой, px<input class="input" type="number" min="0" max="40" step="1" value={editing.video_overlay?.blur ?? DEFAULT_VIDEO_OVERLAY_STYLE.blur} oninput={(e) => updateVideoOverlay({blur:Number(e.currentTarget.value)})}></label>
          <label>Скругление углов, px<input class="input" type="number" min="0" max="60" step="1" value={editing.video_overlay?.radius ?? DEFAULT_VIDEO_OVERLAY_STYLE.radius} oninput={(e) => updateVideoOverlay({radius:Number(e.currentTarget.value)})}></label>
          <label>Толщина рамки, px<input class="input" type="number" min="0" max="8" step="1" value={editing.video_overlay?.border_width ?? DEFAULT_VIDEO_OVERLAY_STYLE.border_width} oninput={(e) => updateVideoOverlay({border_width:Number(e.currentTarget.value)})}></label>
          <label>Прозрачность рамки<input class="input" type="number" min="0" max="1" step="0.01" value={editing.video_overlay?.border_opacity ?? DEFAULT_VIDEO_OVERLAY_STYLE.border_opacity} oninput={(e) => updateVideoOverlay({border_opacity:Number(e.currentTarget.value)})}></label>
          <label>Размытие тени, px<input class="input" type="number" min="0" max="80" step="1" value={editing.video_overlay?.shadow_blur ?? DEFAULT_VIDEO_OVERLAY_STYLE.shadow_blur} oninput={(e) => updateVideoOverlay({shadow_blur:Number(e.currentTarget.value)})}></label>
          </div></div>
          {/if}
          </div>
          {:else if editorTab === "fonts"}
            <div class="editor-tab-window">
          <div class="font-panel"><h3>Общие шрифты пака · роли <HelpTooltip id="visuals-fonts" text="Один шрифт можно назначить заголовкам, другой вопросам, третий вариантам ответа и отдельные шрифты служебному тексту и кнопкам. Для длинного текста лучше выбирать хорошо читаемый шрифт, а декоративный — для коротких заголовков." /></h3><p>Теперь один шрифт можно назначить заголовкам, другой вопросам, третий вариантам ответа и т.д. Все выбранные шрифты встраиваются в тему и переносятся вместе с викториной.</p><div class="font-role-grid">{#each fontRoles as role}<button class:active={fontRole === role.id} class="role-btn" onclick={() => fontRole = role.id}>{role.label}</button>{/each}</div><div class="font-row"><select class="input" value={currentRoleFont()?.id ?? ""} onchange={(e) => chooseFont(fonts.find((font) => font.id === e.currentTarget.value) ?? null)}><option value="">Системный / наследовать</option>{#each fonts as font}<option value={font.id}>{font.name}</option>{/each}</select><button class="btn" type="button" onclick={uploadFont}>＋ Загрузить шрифт <HelpTooltip id="visuals-upload-font" text="Загрузите WOFF2, WOFF, TTF или OTF. Шрифт будет встроен в тему и сможет работать вместе с викториной без установки в Windows." /></button></div>{#if currentRoleFont()}<div class="font-selected">✓ {currentRoleFont()?.name}<button class="btn" type="button" onclick={() => chooseFont(null)}>Убрать для этой роли</button></div>{/if}<div class="font-note">Рекомендуется WOFF2 или TTF/OTF с кириллицей. Декоративный шрифт лучше использовать для заголовков, а для вопросов и ответов — хорошо читаемый.</div>{#if fonts.length}<details><summary>Загруженные шрифты <HelpTooltip id="visuals-font-list" text="Список шрифтов, доступных для назначения ролям темы. Удаление шрифта снимает его назначение там, где он использовался." /></summary><div class="font-list">{#each fonts as font}<div><span>{font.name}</span><button class="btn danger" type="button" onclick={() => removeFont(font)}>Удалить</button></div>{/each}</div></details>{/if}<div class="line-height-setting"><label>Межстрочный интервал — {fontRoles.find((role) => role.id === fontRole)?.label ?? "текущая роль"} <HelpTooltip id="visuals-line-height" text="У каждой роли текста свой интервал: настройте отдельно заголовки, вопросы, варианты ответов, служебные подписи и кнопки." /><div class="object-slider"><input type="range" min="0.5" max="2" step="0.05" value={editing.line_heights?.[fontRole] ?? editing.line_height ?? 1.2} oninput={(e) => editing = normalizeTheme({ ...editing, line_heights: { ...(editing.line_heights ?? {}), [fontRole]: Number(e.currentTarget.value) } })}/><output>{(editing.line_heights?.[fontRole] ?? editing.line_height ?? 1.2).toFixed(2)}</output></div></label><p class="font-note">Выберите роль выше и задайте ей интервал независимо от остальных. Рекомендуемое значение: 1,15–1,35.</p></div></div>

            </div>
          {:else if editorTab === "layers"}
            <div class="editor-tab-window editor-tab-window-layers">
          <div class="layer-panel"><div class="panel-heading"><div><h3>Слои экрана <HelpTooltip id="visuals-layers" text="Слои работают как кальки: первый слой — самый нижний, каждый следующий лежит поверх предыдущего. Перетаскивайте карточки мышью, чтобы изменить порядок. Верхний слой перекрывает нижние." /></h3><p>Системные объекты нельзя удалить. Список идёт снизу вверх: первый слой — самый нижний, последний — самый верхний.</p></div><div class="panel-actions"><button class="btn primary" type="button" onclick={uploadDecoration}>＋ Добавить элемент</button><button class="btn" type="button" onclick={resetSystemLayers}>↺ Сбросить системные слои</button></div></div><div class="layer-toolbar"><span>Порядок слоёв: низ → верх</span><span class="layer-toolbar-hint">🖐️ Перетащите карточку · 🔒 системный · 🖼️ пользовательский</span></div><div class="layer-list">{#each currentLayers() as layer}<div class:selected={selectedLayerId===layer.id} class:layer-drag-over-before={layerDrag?.overId===layer.id && layerDrag?.position === "before"} class:layer-drag-over-after={layerDrag?.overId===layer.id && layerDrag?.position === "after"} class="layer-row" draggable="true" onclick={()=>selectLayer(layer)} oncontextmenu={(e)=>openLayerContext(e,layer)} ondragstart={(e)=>beginLayerDrag(e,layer)} ondragover={(e)=>overLayerDrag(e,layer)} ondrop={(e)=>dropLayerDrag(e,layer)} ondragend={finishLayerDrag}><span>{layer.kind === "user" ? "🖼️ " : "🔒 "}{layer.name}</span><small class="layer-z-badge">{layer.zIndex}</small></div>{/each}</div></div></div>

          {:else}
            <div class="editor-tab-window">
          <details class="shortcut-help"><summary>⌨️ Краткая инструкция по редактору <HelpTooltip id="visuals-shortcuts" text="Здесь собраны основные действия мышью и клавиатурой. Наведите курсор на элементы с знаком ? для краткой подсказки." /></summary><div class="shortcut-grid"><span><b>ЛКМ по элементу</b></span><span>Выбрать и перетащить</span><span><b>Маркеры по углам</b></span><span>Изменить размер</span><span><b>↻</b></span><span>Повернуть</span><span><b>Shift + размер</b></span><span>Сохранять пропорции</span><span><b>Shift + вращение</b></span><span>Шаг 15°</span><span><b>Ctrl + Z</b></span><span>Отменить действие</span><span><b>Ctrl + Y / Ctrl + Shift + Z</b></span><span>Повторить действие</span><span><b>Delete</b></span><span>Удалить выбранный элемент</span><span><b>Сетка</b></span><span>Визуальная разметка 5%</span><span><b>Привязка</b></span><span>Притягивание к сетке и центру</span><span><b>Направляющие</b></span><span>Добавляйте вертикальные и горизонтальные линии, перетаскивайте их мышью и удаляйте выбранную направляющую</span><span><b>Анимация</b></span><span>Показать/скрыть движение во время настройки</span></div></details></div>
          {/if}
          {#if sectionApplyStatus}<p class="section-apply-status" role="status">{sectionApplyStatus}</p>{/if}

          <div class="editor-panel-footer"><div class="panel-actions"><button class="btn" onclick={cancelVisualEditor}>Отмена</button><button class="btn primary" disabled={savingTheme} onclick={saveTheme}>{savingTheme ? "Сохранение…" : "Сохранить тему"}</button></div></div>
        </div>
      {:else}
        <div class="info-panel"><h2>{editing.name}</h2><p>{editing.description}</p>{#if editing.resource_meta}<div class="author-badge">Автор: <b>{editing.resource_meta.author_nick}</b> · Версия: <b>{editing.resource_meta.version}</b></div>{:else if builtins.some((theme) => theme.id === editing.id)}<div class="author-badge">Встроенная тема · оригинал защищён</div>{/if}<div class="theme-summary"><span>🖼️ Декораций по экранам: {Object.values(editing.screens ?? {}).reduce((sum, screen) => sum + (screen?.decorations?.length ?? 0), 0)}</span><span>🔤 Ролей шрифта: {Object.values(editing.fonts ?? {}).filter(Boolean).length}</span><span>👁️ Просмотр всех экранов: переключите вкладки выше</span></div><div class="panel-actions">{#if builtins.some((theme) => theme.id === editing.id)}<button class="btn" onclick={() => copyBuiltinTheme(editing)}>📄 Создать копию для редактирования</button>{:else if !isMine(editing)}<p class="edit-only-mine-note">{isProtectedForeign(editing.resource_meta, developerAccess) ? "Авторская тема защищена паролем. " : ""}Редактировать можно только темы из «Моих тем». Тему из игры или файла сначала добавляют в «Избранное».</p>{#if developerAccess}<button class="btn" onclick={() => enterVisualEditor(editing)}>✎ Редактировать (администратор)</button>{/if}{#if isFavorite(editing)}<button class="btn primary" onclick={() => addToMyThemes(editing)}>📥 Добавить в «Мои темы»</button><button class="btn" onclick={() => removeFromFavorites(editing)}>Удалить из «Избранного»</button>{:else}<button class="btn primary" onclick={() => addToFavorites(editing)}>⭐ Добавить в избранное</button>{/if}{:else if isProtectedForeign(editing.resource_meta, developerAccess)}<button class="btn" onclick={() => addToFavorites(editing)}>⭐ Добавить в избранное</button><button class="btn" onclick={() => editTheme(editing)}>🔐 Подтвердить права и редактировать</button>{:else}<button class="btn" onclick={() => enterVisualEditor(editing)}>✎ Редактировать</button><button class="btn" onclick={() => exportPack(editing)}>📦 Экспортировать тему</button>{#if isFavorite(editing)}<button class="btn" onclick={() => removeFromFavorites(editing)}>Удалить из «Избранного»</button>{/if}{#if saved.some((theme) => theme.id === editing.id)}<button class="btn danger" onclick={() => removeSaved(editing)}>Удалить из «Моих тем»</button>{/if}{/if}</div></div>
      {/if}
    </section>
  </div>
</main>
{#if gamePacksVisible}
  <div class="game-packs-overlay" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) gamePacksVisible = false; }}>
    <div class="game-packs-modal" role="dialog" aria-modal="true" aria-label="Визуальные паки игры">
      <div class="game-packs-head"><div><h2>Визуальные паки игры</h2><p>{gamePacksFileName}</p></div><button class="btn" type="button" onclick={() => gamePacksVisible = false}>Закрыть</button></div>
      {#if gamePacks.length}
        <div class="game-packs-list">
          {#each gamePacks as theme}
            <div class="game-pack-row">
              <div class="game-pack-swatch" style={`background:${theme.background}`}></div>
              <div class="game-pack-info"><b>{themeTitle(theme)}</b><small>{theme.resource_meta ? `Автор: ${theme.resource_meta.author_nick} · Версия: ${theme.resource_meta.version}` : ""}</small></div>
              <div class="game-pack-actions"><button class="btn" type="button" onclick={() => previewGamePack(theme)}>Просмотреть</button><button class="btn" type="button" disabled={isFavorite(theme)} onclick={() => addToFavorites(theme)}>{isFavorite(theme) ? "✓ В избранном" : "⭐ В избранное"}</button></div>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>
{/if}

{#if contextMenu}
  {@const contextLayer=layerForId(contextMenu.layerId)}
  <div class="layer-context" style={`left:${Math.min(contextMenu.x,window.innerWidth-230)}px;top:${Math.min(contextMenu.y,window.innerHeight-160)}px`} oncontextmenu={(e)=>e.preventDefault()}>{#if contextLayer}<b>{contextLayer.name}</b>{#if contextLayer.lockedDelete}<button onclick={()=>contextMenu=null}>🔒 Удаление запрещено</button>{:else}<button onclick={()=>{selectedLayerId=contextLayer.id;selectedDecorationId=contextLayer.id.replace(/^deco-/,'');removeDecoration();contextMenu=null}}>🗑 Удалить</button>{/if}<button onclick={()=>contextMenu=null}>Закрыть</button>{/if}</div>
{/if}

<AdminAccess bind:active={developerAccess} />
<ResourceAuthModal bind:visible={authVisible} mode={authMode} action={authAction} kindLabel="визуальную тему" resourceName={pendingTheme?.name ?? editing.name} authorNick={pendingTheme?.resource_meta?.author_nick ?? ""} version={pendingTheme?.resource_meta?.version ?? ""} bind:error={authError} onSubmit={submitAuth} onCancel={() => { authVisible = false; pendingTheme = null; authError = ""; }} />

<GuideDialog guide={$gameKind === "melody" ? melodyThemeGuide : themeGuide} bind:open={themeGuideVisible} />

<style>
  .main{height:100%;box-sizing:border-box;padding:1rem;display:flex;flex-direction:column;gap:1rem;overflow:hidden;background:var(--app-background);background-image:var(--app-background-pattern)}.topbar{display:flex;align-items:center;gap:1rem;flex-wrap:wrap}.topbar h1{margin:0}.topbar p{margin:.2rem 0;opacity:.7}.top-actions{margin-left:auto;display:flex;gap:.5rem;flex-wrap:wrap}.layout{min-height:0;flex:1;display:grid;grid-template-columns:minmax(260px,360px) 1fr;gap:1rem;overflow:hidden}.library,.workspace{min-height:0;overflow:auto}.library{padding-right:.35rem}.library h2{font-size:1rem;margin:1rem 0 .6rem}.library h2:first-child{margin-top:0}.cards{display:flex;flex-direction:column;gap:.55rem}.theme-card{border:1px solid var(--surface-light);background:var(--surface);color:var(--text-primary);padding:.55rem;text-align:left;border-radius:.7rem;display:grid;grid-template-columns:1fr auto;gap:.35rem;cursor:pointer}.theme-card.selected{border-color:var(--primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--primary) 20%,transparent)}.theme-main{border:0;background:none;color:inherit;padding:0;text-align:left;display:grid;grid-template-columns:52px 1fr;gap:.15rem .65rem;cursor:pointer}.swatch{grid-row:1/4;width:52px;height:52px;border-radius:.55rem}.theme-main b{font-size:.95rem}.theme-main small{opacity:.7;line-height:1.25}.edit-mini{align-self:end;font-size:.72rem;padding:.25rem .4rem}.empty{font-size:.85rem;opacity:.65}.workspace{display:flex;flex-direction:column;gap:1rem}.section-hint{display:inline-flex;align-items:center;font-weight:800;margin-right:.15rem}.screen-tabs{display:flex;gap:.4rem;flex-wrap:wrap}.screen-tab{border:1px solid var(--surface-light);background:var(--surface);color:var(--text-primary);border-radius:.55rem;padding:.45rem .65rem;cursor:pointer}.screen-tab.active{background:var(--primary);color:#fff;border-color:var(--primary)}.preview{position:relative;isolation:isolate;min-height:520px;border-radius:var(--quiz-theme-radius,18px);padding:1rem 1.5rem;box-sizing:border-box;background:var(--quiz-theme-background);background-image:var(--quiz-theme-background-image,none);background-size:var(--quiz-theme-background-fit,cover);background-position:center;background-repeat:no-repeat;color:var(--quiz-theme-text);box-shadow:var(--quiz-theme-shadow);overflow:hidden}.decoration{position:absolute;object-fit:contain;transform-origin:center;cursor:pointer;pointer-events:auto;transition:outline .15s;contain:layout paint;will-change:transform,opacity;backface-visibility:hidden}.decoration-selected{outline:2px dashed var(--quiz-theme-accent);outline-offset:4px}.decoration.float{animation:deco-float var(--deco-duration,5s) var(--deco-easing,ease-in-out) var(--deco-delay,0ms) infinite}.decoration.drift{animation:deco-drift var(--deco-duration,6s) var(--deco-easing,ease-in-out) var(--deco-delay,0ms) infinite}.decoration.spin{animation:deco-spin var(--deco-duration,9s) linear var(--deco-delay,0ms) infinite}.decoration.pulse{animation:deco-pulse var(--deco-duration,4s) var(--deco-easing,ease-in-out) var(--deco-delay,0ms) infinite}.decoration.glow{animation:deco-glow var(--deco-duration,4s) var(--deco-easing,ease-in-out) var(--deco-delay,0ms) infinite}.decoration.breathe{animation:deco-breathe var(--deco-duration,5s) var(--deco-easing,ease-in-out) var(--deco-delay,0ms) infinite}@keyframes deco-float{50%{translate:0 calc(var(--deco-amplitude,10) * -1px)}}@keyframes deco-drift{50%{translate:calc(var(--deco-amplitude,10) * 1px) 0}}@keyframes deco-spin{to{transform:translate(-50%,-50%) rotate(360deg)}}@keyframes deco-pulse{50%{opacity:.45;transform:translate(-50%,-50%) scale(calc(1 + var(--deco-amplitude,10) / 200))}}@keyframes deco-glow{50%{filter:drop-shadow(0 0 calc(var(--deco-amplitude,10) * 0.5px) var(--quiz-theme-accent))}}@keyframes deco-breathe{50%{transform:translate(-50%,-50%) scale(calc(1 + var(--deco-amplitude,10) / 300))}}.canvas-tools{display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;padding:.55rem .7rem;border:1px solid var(--surface-light);border-radius:.65rem;background:var(--surface);position:sticky;top:0;z-index:20}.canvas-tools b{margin-right:.35rem}.tool-btn{border:1px solid var(--surface-light);background:var(--surface-light);color:var(--text-primary);border-radius:.45rem;padding:.38rem .55rem;cursor:pointer}.tool-btn.active{border-color:var(--primary);background:color-mix(in srgb,var(--primary) 16%,var(--surface))}.tool-btn:disabled{opacity:.45;cursor:default}.visual-editor-canvas{user-select:none;touch-action:none}.editor-grid{position:absolute;inset:0;pointer-events:none;background-image:linear-gradient(to right,rgba(255,255,255,.10) 1px,transparent 1px),linear-gradient(to bottom,rgba(255,255,255,.10) 1px,transparent 1px);background-size:5% 5%;z-index:100}.guide{position:absolute;pointer-events:auto;background:var(--quiz-theme-accent);opacity:.55;z-index:101;box-shadow:0 0 0 3px transparent;cursor:move}.guide.selected{opacity:1;box-shadow:0 0 0 3px color-mix(in srgb,var(--quiz-theme-accent) 25%,transparent)}.guide-v{top:0;bottom:0;width:3px;transform:translateX(-50%)}.guide-h{left:0;right:0;height:3px;transform:translateY(-50%)}.decoration-wrap{position:absolute;transform:translate(-50%,-50%);cursor:move;touch-action:none}.decoration-wrap.selected{outline:none}.decoration-wrap .decoration{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;transform-origin:center;transition:none}.transform-box{position:absolute;inset:-6px;border:0;pointer-events:none}.handle,.rotate-handle{position:absolute;pointer-events:auto;box-sizing:border-box}.handle{width:10px;height:10px;border:2px solid var(--quiz-theme-accent);background:var(--surface);border-radius:2px;padding:0}.handle-nw{left:-6px;top:-6px;cursor:nwse-resize}.handle-n{left:50%;top:-6px;transform:translateX(-50%);cursor:ns-resize}.handle-ne{right:-6px;top:-6px;cursor:nesw-resize}.handle-e{right:-6px;top:50%;transform:translateY(-50%);cursor:ew-resize}.handle-se{right:-6px;bottom:-6px;cursor:nwse-resize}.handle-s{left:50%;bottom:-6px;transform:translateX(-50%);cursor:ns-resize}.handle-sw{left:-6px;bottom:-6px;cursor:nesw-resize}.handle-w{left:-6px;top:50%;transform:translateY(-50%);cursor:ew-resize}.rotate-handle{left:50%;top:-36px;width:24px;height:24px;transform:translateX(-50%);border:1px solid var(--quiz-theme-accent);border-radius:50%;background:var(--surface);color:var(--text-primary);font-size:14px;line-height:20px;padding:0;cursor:grab}.rotate-handle:active{cursor:grabbing}.shortcut-help{padding:.7rem .8rem;border:1px solid var(--surface-light);border-radius:.65rem;background:var(--surface-light)}.shortcut-help summary{cursor:pointer;font-weight:800}.shortcut-grid{display:grid;grid-template-columns:minmax(180px,.7fr) 1.3fr;gap:.35rem .8rem;margin-top:.7rem;font-size:.83rem}.shortcut-grid span{padding:.18rem 0}.shortcut-grid span:nth-child(4n+1){border-top:1px solid color-mix(in srgb,var(--surface-light) 70%,transparent)}@media(max-width:700px){.shortcut-grid{grid-template-columns:1fr}.canvas-tools{position:static}}
.screen-question{position:relative;z-index:2;max-width:1100px;width:100%;margin:auto;text-align:center;font-family:var(--quiz-theme-font-question);pointer-events:none}.screen-question .meta,.screen-center .meta{font-family:var(--quiz-theme-font-meta);font-weight:800;letter-spacing:.08em;line-height:var(--quiz-theme-line-height-meta,var(--quiz-theme-line-height,1.2));opacity:.82}.question-kicker,.screen-center p,.commentary-placeholder,.fake-table{line-height:var(--quiz-theme-line-height-meta,var(--quiz-theme-line-height,1.2))}.answers>div{line-height:var(--quiz-theme-line-height-answer,var(--quiz-theme-line-height,1.2))}.editor-panel button,.editor-panel input,.editor-panel select,.editor-panel textarea{line-height:var(--quiz-theme-line-height-ui,var(--quiz-theme-line-height,1.2))}.screen-question h2{font-family:var(--quiz-theme-font-question);font-size:clamp(2rem,4vw,4rem);line-height:var(--quiz-theme-line-height-question,var(--quiz-theme-line-height,1.2));margin:1rem auto 1.6rem;max-width:1000px}.question-kicker{font-family:var(--quiz-theme-font-meta);opacity:.85}.answers{display:grid;grid-template-columns:1fr 1fr;gap:.8rem}.answers>div{display:grid;grid-template-columns:2.7rem 1fr;gap:.7rem;align-items:center;text-align:left;padding:.9rem;background:var(--quiz-theme-answer-bg,var(--quiz-theme-answer));color:var(--quiz-theme-answer-text);border-radius:var(--quiz-theme-radius);box-shadow:0 8px 22px rgba(0,0,0,.14);font-family:var(--quiz-theme-font-answer)}.answers b{display:grid;place-items:center;width:2.5rem;height:2.5rem;border-radius:50%;background:var(--quiz-theme-accent);color:var(--quiz-theme-accent-text)}.screen-center{position:relative;z-index:2;width:min(1000px,92%);margin:auto;text-align:center;pointer-events:none}.screen-center h1{font-family:var(--quiz-theme-font-title);font-size:clamp(2.7rem,6vw,6rem);line-height:var(--quiz-theme-line-height-title,var(--quiz-theme-line-height,1.2));margin:.5rem 0 1rem}.screen-center p{font-family:var(--quiz-theme-font-meta);font-size:clamp(1.1rem,2vw,2rem);opacity:.86}.fake-table{pointer-events:none;display:grid;grid-template-columns:1fr auto;gap:0;margin:1.5rem auto 0;width:min(800px,95%);background:var(--quiz-theme-answer-bg,var(--quiz-theme-answer));color:var(--quiz-theme-answer-text);border-radius:var(--quiz-theme-radius);overflow:hidden;text-align:left;font-family:var(--quiz-theme-font-answer)}.fake-table>*{padding:.75rem 1rem;border-bottom:1px solid color-mix(in srgb,var(--quiz-theme-accent) 20%,transparent)}.fake-table strong{text-align:right}.editor-panel,.info-panel{padding:1rem;border:1px solid var(--surface-light);border-radius:.8rem;background:var(--surface);display:flex;flex-direction:column;gap:.8rem}.editor-panel label{display:flex;flex-direction:column;gap:.35rem;font-weight:700}.grid{display:grid;grid-template-columns:1fr 1fr;gap:.7rem}.color-control{display:grid;grid-template-columns:2.8rem 1fr;gap:.45rem;align-items:center}.color-swatch{width:2.8rem;height:2.8rem;padding:.15rem;border:1px solid var(--surface-light);border-radius:.55rem;background:var(--surface);cursor:pointer}.line-height-setting{margin-top:.75rem;padding:.75rem;border:1px solid var(--surface-light);border-radius:.65rem;background:var(--surface)}.line-height-setting label{display:flex;flex-direction:column;gap:.5rem}.font-panel{padding:.9rem;border:1px solid var(--surface-light);border-radius:.8rem;background:var(--surface-light)}.font-panel h3{margin:0 0 .35rem}.font-panel p,.font-note,.panel-heading p{margin:.25rem 0;font-size:.82rem;opacity:.75;line-height:1.45}.font-role-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:.4rem;margin:.7rem 0}.role-btn{padding:.5rem;border:1px solid var(--surface-light);background:var(--surface);border-radius:.5rem;cursor:pointer}.role-btn.active{border-color:var(--primary);background:color-mix(in srgb,var(--primary) 14%,var(--surface))}.font-row{display:flex;gap:.55rem;align-items:center;flex-wrap:wrap}.font-row .input{flex:1;min-width:220px}.font-selected{display:flex;align-items:center;justify-content:space-between;gap:.6rem;margin-top:.55rem;padding:.55rem .7rem;background:var(--surface);border-radius:.55rem}.font-list{display:grid;gap:.35rem;margin-top:.5rem}.font-list>div{display:flex;justify-content:space-between;align-items:center;padding:.4rem .55rem;background:var(--surface);border-radius:.45rem}.panel-heading{display:flex;justify-content:space-between;gap:1rem;align-items:flex-start}.decoration-list{display:flex;gap:.4rem;flex-wrap:wrap;margin:.6rem 0}.decoration-list button{padding:.45rem .6rem;border:1px solid var(--surface-light);background:var(--surface);border-radius:.5rem;cursor:pointer}.decoration-list button.selected{border-color:var(--primary)}.decoration-editor{padding:.7rem;background:var(--surface);border-radius:.6rem;display:flex;flex-direction:column;gap:.7rem}.video-overlay-settings{padding:.85rem;border:1px solid color-mix(in srgb,var(--primary) 24%,var(--surface-light));border-radius:.8rem;background:color-mix(in srgb,var(--primary) 4%,var(--surface))}.video-overlay-settings h3{margin:0 0 .35rem}.video-overlay-settings .font-note{margin-bottom:.7rem}.video-overlay-settings{padding:.85rem;border:1px solid color-mix(in srgb,var(--primary) 24%,var(--surface-light));border-radius:.8rem;background:color-mix(in srgb,var(--primary) 4%,var(--surface))}.video-overlay-settings h3{margin:0 0 .35rem}.video-overlay-settings .font-note{margin-bottom:.7rem}.video-overlay-settings{padding:.85rem;border:1px solid color-mix(in srgb,var(--primary) 24%,var(--surface-light));border-radius:.8rem;background:color-mix(in srgb,var(--primary) 4%,var(--surface))}.video-overlay-settings h3{margin:0 0 .35rem}.video-overlay-settings .font-note{margin-bottom:.7rem}.author-badge{padding:.45rem .65rem;border-radius:.5rem;background:color-mix(in srgb,var(--primary) 12%,var(--surface));font-size:.85rem}.theme-summary{display:flex;gap:1rem;flex-wrap:wrap;font-size:.85rem;opacity:.75}.switch{display:flex!important;flex-direction:row!important;align-items:center}.panel-actions{display:flex;gap:.5rem;justify-content:flex-end;flex-wrap:wrap}.primary{background:var(--primary);color:#fff}.danger{color:#b33}.btn{cursor:pointer}@media(max-width:900px){.layout{grid-template-columns:1fr}.library{max-height:300px}.cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.preview{min-height:430px}.answers{grid-template-columns:1fr}.font-role-grid{grid-template-columns:repeat(2,1fr)}}@media(max-width:600px){.cards,.grid{grid-template-columns:1fr}.font-role-grid{grid-template-columns:1fr}.panel-heading{flex-direction:column}}
.game-packs-overlay{position:fixed;inset:0;z-index:2000;background:rgba(0,0,0,.55);display:grid;place-items:center;padding:1rem}.game-packs-modal{width:min(900px,94vw);max-height:min(760px,90vh);overflow:auto;background:var(--surface);color:var(--text-primary);border:1px solid var(--surface-light);border-radius:1rem;box-shadow:0 24px 70px rgba(0,0,0,.35);padding:1rem}.game-packs-head{display:flex;justify-content:space-between;align-items:flex-start;gap:1rem;margin-bottom:1rem}.game-packs-head h2{margin:0}.game-packs-head p{margin:.25rem 0 0;opacity:.65}.game-packs-list{display:grid;gap:.6rem}.game-pack-row{display:grid;grid-template-columns:70px 1fr auto;gap:.8rem;align-items:center;padding:.7rem;border:1px solid var(--surface-light);border-radius:.7rem;background:var(--surface-light)}.game-pack-swatch{width:70px;height:50px;border-radius:.55rem}.game-pack-info{display:grid;gap:.2rem}.game-pack-info small{opacity:.7}.game-pack-actions{display:flex;gap:.4rem;flex-wrap:wrap;justify-content:flex-end}@media(max-width:700px){.game-pack-row{grid-template-columns:50px 1fr}.game-pack-swatch{width:50px;height:40px}.game-pack-actions{grid-column:1/-1;justify-content:flex-start}}

  .timeline-range-field{display:flex;flex-direction:column;gap:.35rem;margin-top:.5rem}.slider-label{font-size:.8rem;font-weight:750}.timeline-range-row{width:100%}.keyframe-panel{margin-top:1rem;padding:1rem;border:1px solid color-mix(in srgb,var(--primary) 28%,var(--surface-light));border-radius:1rem;background:color-mix(in srgb,var(--primary) 4%,var(--surface))}.timeline-toolbar{display:flex;gap:.7rem;align-items:end;flex-wrap:wrap;margin:.7rem 0}
  .timeline-key-nav{min-width:34px;padding-left:.55rem;padding-right:.55rem}
  .animation-options{padding:.75rem;border:1px solid var(--surface-light);border-radius:.7rem;background:color-mix(in srgb,var(--surface-light) 45%,transparent);display:flex;flex-direction:column;gap:.65rem}.animation-options-title{display:flex;justify-content:space-between;gap:.75rem;align-items:baseline}.animation-options-title span{font-size:.78rem;opacity:.65}.animation-option-grid{display:grid;grid-template-columns:1fr 1fr;gap:.7rem}
  @media(max-width:600px){.animation-option-grid{grid-template-columns:1fr}.animation-options-title{flex-direction:column;gap:.15rem}}.timeline-toolbar label{display:flex;flex-direction:column;gap:.25rem;font-size:.8rem;font-weight:700}.timeline-time{width:100px}.timeline-range{width:100%;accent-color:var(--primary)}.timeline-scale{display:flex;justify-content:space-between;font-size:.72rem;opacity:.6;margin:-.15rem 0 .6rem}.keyframe-rows{display:grid;gap:.35rem}.keyframe-row{display:grid;grid-template-columns:minmax(190px,1fr) 34px 34px minmax(180px,1.7fr);gap:.5rem;align-items:end}.keyframe-property{display:flex;flex-direction:column;gap:.35rem;min-width:0}.keyframe-property>b{font-size:.8rem}.keyframe-property .keyframe-value-slider{width:100%}.keyframe-value{width:100%;box-sizing:border-box}.key-btn{height:32px;border:1px solid var(--surface-light);background:var(--surface);color:inherit;border-radius:.45rem;cursor:pointer}.key-btn.active{color:var(--primary);border-color:var(--primary);background:color-mix(in srgb,var(--primary) 12%,var(--surface))}.key-btn:disabled{opacity:.35;cursor:default}.key-track{position:relative;height:30px;border-radius:.45rem;background:var(--surface-light);cursor:pointer}.key-dot{position:absolute;top:50%;transform:translate(-50%,-50%) rotate(45deg);width:10px;height:10px;padding:0;border:0;background:var(--primary);cursor:pointer}.key-dot.current{width:14px;height:14px;box-shadow:0 0 0 3px color-mix(in srgb,var(--primary) 20%,transparent)}.keyframe-note{margin:.65rem 0 0;font-size:.78rem;opacity:.68;line-height:1.4}@media(max-width:800px){.keyframe-row{grid-template-columns:minmax(0,1fr) 34px 34px}.key-track{grid-column:1/-1}}
  @media(min-width:1100px){.workspace:has(.layer-panel){display:grid;grid-template-columns:minmax(0,1fr) 330px;grid-template-rows:auto auto auto;align-content:start;overflow:visible;column-gap:1rem;row-gap:1rem}.workspace:has(.layer-panel) .canvas-tools,.workspace:has(.layer-panel) .screen-tabs{grid-column:1/-1}.workspace:has(.layer-panel) .preview{grid-column:1;grid-row:3;min-height:520px;align-self:start}.workspace:has(.layer-panel) .layer-panel{grid-column:2;grid-row:3;margin-top:0;position:sticky;top:0;align-self:start;max-height:calc(100vh - 170px);overflow:auto}.workspace:has(.layer-panel) .keyframe-panel{grid-column:1/-1;grid-row:auto;align-self:start}.workspace:has(.layer-panel) .shortcut-help,.workspace:has(.layer-panel) > .switch,.workspace:has(.layer-panel) > .panel-actions{grid-column:1/-1}}.keyframe-panel{margin-top:0;padding:1rem;border:1px solid var(--surface-light);border-radius:1rem;background:color-mix(in srgb,var(--surface) 96%,transparent);box-shadow:0 8px 24px rgba(0,0,0,.12)}.layer-panel{margin-top:1rem;padding:1rem;border:1px solid var(--surface-light);border-radius:1rem;background:color-mix(in srgb,var(--surface) 90%,transparent)}.layer-panel .panel-heading{display:flex;justify-content:space-between;gap:1rem;align-items:flex-start}.layer-list{display:flex;flex-direction:column;gap:.35rem;max-height:240px;overflow:auto;margin:.75rem 0}.layer-row{display:flex;justify-content:space-between;align-items:center;gap:.7rem;width:100%;padding:.55rem .7rem;border:1px solid var(--surface-light);border-radius:.65rem;background:transparent;color:inherit;cursor:pointer;text-align:left}.layer-row-actions{display:flex;gap:.2rem;align-items:center;flex-shrink:0}.layer-z-badge{min-width:1.45rem;padding:.15rem .35rem;border-radius:.35rem;background:var(--surface-light);text-align:center;font-size:.7rem;opacity:.7}.layer-row{position:relative;cursor:grab}.layer-row:active{cursor:grabbing}.layer-row.layer-drag-over-before::before,.layer-row.layer-drag-over-after::after{content:"";position:absolute;left:.25rem;right:.25rem;height:3px;border-radius:3px;background:var(--primary);pointer-events:none}.layer-row.layer-drag-over-before::before{top:-2px}.layer-row.layer-drag-over-after::after{bottom:-2px}.layer-row.selected{outline:2px solid var(--primary)}.layer-row small{opacity:.6}.system-layer-box{position:absolute;box-sizing:border-box;border:0;background:transparent;cursor:default;border-radius:.4rem;pointer-events:none}.system-layer-box span{position:absolute;left:.35rem;top:.2rem;font-size:.7rem;padding:.12rem .3rem;border-radius:.3rem;background:color-mix(in srgb,var(--surface) 85%,transparent);white-space:nowrap;pointer-events:none}.system-layer-box.selected{box-shadow:none}.layer-context{position:fixed;z-index:9999;min-width:210px;padding:.55rem;border:1px solid var(--surface-light);border-radius:.7rem;background:var(--surface);box-shadow:0 14px 40px rgba(0,0,0,.28)}.layer-context b{display:block;padding:.3rem .5rem .5rem}.layer-context button{display:block;width:100%;padding:.5rem .6rem;border:0;border-radius:.45rem;background:transparent;color:inherit;text-align:left;cursor:pointer}.layer-context button:hover{background:var(--surface-light)}

.screen-question-media{position:relative}.video-question-preview{position:absolute;left:8%;right:8%;bottom:4%;padding:.8rem 1rem;border:1px solid color-mix(in srgb,var(--quiz-theme-accent) 35%,transparent);border-radius:var(--quiz-theme-radius);background:color-mix(in srgb,var(--quiz-video-overlay-bg,#111) var(--quiz-video-overlay-opacity,38%),transparent);backdrop-filter:blur(var(--quiz-video-overlay-blur,14px));color:var(--quiz-video-overlay-text,#fff);box-shadow:0 1rem var(--quiz-video-overlay-shadow-blur,32px) color-mix(in srgb,#000 var(--quiz-video-overlay-shadow-opacity,28%),transparent);font-family:var(--quiz-theme-font-question);text-align:center}.video-question-preview span{display:block;font-family:var(--quiz-theme-font-meta);font-size:.72rem;opacity:.78;margin-bottom:.2rem}.video-question-preview strong{font-size:clamp(.9rem,2vw,1.5rem)}.media-placeholder,.video-placeholder{display:grid;place-items:center;gap:.35rem;width:min(55%,560px);min-height:220px;margin:1rem auto;border:2px dashed color-mix(in srgb,var(--quiz-theme-accent) 55%,transparent);border-radius:var(--quiz-theme-radius);background:color-mix(in srgb,var(--quiz-theme-surface) 45%,transparent);font-size:3rem}.media-placeholder span,.video-placeholder span{font-family:var(--quiz-theme-font-meta);font-size:.95rem;opacity:.75}.question-side{max-width:820px;margin:auto}.commentary-placeholder{pointer-events:none;width:min(760px,92%);margin:1.5rem auto;padding:1.2rem;border-radius:var(--quiz-theme-radius);background:var(--quiz-theme-answer-bg,var(--quiz-theme-answer));color:var(--quiz-theme-answer-text);text-align:left}.phone-preview{pointer-events:none;display:grid;place-items:center;height:100%;padding:1rem}.phone-frame{position:relative;width:min(310px,55%);aspect-ratio:9/18;border-radius:34px;padding:12px;background:#111;box-shadow:0 12px 36px rgba(0,0,0,.35)}.phone-notch{position:absolute;z-index:2;left:50%;top:12px;transform:translateX(-50%);width:34%;height:22px;border-radius:0 0 14px 14px;background:#000}.phone-screen-content{height:100%;border-radius:24px;padding:52px 16px 18px;background:var(--quiz-theme-surface);color:var(--quiz-theme-text);display:flex;flex-direction:column;gap:10px;align-items:stretch}.phone-screen-content h3{margin:20px 0 8px;text-align:center}.phone-screen-content button{border:0;border-radius:12px;padding:10px;background:var(--quiz-theme-answer-bg,var(--quiz-theme-answer));color:var(--quiz-theme-answer-text);font:inherit}
.object-controls label{font-size:.82rem;font-weight:700}.object-flip-control{display:flex;align-items:center;gap:.55rem;font-size:.86rem;font-weight:700;padding:.55rem .65rem;border:1px solid var(--surface-light);border-radius:.6rem}.object-flip-control input{width:1.1rem;height:1.1rem;accent-color:var(--primary)}.object-slider{display:grid;grid-template-columns:minmax(0,1fr) 52px;gap:.5rem;align-items:center;margin-top:.3rem}.object-slider input[type=range],.keyframe-value-slider input[type=range]{width:100%;accent-color:var(--primary);cursor:pointer}.object-slider output,.keyframe-value-slider output{min-width:0;padding:.28rem .4rem;border:1px solid var(--surface-light);border-radius:.4rem;background:var(--surface-light);text-align:center;font-size:.78rem;font-variant-numeric:tabular-nums}.keyframe-value-slider{display:grid;grid-template-columns:minmax(0,1fr) 50px;gap:.35rem;align-items:center}.keyframe-value-slider input[type=range]{min-width:0}.keyframe-row{min-width:0}.keyframe-value-slider output{white-space:nowrap}.system-layer-box span{display:none}

.section-apply-row{display:flex;justify-content:flex-end;gap:.5rem;margin-top:.7rem;padding-top:.65rem;border-top:1px solid var(--surface-light)}.section-apply-status{margin:.35rem 0;padding:.55rem .7rem;border-radius:.5rem;background:color-mix(in srgb,var(--primary) 10%,var(--surface));font-size:.82rem;line-height:1.4}.object-save-row{display:flex;align-items:center;gap:.65rem;flex-wrap:wrap;padding:.65rem;border:1px solid color-mix(in srgb,var(--primary) 22%,var(--surface-light));border-radius:.65rem;background:color-mix(in srgb,var(--primary) 5%,var(--surface))}.object-save-status{font-size:.76rem;opacity:.8}.object-save-status.muted{opacity:.62}
.object-editor-panel{padding:1rem;border:1px solid color-mix(in srgb,var(--primary) 30%,var(--surface-light));border-radius:1rem;background:var(--surface);display:flex;flex-direction:column;gap:.8rem;max-height:calc(100vh - 140px);overflow:auto;box-shadow:0 10px 28px rgba(0,0,0,.12)}
.object-editor-panel .panel-heading{align-items:flex-start}.object-editor-panel .panel-heading h2{margin:0;font-size:1.05rem}.object-editor-panel .panel-heading p{max-width:250px}.object-editor-name{padding:.55rem .7rem;border-radius:.55rem;background:var(--surface-light);font-size:.86rem}.object-grid{grid-template-columns:1fr 1fr}.object-layer-actions{justify-content:flex-start}.object-animation-section{padding:.75rem;border:1px solid var(--surface-light);border-radius:.75rem;background:color-mix(in srgb,var(--primary) 3%,var(--surface))}.object-animation-section h3{margin:.05rem 0 .45rem}.object-keyframe-row{grid-template-columns:minmax(190px,1fr) 34px 34px minmax(180px,1.7fr)}
@media(max-width:900px){.object-editor-panel{max-height:none}.object-grid{grid-template-columns:1fr}.object-keyframe-row{grid-template-columns:minmax(0,1fr) 34px 34px}.object-keyframe-row .key-track{grid-column:1/-1}}



/* v1.0.105 — guard against narrow logical viewport in Windows WebView2 */
  .main { min-width: 0; width: 100%; }
  .topbar > div:not(.top-actions) { min-width: 0; }
  .top-actions { min-width: 0; }
  .layout { width: 100%; min-width: 0; grid-template-columns: minmax(220px, min(25vw, var(--library-width, 300px))) minmax(0, 1fr); }
  .library, .workspace { min-width: 0; }
  @media (max-width: 760px) {
    .main { height: auto; min-height: 100%; overflow: visible; }
    .layout { grid-template-columns: minmax(0, 1fr) !important; grid-template-rows: minmax(180px, 32vh) minmax(0, 1fr); overflow: visible; }
    .library { max-height: 32vh; }
    .workspace { overflow: visible; }
  }

  /* v1.0.28 — компактный dock-интерфейс редактора в духе Photoshop/DaVinci */
@media (min-width: 900px) {
  .layout:has(.editor-panel), .layout:has(.object-editor-panel) {
    grid-template-columns: 250px minmax(0, 1fr);
  }
  .layout:has(.editor-panel) .library {
    max-height: calc(100vh - 120px);
    overflow: auto;
    padding-right: .25rem;
  }
  .layout:has(.editor-panel) .workspace {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 330px;
    grid-template-rows: auto auto minmax(0, 1fr);
    align-content: stretch;
    min-height: 0;
    overflow: hidden;
    column-gap: .8rem;
    row-gap: .65rem;
  }
  .layout:has(.editor-panel) .workspace .canvas-tools,
  .layout:has(.editor-panel) .workspace .screen-tabs {
    grid-column: 1 / -1;
  }
  .layout:has(.editor-panel) .workspace .preview {
    grid-column: 1;
    grid-row: 3;
    min-height: 0;
    height: 100%;
    align-self: stretch;
  }
  .layout:has(.editor-panel) .workspace .editor-panel {
    grid-column: 2;
    grid-row: 3;
    min-width: 0;
    min-height: 0;
    max-height: none;
    height: 100%;
    overflow-x: hidden;
    overflow-y: scroll;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    padding: .7rem;
    gap: .55rem;
    border-radius: .7rem;
    box-shadow: 0 8px 24px rgba(0,0,0,.12);
    scrollbar-width: auto;
    scrollbar-color: var(--primary) var(--surface-light);
  }
  .layout:has(.editor-panel) .workspace .editor-panel::-webkit-scrollbar { width: 12px; }
  .layout:has(.editor-panel) .workspace .editor-panel::-webkit-scrollbar-track { background: var(--surface-light); border-radius: 8px; }
  .layout:has(.editor-panel) .workspace .editor-panel::-webkit-scrollbar-thumb { background: var(--primary); border: 3px solid var(--surface); border-radius: 8px; }
  .layout:has(.editor-panel) .workspace .editor-panel > h2 {
    position: sticky;
    top: -.7rem;
    z-index: 3;
    margin: -.7rem -.7rem .15rem;
    padding: .65rem .7rem;
    background: var(--surface);
    border-bottom: 1px solid var(--surface-light);
  }
  .layout:has(.editor-panel) .workspace .screen-tabs {
    padding: .25rem 0;
    overflow-x: auto;
    flex-wrap: nowrap;
    scrollbar-width: thin;
  }
  .layout:has(.editor-panel) .workspace .screen-tab {
    flex: 0 0 auto;
    padding: .35rem .55rem;
    font-size: .82rem;
  }
  .layout:has(.editor-panel) .workspace .canvas-tools {
    position: static;
    padding: .4rem .55rem;
    gap: .3rem;
    min-height: 34px;
  }
  .layout:has(.editor-panel) .workspace .canvas-tools .editor-mode-note {
    flex: 1 1 180px;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: .78rem;
    opacity: .68;
  }
  .layout:has(.editor-panel) .workspace .tool-btn {
    padding: .3rem .45rem;
    font-size: .78rem;
  }
  .layout:has(.editor-panel) .workspace .preview {
    border-radius: .7rem;
    padding: .7rem 1rem;
  }
  .layout:has(.object-editor-panel) .library {
    max-height: calc(100vh - 120px);
    overflow: hidden;
  }
  .layout:has(.object-editor-panel) .object-editor-panel {
    max-height: calc(100vh - 120px);
    height: 100%;
    box-sizing: border-box;
    padding: .7rem;
    gap: .55rem;
    overflow: auto;
    scrollbar-width: thin;
  }
  .layout:has(.object-editor-panel) .object-editor-panel .object-animation-section {
    padding: .55rem;
  }
  .layout:has(.object-editor-panel) .object-editor-panel .object-grid {
    gap: .45rem;
  }
  .layout:has(.object-editor-panel) .object-editor-panel .timeline-toolbar {
    gap: .4rem;
    margin: .45rem 0;
  }
  .layout:has(.object-editor-panel) .object-editor-panel .timeline-time {
    width: 78px;
  }
}

@media (min-width: 1200px) and (max-height: 850px) {
  .layout:has(.editor-panel) .workspace .editor-panel {
    font-size: .78rem;
  }
  .layout:has(.editor-panel) .workspace .editor-panel .font-panel,
  .layout:has(.editor-panel) .workspace .editor-panel .screen-background-panel {
    padding: .55rem;
  }
  .layout:has(.editor-panel) .workspace .editor-panel .font-panel p,
  .layout:has(.editor-panel) .workspace .editor-panel .font-note,
  .layout:has(.editor-panel) .workspace .editor-panel .panel-heading p {
    display: none;
  }
  .layout:has(.editor-panel) .workspace .editor-panel .font-role-grid {
    gap: .25rem;
    margin: .35rem 0;
  }
  .layout:has(.editor-panel) .workspace .editor-panel .role-btn {
    padding: .35rem .25rem;
    font-size: .76rem;
  }
}

@media (max-width: 1199px) and (min-width: 901px) {
  .layout:has(.editor-panel) .workspace .editor-panel {
    max-height: 38vh;
    overflow: auto;
  }
}

/* v1.0.32 — ручное изменение ширины dock-панелей */
@media (min-width: 900px) {
  .layout:has(.editor-panel),
  .layout:has(.object-editor-panel) {
    grid-template-columns: minmax(220px, var(--library-width, 300px)) minmax(0, 1fr);
    position: relative;
  }

  .layout:has(.editor-panel) .workspace {
    grid-template-columns: minmax(0, 1fr) minmax(280px, var(--inspector-width, 360px));
    position: relative;
  }

  .panel-resizer {
    position: absolute;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 10px;
    border: 0;
    background: transparent;
    cursor: col-resize;
    touch-action: none;
    user-select: none;
  }

  .panel-resizer::before {
    content: "";
    width: 3px;
    height: 42px;
    border-radius: 3px;
    background: var(--surface-light);
    box-shadow: 0 -8px 0 var(--surface-light), 0 8px 0 var(--surface-light);
    opacity: .9;
    transition: opacity .12s, transform .12s, background .12s;
  }

  .panel-resizer:hover::before,
  .panel-resizer:active::before {
    background: var(--primary);
    opacity: 1;
    transform: scaleX(1.35);
  }

  .panel-resizer-library {
    top: 0;
    bottom: 0;
    left: calc(var(--library-width, 300px) + .5rem - 5px);
  }

  .panel-resizer-inspector {
    top: 0;
    bottom: 0;
    right: calc(var(--inspector-width, 360px) + .4rem - 5px);
  }

  .layout:has(.editor-panel) .library,
  .layout:has(.object-editor-panel) .library {
    min-width: 0;
  }

  .layout:has(.editor-panel) .workspace .editor-panel {
    min-width: 0; min-height: 0; max-height: calc(100vh - 145px);
    overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable;
  }
  .layout:has(.object-editor-panel) .workspace {
    display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, var(--inspector-width, 360px)); min-width: 0; overflow: hidden;
  }
  .layout:has(.object-editor-panel) .workspace .object-editor-panel { width: auto; min-width: 0; resize: horizontal; }
}

@media (max-width: 899px) {
  .panel-resizer { display: none; }
}





  /* v1.0.33 — docked block editor, Photoshop/DaVinci-style */
  .editor-panel-heading{display:flex;align-items:flex-start;gap:.8rem}.editor-panel-heading h2{margin:0}.editor-panel-heading p{margin:.2rem 0 0;font-size:.8rem;opacity:.65;line-height:1.35}
  .editor-tabbar{display:flex;align-items:stretch;gap:.35rem;padding:.35rem;border:1px solid var(--surface-light);border-radius:.75rem;background:var(--surface-light);position:sticky;top:0;z-index:25}
  .editor-tab{position:relative;flex:1;min-width:72px;height:48px;border:1px solid transparent;border-radius:.55rem;background:transparent;color:var(--text-primary);cursor:pointer;display:grid;place-items:center;transition:.15s ease}.editor-tab:hover{background:var(--surface)}.editor-tab.active{background:var(--surface);border-color:color-mix(in srgb,var(--primary) 45%,var(--surface-light));box-shadow:0 2px 8px rgba(0,0,0,.12)}
  .editor-tab-icon{font-size:1.1rem;line-height:1}.editor-tab-label{font-size:.78rem;font-weight:800;white-space:nowrap}.editor-tab-dot{position:absolute;bottom:4px;width:4px;height:4px;border-radius:50%;background:transparent}.editor-tab.active .editor-tab-dot{background:var(--primary)}
  .editor-tab-window{min-height:0;flex:1 1 auto;padding:.15rem 0 .2rem;display:flex;flex-direction:column;gap:.8rem;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:auto;scrollbar-color:var(--primary) var(--surface-light)}.editor-tab-window::-webkit-scrollbar{width:12px}.editor-tab-window::-webkit-scrollbar-track{background:var(--surface-light);border-radius:8px}.editor-tab-window::-webkit-scrollbar-thumb{background:var(--primary);border:3px solid var(--surface);border-radius:8px}.editor-tab-window-layers{gap:.75rem}.editor-panel-footer{padding-top:.25rem;border-top:1px solid var(--surface-light);position:sticky;bottom:0;background:var(--surface);z-index:24}
  .editor-tab-window>.screen-background-panel,.editor-tab-window>.font-panel,.editor-tab-window>.layer-panel,.editor-tab-window>.shortcut-help{margin:0}
  .layer-toolbar{display:flex;justify-content:space-between;gap:.6rem;align-items:center;padding:.45rem .55rem;border-bottom:1px solid var(--surface-light);font-size:.72rem;opacity:.72}.layer-toolbar-hint{white-space:nowrap}
  .layer-list{max-height:none;overflow:auto}.layer-row{min-height:42px;border-radius:.45rem;border-color:transparent;background:var(--surface);box-shadow:inset 0 -1px 0 color-mix(in srgb,var(--surface-light) 70%,transparent)}.layer-row:hover{background:var(--surface-light)}.layer-row.selected{outline:2px solid var(--primary);background:color-mix(in srgb,var(--primary) 9%,var(--surface))}.layer-row>span:first-child{display:flex;align-items:center;gap:.45rem;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.layer-row>span:first-child::before{content:"🖼️";font-size:.9rem;flex:0 0 auto}.layer-row-actions{opacity:.8}.layer-row:hover .layer-row-actions,.layer-row.selected .layer-row-actions{opacity:1}
  
  @media(max-width:1199px){.editor-tabbar{position:sticky;top:0}.editor-tab-window{max-height:none}}
  @media(max-width:600px){.editor-tabbar{gap:.2rem}.editor-tab{min-width:42px;height:44px}.editor-tab-label{font-size:.65rem}.editor-tab-icon{font-size:1.05rem}.editor-panel-heading p{display:none}.layer-toolbar{align-items:flex-start;flex-direction:column}.layer-toolbar-hint{white-space:normal}}

/* v1.0.104: устойчивое расположение панелей при DPI/масштабировании Windows. */
.layout { grid-template-columns: minmax(220px, var(--library-width, 300px)) minmax(0, 1fr); }
.layout > .library, .layout > .workspace { min-width: 0; }
.layout > .workspace { width: 100%; }
@media (min-width: 901px) {
  .layout { grid-template-columns: minmax(220px, var(--library-width, 300px)) minmax(0, 1fr) !important; }
  .layout:has(.editor-panel) .workspace { grid-template-columns: minmax(0, 1fr) minmax(260px, var(--inspector-width, 330px)) !important; }
}
@media (max-width: 900px) {
  .layout { grid-template-columns: minmax(0, 1fr) !important; overflow: auto; }
  .layout > .library { max-height: 34vh; min-height: 120px; }
  .layout > .workspace { min-height: 0; overflow: auto; }
}

  .screen-music-question{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1.2rem;text-align:center;padding:3rem}.screen-music-question .music-disc{width:clamp(100px,18vw,230px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;font-size:clamp(3rem,8vw,7rem);color:var(--accent);background:radial-gradient(circle,#17152c 0 12%,var(--accent) 13% 15%,#17152c 16% 45%,var(--surface) 46% 52%,#111 53%);box-shadow:0 0 45px color-mix(in srgb,var(--accent) 40%,transparent);border:3px solid color-mix(in srgb,var(--accent) 65%,white)}.screen-music-question h1{max-width:80%;margin:0}.screen-music-question p{opacity:.8;margin:0}.screen-music-question .music-wave{font-size:clamp(1rem,3vw,2.5rem);letter-spacing:.12em;color:var(--accent);opacity:.9}


/* v1.0.120 — stabilize the visual editor workspace in desktop WebView2. */
@media (min-width: 1100px) {
  .layout:has(.editor-panel), .layout:has(.object-editor-panel) {
    grid-template-columns: minmax(210px, var(--library-width, 250px)) minmax(0, 1fr) !important;
    align-items: start;
  }
  .layout:has(.editor-panel) .workspace, .layout:has(.object-editor-panel) .workspace {
    min-width: 0; width: 100%; box-sizing: border-box;
  }
  .layout:has(.editor-panel) .workspace > *, .layout:has(.object-editor-panel) .workspace > * {
    min-width: 0;
  }
}

/* Видео фона — отдельный декоративный слой: оно не участвует в потоке разметки и не перехватывает ввод. Отрицательный z-index безопасен внутри isolation:isolate у .preview. */
  .visual-editor-canvas { isolation: isolate; }
  .visual-editor-canvas > .theme-video-background {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
    object-fit: var(--quiz-theme-background-fit, cover);
    object-position: center;
    pointer-events: none;
    z-index: -1;
  }

/* Оставлено стандартное расположение панелей; ширину можно менять разделителями. */

  /* v1.3.3: "Сохранить тему" and "Отмена" must stay on screen at any window size or display scale. The editor panel sits
     inside several clipped/limited-height containers (#app and .layout hide overflow), so a sticky footer slid out of
     the window together with the panel. The action bar is now pinned to the window itself. */
  .editor-panel-footer{position:fixed!important;right:1rem;bottom:1rem;z-index:2000;width:auto;max-width:calc(100vw - 2rem);box-sizing:border-box;padding:.45rem .55rem;border:1px solid var(--surface-light);border-radius:.8rem;background:var(--surface);box-shadow:0 10px 30px rgba(0,0,0,.3)}
  .editor-panel-footer .panel-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.5rem}
  .layout:has(.editor-panel) .workspace .editor-panel{padding-bottom:5rem}
  /* "Сохранить изменения" of the object editor stays at the top of its scrolling panel */
  .object-save-row{position:sticky;top:0;z-index:30;box-shadow:0 6px 14px rgba(0,0,0,.18)}
  .edit-only-mine-note{flex:1 1 100%;margin:0 0 .35rem;font-size:.9rem;opacity:.8}
  .color-section{display:grid;gap:.7rem;padding:.8rem;margin-bottom:.8rem;border:1px solid var(--surface-light);border-radius:.7rem;background:color-mix(in srgb,var(--surface) 60%,transparent)}
  .color-section h4{margin:0;font-size:1rem}
  .shadow-presets{display:flex;gap:.4rem;flex-wrap:wrap}
  .range-line{display:grid;grid-template-columns:minmax(8rem,1fr) 2fr 3.2rem;gap:.6rem;align-items:center}
  .range-line input[type=range]{width:100%}
  .range-line output{text-align:right;font-variant-numeric:tabular-nums;opacity:.8}
  .shadow-preview{display:grid;gap:.3rem;padding:1.1rem 1rem;border-radius:.6rem;color:#fff;background:linear-gradient(135deg,#6b8e23,#2f6f9f 55%,#e8c872);font-size:1.15rem}
  .shadow-preview span{font-size:.95rem}

/* Панели визуала не должны перескакивать: библиотека всегда слева, рабочая область справа, ручка-разделитель не занимает ячейку сетки. */
.layout > .panel-resizer { position: absolute; }
@media (min-width: 901px) {
  .layout > .library { grid-column: 1; grid-row: 1; }
  .layout > .workspace { grid-column: 2; grid-row: 1; }
}
</style>
