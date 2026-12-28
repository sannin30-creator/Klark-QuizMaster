<!-- v1.15: editor of the game "Угадай мелодию" with rounds (туры). The author first adds a round and chooses its mechanic, sets it up
     (title, intro, picture, background music, theme, rules of the mechanic) and then fills it with questions. The form of a question is
     built from the description of the mechanic (utils/melodyMechanics.ts): the most important first, then the answer, then the extras. -->
<script lang="ts">
  import { autosave } from "$lib/utils/draft";
  import MelodyPreview from "$lib/components/editor/MelodyPreview.svelte";
  import { describeParts, estimateMelody, formatApproxTime } from "$lib/utils/gameDuration";
  import PackAssetsButton from "$components/editor/PackAssetsButton.svelte";
  import AdminAccess from "$components/editor/AdminAccess.svelte";
  // Background music of the editor, the same as when a quiz is made. It is quieter while the author listens to a fragment.
  let setupMusic: HTMLAudioElement | undefined = $state();
  let gameVolume = $state(1);
  const musicLevel = () => (previewAudio ? 0 : 0.32 * gameVolume);
  function applyGameVolume(value: number) {
    gameVolume = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1));
    if (setupMusic) setupMusic.volume = musicLevel();
  }
  function startSetupMusic() { if (!setupMusic || previewAudio) return; setupMusic.volume = musicLevel(); void setupMusic.play().catch(() => {}); }
  const onVolumeChanged = (event: Event) => applyGameVolume(Number((event as CustomEvent<number>).detail));
  const onStorage = (event: StorageEvent) => { if (event.key === "klark-quizmaster-game-volume" && event.newValue != null) applyGameVolume(Number(event.newValue)); };
  onMount(() => {
    const saved = Number(localStorage.getItem("klark-quizmaster-game-volume"));
    if (Number.isFinite(saved) && localStorage.getItem("klark-quizmaster-game-volume") !== null) applyGameVolume(saved);
    startSetupMusic();
    window.addEventListener("pointerdown", startSetupMusic);
    window.addEventListener("klark-game-volume-changed", onVolumeChanged);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("pointerdown", startSetupMusic);
      window.removeEventListener("klark-game-volume-changed", onVolumeChanged);
      window.removeEventListener("storage", onStorage);
    };
  });
  let developerAccess = $state(typeof sessionStorage !== "undefined" && sessionStorage.getItem("klark-developer-access") === "1");
  import { onDestroy, onMount } from "svelte";
  import Back from "$assets/icons/back.svg?component";
  import Import from "$assets/icons/import.svg?component";
  import Export from "$assets/icons/export.svg?component";
  import stateContext from "$lib/context/state";
  import FloatingModal from "$components/FloatingModal.svelte";
  import ImageStorage from "$components/ImageStorage.svelte";
  import SaveQuizModal from "$components/editor/SaveQuizModal.svelte";
  import HelpTooltip from "$components/editor/HelpTooltip.svelte";
  import GuideDialog from "$lib/components/GuideDialog.svelte";
  import { melodyGuide } from "$lib/guides";
  import { NameFiltering, nameFilterText } from "$api/models";
  import { saveQuizFile } from "$lib/api/http";
  import { acceptUpload, acceptUploadMany } from "$lib/utils/file";
  import { guessMediaMime } from "$lib/utils/mediaMime";
  import { midiOffset, parseMidi } from "$lib/utils/melodyMidi";
  import { MELODY_MAX_QUESTIONS as MAX_QUESTIONS, MAX_MAX_PLAYERS, MIN_MAX_PLAYERS } from "$lib/constants";
  import { readSavedThemes, themeTitle } from "$lib/visualTheme";
  import { melodyTourThemes } from "$lib/utils/melodyTourThemes";
  import { MECHANICS, SECTION_TITLES, getMechanic, selectableMechanics, type FieldDef, type FieldSection, type FieldValue, type MechanicId } from "$lib/utils/melodyMechanics";
  import {
    MELODY_INTRO_MAX, MELODY_ROUND_NAME_MAX, MELODY_SIZE_DANGER, MELODY_SIZE_WARN, countItems, createGroup, createItem, createMelodyBlobV2,
    createPackDefaults, createRound, estimatePackSize, formatBytes, hasGroups, readMelodyArchive, roundItems, textOf, numberOf, validateMelodyPackV2,
    type MelodyGroup, type MelodyItem, type MelodyPackV2, type MelodyRound
  } from "$lib/utils/melodyPackV2";
  import { melodyPackV2 } from "$stores/melodyStore";
  import { imageStore, selectImage } from "$stores/imageStore";
  import { mediaStore, type StoredMedia } from "$stores/mediaStore";
  import { confirmDialog, errorDialog, successDialog } from "$stores/dialogStore.svelte.ts";
  import { recordError, saveErrorLog } from "$stores/errorLogStore";
  import { v4 } from "uuid";

  const appState = stateContext.get();
  const MAX_FILE_BYTES = 100 * 1024 * 1024;
  const AUDIO_ACCEPT = "audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac";
  const VIDEO_ACCEPT = ",video/mp4,video/webm,.mp4,.m4v,.webm";
  const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
  const MIDI_ACCEPT = ".mid,.midi,audio/midi,audio/x-midi";
  const SECTIONS: FieldSection[] = ["main", "answer", "extra"];
  const AUDIO_ADVICE = "Желательно mp3. Рекомендуемая длительность фрагмента 10-15 секунд. Фрагмент готовит автор игры в аудиоредакторе (обрезает и подгоняет громкость сам): программа файл не редактирует, а только помогает собрать из готовых фрагментов удобную игру.";
  const MIDI_ADVICE = "Нужен файл .mid или .midi с одной партией (мелодией). Если партий несколько, берётся та, где больше всего нот. Подготовьте его в музыкальном редакторе заранее.";

  let saveModal = $state(false);
  let guideVisible = $state(false);
  let saveProgress = $state(0);
  let saveStatus = $state("");
  let gameSettingsVisible = $state(false);
  let newRoundVisible = $state(false);
  let roundSettingsVisible = $state(false);
  let roundSettingsId = $state<string | null>(null);
  let activeItemId = $state<string | null>(null);
  let collapsed = $state<Record<string, boolean>>({});
  let previewKey = $state<string | null>(null);
  /** uuid of a MIDI file -> number of its notes (known for the files added in this session) */
  let midiNotes = $state<Record<string, number>>({});

  // ---- derived -----------------------------------------------------------------------------------------------------

  const located = $derived.by((): { round: MelodyRound; group: MelodyGroup; item: MelodyItem } | null => {
    if (!activeItemId) return null;
    for (const round of $melodyPackV2.rounds) for (const group of round.groups) {
      const item = group.items.find((entry) => entry.id === activeItemId);
      if (item) return { round, group, item };
    }
    return null;
  });
  // the time of the game for four teams, to see it while the pack is put together
  const packEstimate = $derived(estimateMelody({ pack: $melodyPackV2, teams: 4 }));
  const settingsRound = $derived($melodyPackV2.rounds.find((round) => round.id === roundSettingsId) ?? null);
  const totalItems = $derived(countItems($melodyPackV2));
  const sizeBytes = $derived(estimatePackSize($melodyPackV2, $mediaStore, $imageStore));
  const sizeLevel = $derived(sizeBytes >= MELODY_SIZE_DANGER ? "danger" : sizeBytes >= MELODY_SIZE_WARN ? "warn" : "ok");
  const sizePercent = $derived(Math.min(100, Math.round((sizeBytes / MELODY_SIZE_DANGER) * 100)));

  const mediaName = (uuid: string) => $mediaStore.find((item) => item.uuid === uuid)?.name ?? "файл не найден";
  const imageName = (uuid: string) => $imageStore.find((item) => item.uuid === uuid)?.name ?? "картинка не найдена";

  function update(change: (pack: MelodyPackV2) => void) {
    melodyPackV2.update((pack) => { change(pack); return { ...pack }; });
  }
  function findItem(pack: MelodyPackV2, itemId: string) {
    for (const round of pack.rounds) for (const group of round.groups) {
      const index = group.items.findIndex((entry) => entry.id === itemId);
      if (index >= 0) return { round, group, index, item: group.items[index] };
    }
    return null;
  }
  function itemCaption(round: MelodyRound, item: MelodyItem, index: number): string {
    const def = getMechanic(round.mechanic);
    const caption = def.itemTitle(item.fields).trim();
    return caption || `${def.itemLabel} ${index + 1}`;
  }
  function clamp(def: FieldDef, raw: unknown): number {
    const n = Number(raw);
    const min = def.min ?? 0;
    const max = def.max ?? Number.MAX_SAFE_INTEGER;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : (typeof def.def === "number" ? def.def : min);
  }

  // ---- files -------------------------------------------------------------------------------------------------------

  async function isMidi(file: File): Promise<boolean> {
    try { return midiOffset(new Uint8Array(await file.slice(0, 80).arrayBuffer())) >= 0; } catch { return false; }
  }

  async function storeMedia(file: File, kind: "audio" | "midi", allowVideo = false): Promise<StoredMedia | null> {
    const isVideo = allowVideo && kind === "audio" && (file.type.startsWith("video/") || /\.(mp4|m4v|webm)$/i.test(file.name));
    if (isVideo) {
      if (file.size > MAX_VIDEO_BYTES) { errorDialog("Видео слишком большое", `«${file.name}» больше ${MAX_VIDEO_BYTES / 1024 / 1024} МБ. Сожмите клип или возьмите отрывок.`); return null; }
      const mime = file.type.startsWith("video/") ? file.type : guessMediaMime(file.name, "video");
      const clip: StoredMedia = { uuid: v4(), name: file.name, size: file.size, mime, kind: "video", blob: new Blob([file], { type: mime }) };
      mediaStore.update((store) => [...store, clip]);
      return clip;
    }
    if (file.size > MAX_FILE_BYTES) {
      errorDialog("Файл слишком большой", `«${file.name}» больше ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} МБ. Для игры достаточно короткого фрагмента песни.`);
      return null;
    }
    if (kind === "midi" && !(await isMidi(file))) {
      errorDialog("Это не MIDI-файл", `«${file.name}» не похож на MIDI. Нужен файл с расширением .mid или .midi.`);
      return null;
    }
    let noteCount = 0;
    if (kind === "midi") {
      try { noteCount = parseMidi(new Uint8Array(await file.arrayBuffer())).length; } catch (error) {
        errorDialog("MIDI-файл не подходит", `«${file.name}»: ${error instanceof Error ? error.message : "файл не читается."}`);
        return null;
      }
    }
    const mime = kind === "midi" ? "audio/midi" : file.type && file.type.startsWith("audio/") ? file.type : guessMediaMime(file.name, "audio");
    const item: StoredMedia = { uuid: v4(), name: file.name, size: file.size, mime, kind: "audio", blob: new Blob([file], { type: mime }) };
    mediaStore.update((store) => [...store, item]);
    if (kind === "midi") midiNotes[item.uuid] = noteCount;
    return item;
  }

  /** "Исполнитель - Название.mp3" -> performer and title */
  function parseFileName(name: string): { artist: string; title: string } {
    const base = name.replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
    const parts = base.split(/\s[-–—]\s/);
    if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(" - ").trim() };
    return { artist: "", title: base };
  }

  // ---- setters -----------------------------------------------------------------------------------------------------

  function setField(itemId: string, key: string, value: FieldValue) {
    update((pack) => { const found = findItem(pack, itemId); if (found) found.group.items[found.index] = { ...found.item, fields: { ...found.item.fields, [key]: value } }; });
  }
  function setRoundProp<K extends "name" | "intro_text" | "intro_image" | "background_audio" | "background_volume" | "theme_id">(roundId: string, key: K, value: MelodyRound[K]) {
    update((pack) => { pack.rounds = pack.rounds.map((entry) => (entry.id === roundId ? { ...entry, [key]: value } : entry)); });
  }
  function setRoundSetting(roundId: string, key: string, value: FieldValue) {
    update((pack) => { pack.rounds = pack.rounds.map((entry) => (entry.id === roundId ? { ...entry, settings: { ...entry.settings, [key]: value } } : entry)); });
  }
  function setGroupName(roundId: string, groupId: string, name: string) {
    update((pack) => { const group = pack.rounds.find((entry) => entry.id === roundId)?.groups.find((entry) => entry.id === groupId); if (group) group.name = name; });
  }

  // ---- rounds ------------------------------------------------------------------------------------------------------

  function addRound(mechanic: MechanicId) {
    const round = createRound(mechanic);
    update((pack) => { pack.rounds = [...pack.rounds, round]; });
    newRoundVisible = false;
    roundSettingsId = round.id;
    roundSettingsVisible = true;
  }

  async function removeRound(round: MelodyRound) {
    const count = roundItems(round).length;
    const ok = await confirmDialog("Удаление тура", `Удалить тур «${round.name.trim() || getMechanic(round.mechanic).title}»${count ? ` вместе с вопросами (${count})` : ""}?`);
    if (!ok) return;
    stopPreview();
    update((pack) => { pack.rounds = pack.rounds.filter((entry) => entry.id !== round.id); });
    if (located && located.round.id === round.id) activeItemId = null;
  }

  function moveRound(round: MelodyRound, direction: -1 | 1) {
    update((pack) => {
      const index = pack.rounds.findIndex((entry) => entry.id === round.id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= pack.rounds.length) return;
      const copy = [...pack.rounds];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      pack.rounds = copy;
    });
  }

  function shuffleList<T>(list: T[]): T[] {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  /** Shuffles the questions inside every group of the round. The prices of a board keep their places (100, 200, ...). */
  function shuffleRound(round: MelodyRound) {
    update((pack) => {
      const target = pack.rounds.find((entry) => entry.id === round.id);
      if (!target) return;
      for (const group of target.groups) {
        const prices = group.items.map((item) => item.fields.price);
        const mixed = shuffleList(group.items);
        if (prices.some((price) => typeof price === "number")) mixed.forEach((item, index) => { item.fields.price = prices[index]; });
        group.items = mixed;
      }
    });
  }

  // ---- groups ------------------------------------------------------------------------------------------------------

  function addGroup(round: MelodyRound) {
    update((pack) => {
      const target = pack.rounds.find((entry) => entry.id === round.id);
      if (target) target.groups = [...target.groups, createGroup(target.mechanic, target.groups.length + 1)];
    });
  }

  async function removeGroup(round: MelodyRound, group: MelodyGroup) {
    const def = getMechanic(round.mechanic);
    if (round.groups.length <= 1) { errorDialog("Нельзя удалить", `В туре должна остаться хотя бы одна запись: ${def.groupLabel?.toLowerCase() ?? "группа"}.`); return; }
    const ok = await confirmDialog(`Удаление: ${def.groupLabel?.toLowerCase() ?? "группа"}`, `Удалить «${group.name.trim() || def.groupLabel}»${group.items.length ? ` вместе с вопросами (${group.items.length})` : ""}?`);
    if (!ok) return;
    stopPreview();
    update((pack) => { const target = pack.rounds.find((entry) => entry.id === round.id); if (target) target.groups = target.groups.filter((entry) => entry.id !== group.id); });
    if (located && located.group.id === group.id) activeItemId = null;
  }

  function moveGroup(round: MelodyRound, group: MelodyGroup, direction: -1 | 1) {
    update((pack) => {
      const target = pack.rounds.find((entry) => entry.id === round.id);
      if (!target) return;
      const index = target.groups.findIndex((entry) => entry.id === group.id);
      const to = index + direction;
      if (index < 0 || to < 0 || to >= target.groups.length) return;
      const copy = [...target.groups];
      [copy[index], copy[to]] = [copy[to], copy[index]];
      target.groups = copy;
    });
  }

  // ---- items -------------------------------------------------------------------------------------------------------

  function limitReached(extra = 1): boolean {
    if (totalItems + extra > $melodyPackV2.max_questions) {
      errorDialog("Достигнут предел", `В игре может быть не больше ${$melodyPackV2.max_questions} вопросов. Увеличить предел можно в «Настройках игры» (не больше ${MAX_QUESTIONS}).`);
      return true;
    }
    return false;
  }

  function addItem(round: MelodyRound, group: MelodyGroup) {
    if (limitReached()) return;
    const item = createItem(round.mechanic, group.items.length);
    update((pack) => { const target = pack.rounds.find((entry) => entry.id === round.id)?.groups.find((entry) => entry.id === group.id); if (target) target.items = [...target.items, item]; });
    activeItemId = item.id;
  }

  /** The first required file field of the mechanic: the melody (or the MIDI) that makes a question. */
  function primaryFile(round: MelodyRound): FieldDef | null {
    return getMechanic(round.mechanic).itemFields.find((def) => (def.kind === "audio" || def.kind === "midi") && def.required) ?? null;
  }

  async function addFiles(round: MelodyRound, group: MelodyGroup) {
    const primary = primaryFile(round);
    if (!primary) return;
    const kind = primary.kind === "midi" ? "midi" : "audio";
    const allowVideo = ["classic", "artist"].includes(round.mechanic) && primary.key === "audio";
    const files = await acceptUploadMany(kind === "midi" ? MIDI_ACCEPT : AUDIO_ACCEPT + (allowVideo ? VIDEO_ACCEPT : ""));
    if (!files || files.length === 0) return;
    let lastId: string | null = null;
    let added = 0;
    for (const file of Array.from(files)) {
      if (limitReached(added + 1)) break;
      const media = await storeMedia(file, kind, allowVideo);
      if (!media) continue;
      const item = createItem(round.mechanic, group.items.length + added);
      item.fields[primary.key] = media.uuid;
      const parsed = parseFileName(file.name);
      if ("answer_title" in item.fields && !textOf(item.fields, "answer_title")) item.fields.answer_title = parsed.title;
      if ("answer_artist" in item.fields && !textOf(item.fields, "answer_artist")) item.fields.answer_artist = parsed.artist;
      update((pack) => { const target = pack.rounds.find((entry) => entry.id === round.id)?.groups.find((entry) => entry.id === group.id); if (target) target.items = [...target.items, item]; });
      lastId = item.id;
      added += 1;
    }
    if (lastId) activeItemId = lastId;
  }

  async function removeItem(round: MelodyRound, item: MelodyItem, index: number) {
    const ok = await confirmDialog("Удаление вопроса", `Удалить «${itemCaption(round, item, index)}»?`);
    if (!ok) return;
    stopPreview();
    update((pack) => { for (const r of pack.rounds) for (const g of r.groups) g.items = g.items.filter((entry) => entry.id !== item.id); });
    if (activeItemId === item.id) activeItemId = null;
  }

  onMount(() => autosave("melody", melodyPackV2, (pack) => !pack.rounds.length && !pack.name.trim(), (pack) => melodyPackV2.set(pack)));

  function chooseMenuMusic(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    const mime = file.type.startsWith("audio/") ? file.type : "audio/mpeg";
    const item = { uuid: crypto.randomUUID(), name: file.name, size: file.size, mime, kind: "audio" as const, blob: new Blob([file], { type: mime }) };
    mediaStore.update((store) => [...store, item]);
    $melodyPackV2.menu_music = item.uuid;
  }

  let previewId = $state<string | null>(null);

  function copyItem(round: MelodyRound, item: MelodyItem) {
    if (limitReached()) return;
    const copy: MelodyItem = { ...structuredClone($state.snapshot(item) as MelodyItem), id: createItem(round.mechanic, 0).id };
    update((pack) => { const found = findItem(pack, item.id); if (found) found.group.items = found.group.items.toSpliced(found.index + 1, 0, copy); });
    activeItemId = copy.id;
  }

  // Dragging a question with the mouse: it takes the place of the question it is dropped on
  let dragged: { id: string; round: string } | null = null;
  function dropOn(roundId: string, targetId: string) {
    const moving = dragged;
    dragged = null;
    if (!moving || moving.round !== roundId || moving.id === targetId) return;
    update((pack) => {
      const from = findItem(pack, moving.id);
      const to = findItem(pack, targetId);
      if (!from || !to) return;
      const item = from.group.items[from.index];
      from.group.items = from.group.items.toSpliced(from.index, 1);
      to.group.items = to.group.items.toSpliced(to.index, 0, item);
    });
  }

  // Check of the pack before the game
  let problems = $state<{ text: string; itemId: string | null }[] | null>(null);
  function checkPack() {
    const list: { text: string; itemId: string | null }[] = [];
    const files = new Set($mediaStore.map((media) => media.uuid));
    if (!$melodyPackV2.name.trim()) list.push({ text: "Не задано название игры", itemId: null });
    if (!$melodyPackV2.rounds.length) list.push({ text: "В игре нет туров", itemId: null });
    $melodyPackV2.rounds.forEach((round, r) => {
      const def = getMechanic(round.mechanic);
      const items = roundItems(round);
      if (!items.length) list.push({ text: `Тур ${r + 1}: нет вопросов`, itemId: null });
      items.forEach((item, i) => {
        const add = (problem: string) => list.push({ text: `Тур ${r + 1}, вопрос ${i + 1}: ${problem}`, itemId: item.id });
        for (const field of def.itemFields) {
          if (field.showIf && (item.fields[field.showIf.key] === true) !== field.showIf.value) continue;
          const value = item.fields[field.key];
          const empty = value === null || value === undefined || (typeof value === "string" && !value.trim());
          if (field.required && empty) add(`не заполнено «${field.label}»`);
          else if (field.kind === "audio" && typeof value === "string" && value && !files.has(value)) add(`пропал файл «${field.label}»`);
          if (field.key === "clip_seconds" && typeof value === "number" && value > 0 && value < 5) add(`слишком короткий фрагмент (${value} сек.)`);
        }
      });
    });
    problems = list;
  }

  function moveItem(itemId: string, direction: -1 | 1) {
    update((pack) => {
      const found = findItem(pack, itemId);
      if (!found) return;
      const to = found.index + direction;
      if (to < 0 || to >= found.group.items.length) return;
      const copy = [...found.group.items];
      [copy[found.index], copy[to]] = [copy[to], copy[found.index]];
      found.group.items = copy;
    });
  }

  /** Moves a question into another category / set / round of the same mechanic. */
  function moveItemToGroup(itemId: string, targetGroupId: string) {
    if (!targetGroupId) return;
    update((pack) => {
      const found = findItem(pack, itemId);
      if (!found) return;
      const target = pack.rounds.flatMap((round) => round.groups).find((group) => group.id === targetGroupId);
      if (!target || target.id === found.group.id) return;
      found.group.items = found.group.items.filter((entry) => entry.id !== itemId);
      target.items = [...target.items, found.item];
    });
  }

  function moveTargets(round: MelodyRound) {
    const result: { id: string; label: string }[] = [];
    for (const other of $melodyPackV2.rounds) {
      if (other.mechanic !== round.mechanic) continue;
      for (const group of other.groups) {
        result.push({ id: group.id, label: `${other.name.trim() || getMechanic(other.mechanic).title}${hasGroups(other) ? ` / ${group.name.trim() || getMechanic(other.mechanic).groupLabel}` : ""}` });
      }
    }
    return result;
  }

  async function pickFile(itemId: string, def: FieldDef) {
    if (def.kind === "image") {
      const image = await selectImage();
      if (image) setField(itemId, def.key, image.uuid);
      return;
    }
    const kind = def.kind === "midi" ? "midi" : "audio";
    const allowVideo = def.key === "audio" ? ["classic", "artist"].includes(findItem($melodyPackV2, itemId)?.round.mechanic ?? "") : false;
    const file = await acceptUpload(kind === "midi" ? MIDI_ACCEPT : AUDIO_ACCEPT + (allowVideo ? VIDEO_ACCEPT : ""));
    if (!file) return;
    const media = await storeMedia(file, kind, allowVideo);
    if (!media) return;
    stopPreview();
    setField(itemId, def.key, media.uuid);
  }

  async function pickStartImage() {
    const image = await selectImage();
    if (image) update((pack) => { pack.start_image = image.uuid; });
  }

  async function pickRoundMedia(round: MelodyRound, what: "image" | "audio") {
    if (what === "image") {
      const image = await selectImage();
      if (image) setRoundProp(round.id, "intro_image", image.uuid);
      return;
    }
    const file = await acceptUpload(AUDIO_ACCEPT);
    if (!file) return;
    const media = await storeMedia(file, "audio");
    if (!media) return;
    stopPreview();
    setRoundProp(round.id, "background_audio", media.uuid);
  }

  // ---- listening ---------------------------------------------------------------------------------------------------

  let previewAudio: HTMLAudioElement | null = null;
  let previewUrl: string | null = null;
  let previewTimer: ReturnType<typeof setTimeout> | null = null;

  function stopPreview() {
    if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
    if (previewAudio) { previewAudio.pause(); previewAudio = null; }
    if (setupMusic) setupMusic.volume = 0.32 * gameVolume;
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    previewKey = null;
  }

  async function togglePreview(key: string, uuid: string, startSeconds = 0, clipSeconds = 0, volume = 1) {
    if (previewKey === key) { stopPreview(); return; }
    stopPreview();
    const media = $mediaStore.find((item) => item.uuid === uuid);
    if (!media) { errorDialog("Нет файла", "Добавьте файл заново."); return; }
    previewUrl = URL.createObjectURL(media.blob);
    const audio = new Audio(previewUrl);
    audio.volume = Math.min(1, Math.max(0, volume));
    previewAudio = audio;
    previewKey = key;
    if (setupMusic) setupMusic.volume = 0;
    audio.onended = () => stopPreview();
    try {
      audio.currentTime = Math.max(0, startSeconds);
      await audio.play();
      if (clipSeconds > 0) previewTimer = setTimeout(stopPreview, clipSeconds * 1000);
    } catch {
      stopPreview();
      errorDialog("Не удалось воспроизвести", "Браузер не смог проиграть этот файл. Проверьте, что это MP3, WAV, OGG или M4A.");
    }
  }

  onDestroy(stopPreview);

  // ---- game settings -----------------------------------------------------------------------------------------------

  function normalizeGameSettings() {
    update((pack) => {
      const players = Math.round(Number(pack.max_players));
      pack.max_players = Number.isFinite(players) ? Math.min(MAX_MAX_PLAYERS, Math.max(MIN_MAX_PLAYERS, players)) : MIN_MAX_PLAYERS;
      const questions = Math.round(Number(pack.max_questions));
      pack.max_questions = Number.isFinite(questions) ? Math.min(MAX_QUESTIONS, Math.max(1, questions)) : MAX_QUESTIONS;
    });
  }

  // ---- open / save -------------------------------------------------------------------------------------------------

  async function openPack() {
    const file = await acceptUpload(".quizler");
    if (!file) return;
    try {
      const loaded = await readMelodyArchive(file);
      stopPreview();
      melodyPackV2.set(loaded);
      activeItemId = roundItems(loaded.rounds[0] ?? createRound("classic"))[0]?.id ?? null;
    } catch (error) {
      recordError("Не удалось открыть пак мелодий", error, { fileName: file.name });
      errorDialog("Не удалось открыть пак", error instanceof Error ? error.message : "Файл повреждён или имеет неверный формат");
    }
  }

  async function newPack() {
    if ($melodyPackV2.rounds.length > 0 || $melodyPackV2.name.trim()) {
      const ok = await confirmDialog("Новый пак", "Текущий пак будет закрыт. Несохранённые изменения пропадут. Продолжить?");
      if (!ok) return;
    }
    stopPreview();
    melodyPackV2.set(createPackDefaults());
    imageStore.set([]);
    mediaStore.set([]);
    activeItemId = null;
  }

  function problemsText(problems: string[]): string {
    const shown = problems.slice(0, 8).map((line) => `• ${line}`).join("\n");
    return problems.length > 8 ? `${shown}\n…и ещё ${problems.length - 8}` : shown;
  }

  function startSave() {
    const problems = validateMelodyPackV2($melodyPackV2, $mediaStore, $imageStore);
    if (problems.length > 0) { errorDialog("Нельзя сохранить пак", problemsText(problems)); return; }
    saveModal = true;
  }

  async function saveExport(folder: string, fileName: string, authorNick: string) {
    const problems = validateMelodyPackV2($melodyPackV2, $mediaStore, $imageStore);
    if (problems.length > 0) throw new Error(problemsText(problems));
    if (authorNick.trim()) update((pack) => { pack.author_nick = authorNick.trim(); });
    let stage = "Подготовка аудио и изображений";
    saveProgress = 0;
    saveStatus = stage;
    try {
      const blob = await createMelodyBlobV2($melodyPackV2, $imageStore, $mediaStore, (percent) => {
        saveProgress = percent;
        saveStatus = percent < 100 ? "Подготовка файла…" : "Передача файла на сохранение…";
      });
      stage = "Запись файла в выбранную папку";
      saveStatus = stage;
      const path = await saveQuizFile(blob, folder, fileName, (percent) => { saveProgress = percent; saveStatus = "Сохранение файла…"; });
      successDialog("Пак мелодий сохранён", `Файл сохранён:\n${path}`);
    } catch (error) {
      recordError("Не удалось сохранить пак мелодий", error, { stage, fileName, rounds: $melodyPackV2.rounds.length, items: totalItems });
      saveStatus = `Ошибка: ${stage}`;
      throw new Error(`${stage}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const themeList = () => [...melodyTourThemes(), ...readSavedThemes()];
  // Another question chosen: its settings are shown from the top
  let editorEl = $state<HTMLElement>();
  $effect(() => { void activeItemId; if (editorEl) editorEl.scrollTop = 0; });
</script>

<main class="melody-editor">
  <header class="top">
    <button class="btn btn--icon" onclick={appState.setHome}><Back /><span>Назад</span></button>
    <button class="btn btn--icon" onclick={openPack}><Import /><span>Открыть пак</span></button>
    <button data-tour="md-save" class="btn btn--icon" onclick={startSave}><Export /><span>Сохранить пак...</span></button>
    <button class="btn btn--icon" onclick={newPack}><span>＋ Новый пак</span></button>
    <button class="btn btn--icon" onclick={saveErrorLog}><span>🛠 Журнал ошибок</span></button>
    <button class="btn btn--icon" type="button" onclick={() => (guideVisible = true)} title="Пошаговая инструкция по созданию пака"><span>📘 Инструкция</span></button>
    <button data-tour="md-settings" class="btn btn--icon" type="button" onclick={() => (gameSettingsVisible = true)}><span>⚙ Настройки игры</span></button>
    <button data-tour="md-check" class="btn btn--icon" type="button" onclick={checkPack}><span>✅ Проверить пак</span></button>
    {#if developerAccess}<PackAssetsButton accept=".quizler" />{/if}
  </header>

  <div class="layout">
    <!-- LEFT: counters and the rounds with their questions -->
    <aside class="side" data-tour="md-side">
      <section class="card">
        <h2>🎵 {$melodyPackV2.name.trim() || "Новая игра «Угадай мелодию»"}</h2>
          <p class="hint" title={describeParts(packEstimate)}>⏱ Примерное время игры (4 команды): <strong>{formatApproxTime(packEstimate.seconds)}</strong></p>
        <div class="stat-row">
          <span>Вопросов</span>
          <b class:over={totalItems > $melodyPackV2.max_questions}>{totalItems} из {$melodyPackV2.max_questions}</b>
        </div>
        <div class="stat-row"><span>Игроков не больше</span><b>{$melodyPackV2.max_players}</b></div>
        <div class="size-box" class:size-box--warn={sizeLevel === "warn"} class:size-box--danger={sizeLevel === "danger"}>
          <div class="stat-row"><span>Размер пака</span><b>{formatBytes(sizeBytes)}</b></div>
          <div class="size-bar"><div class="size-fill" style={`width:${sizePercent}%`}></div></div>
          {#if sizeLevel === "warn"}
            <p class="size-note">Пак получается тяжёлым: он дольше сохраняется и загружается. Сожмите mp3 (128 кбит/с достаточно) или обрежьте длинные файлы.</p>
          {:else if sizeLevel === "danger"}
            <p class="size-note">Очень большой пак (больше {formatBytes(MELODY_SIZE_DANGER)}): возможны долгая загрузка и ошибки на слабом компьютере. Рекомендуем сжать музыку.</p>
          {/if}
        </div>
        <button data-tour="md-round" class="btn btn--primary" onclick={() => (newRoundVisible = true)}>📁 Новый тур</button>
      </section>

      {#each $melodyPackV2.rounds as round, roundIndex (round.id)}
        {@const def = getMechanic(round.mechanic)}
        <section class="round">
          <header class="round-head">
            <button class="round-title" type="button" onclick={() => (collapsed[round.id] = !collapsed[round.id])} title="Свернуть или развернуть тур">
              <span>{collapsed[round.id] ? "▸" : "▾"}</span>
              <span class="round-icon">{def.icon}</span>
              <span class="round-name"><b>{roundIndex + 1}. {round.name.trim() || def.title}</b><small>{def.title} · вопросов {roundItems(round).length}{def.groupLabel ? ` · ${def.groupLabelPlural?.toLowerCase()} ${round.groups.length}` : ""}</small></span>
            </button>
            <div class="tools">
              <button class="mini" type="button" title="Настройки тура" onclick={() => { roundSettingsId = round.id; roundSettingsVisible = true; }}>⚙</button>
              <button class="mini" type="button" title="Перемешать вопросы внутри тура" onclick={() => shuffleRound(round)}>🔀</button>
              <button class="mini" type="button" title="Тур выше" disabled={roundIndex === 0} onclick={() => moveRound(round, -1)}>▲</button>
              <button class="mini" type="button" title="Тур ниже" disabled={roundIndex === $melodyPackV2.rounds.length - 1} onclick={() => moveRound(round, 1)}>▼</button>
              <button class="mini mini--danger" type="button" title="Удалить тур" onclick={() => removeRound(round)}>🗑</button>
            </div>
          </header>

          {#if !collapsed[round.id]}
            {#each round.groups as group, groupIndex (group.id)}
              {#if def.groupLabel}
                <div class="group-head">
                  <input class="input group-name" maxlength="60" value={group.name} placeholder={`${def.groupLabel} (название)`} oninput={(event) => setGroupName(round.id, group.id, event.currentTarget.value)} />
                  <div class="tools">
                    <button class="mini" type="button" title="Выше" disabled={groupIndex === 0} onclick={() => moveGroup(round, group, -1)}>▲</button>
                    <button class="mini" type="button" title="Ниже" disabled={groupIndex === round.groups.length - 1} onclick={() => moveGroup(round, group, 1)}>▼</button>
                    <button class="mini mini--danger" type="button" title="Удалить" onclick={() => removeGroup(round, group)}>🗑</button>
                  </div>
                </div>
              {/if}
              <ul class="item-list">
                {#each group.items as item, itemIndex (item.id)}
                  <li draggable="true" ondragstart={(event) => { dragged = { id: item.id, round: round.id }; event.dataTransfer?.setData("text/plain", item.id); }} ondragover={(event) => event.preventDefault()} ondrop={(event) => { event.preventDefault(); dropOn(round.id, item.id); }} class:active={activeItemId === item.id}>
                    <button class="item-pick" type="button" onclick={() => (activeItemId = item.id)}>
                      <span class="item-num">{itemIndex + 1}</span>
                      <span class="item-name">{itemCaption(round, item, itemIndex)}{#if typeof item.fields.price === "number"} <small>· {item.fields.price}</small>{/if}</span>
                    </button>
                    <button class="mini" type="button" title="Выше" disabled={itemIndex === 0} onclick={() => moveItem(item.id, -1)}>▲</button>
                    <button class="mini" type="button" title="Ниже" disabled={itemIndex === group.items.length - 1} onclick={() => moveItem(item.id, 1)}>▼</button>
                    <button class="mini mini--danger" type="button" title="Удалить" onclick={() => removeItem(round, item, itemIndex)}>🗑</button>
                  </li>
                {/each}
              </ul>
              <div class="add-row">
                <button class="btn" type="button" onclick={() => addItem(round, group)}>＋ {def.itemLabel}</button>
                {#if primaryFile(round)}<button class="btn" type="button" onclick={() => addFiles(round, group)}>📂 Добавить файлы…</button>{/if}
              </div>
            {/each}
            {#if def.groupLabel}
              <div class="add-row"><button class="btn" type="button" onclick={() => addGroup(round)}>＋ {def.groupLabel}</button></div>
              {#if round.mechanic === "marathon"}<p class="hint">Игроков в игре не больше, чем наборов. Если игроков окажется больше, тур будет пропущен.</p>{/if}
            {/if}
          {/if}
        </section>
      {/each}

      {#if $melodyPackV2.rounds.length === 0}
        <section class="card empty"><h3>В игре пока нет туров</h3><p class="hint">Нажмите «Новый тур», выберите механику тура и настройте его. Потом наполните тур вопросами.</p></section>
      {/if}
    </aside>

    <!-- RIGHT: the question that is chosen -->
    <section class="editor" data-tour="md-editor" bind:this={editorEl}>
      {#if located}
        {@const round = located.round}
        {@const def = getMechanic(round.mechanic)}
        {@const item = located.item}
        {@const position = located.group.items.findIndex((entry) => entry.id === item.id)}
        <div class="card">
          <div class="editor-head">
            <div>
              <small>{def.icon} {round.name.trim() || def.title}{def.groupLabel ? ` · ${located.group.name.trim() || def.groupLabel}` : ""}</small>
              <h2>{def.itemLabel} {position + 1}</h2>
            </div>
            <div class="tools">
              {#if moveTargets(round).length > 1}
                <select class="input" title="Перенести вопрос" onchange={(event) => { moveItemToGroup(item.id, event.currentTarget.value); event.currentTarget.value = ""; }}>
                  <option value="">Перенести в…</option>
                  {#each moveTargets(round) as target (target.id)}{#if target.id !== located.group.id}<option value={target.id}>{target.label}</option>{/if}{/each}
                </select>
              {/if}
              <button class="btn" type="button" onclick={() => copyItem(round, item)}>📄 Копировать вопрос</button>
              <button class="btn" type="button" onclick={() => { stopPreview(); previewId = item.id; }}>👁 Как на проекторе</button>
              <button class="btn btn--danger" type="button" onclick={() => removeItem(round, item, position)}>🗑 Удалить</button>
            </div>
          </div>
          <p class="hint"><b>Правила тура:</b> {def.rules}</p>
        </div>

        {#each SECTIONS as section (section)}
          {@const defs = def.itemFields.filter((field) => field.section === section && (!field.showIf || (item.fields[field.showIf.key] === true) === field.showIf.value))}
          {#if defs.length > 0}
            <div class="card">
              <h3>{SECTION_TITLES[section]}</h3>
              {#each defs as field (field.key)}
                {@const value = item.fields[field.key]}
                <div class="field">
                  {#if field.kind === "bool"}
                    <label class="check"><input type="checkbox" checked={value === true} onchange={(event) => setField(item.id, field.key, event.currentTarget.checked)} /> <span>{field.label}</span></label>
                  {:else}
                    <span class="fname">{field.label}{#if field.required}<b class="req"> *</b>{/if}</span>
                    {#if field.kind === "text"}
                      <input class="input" maxlength={field.maxLength} placeholder={field.placeholder ?? ""} value={typeof value === "string" ? value : ""} oninput={(event) => setField(item.id, field.key, event.currentTarget.value)} />
                    {:else if field.kind === "textarea"}
                      <textarea class="input" rows="3" maxlength={field.maxLength} placeholder={field.placeholder ?? ""} value={typeof value === "string" ? value : ""} oninput={(event) => setField(item.id, field.key, event.currentTarget.value)}></textarea>
                    {:else if field.kind === "number"}
                      <input class="input num" type="number" min={field.min} max={field.max} value={typeof value === "number" ? value : ""} oninput={(event) => { const n = Number(event.currentTarget.value); if (Number.isFinite(n)) setField(item.id, field.key, n); }} onchange={(event) => { const fixed = clamp(field, event.currentTarget.value); event.currentTarget.value = String(fixed); setField(item.id, field.key, fixed); }} />
                    {:else}
                      <div class="media-row">
                        <button class="btn" type="button" onclick={() => pickFile(item.id, field)}>{field.kind === "image" ? (value ? "🖼 Заменить" : "🖼 Выбрать картинку") : field.kind === "midi" ? (value ? "🎹 Заменить MIDI" : "🎹 Добавить MIDI") : (value ? "🎵 Заменить файл" : "🎵 Добавить файл")}</button>
                        {#if typeof value === "string" && value}
                          <span class="media-name">{field.kind === "image" ? imageName(value) : mediaName(value)}{#if field.kind === "midi" && midiNotes[value]} · нот: {midiNotes[value]}{/if}</span>
                          {#if field.kind === "audio"}
                            <button class="btn" type="button" onclick={() => togglePreview(`${item.id}:${field.key}`, value, field.key === "audio" ? (item.fields.full_song === true ? 0 : numberOf(item.fields, "start_seconds")) : item.fields.answer_full === false ? numberOf(item.fields, "answer_start") : 0, field.key === "audio" ? (item.fields.full_song === true ? 0 : numberOf(item.fields, "clip_seconds")) : item.fields.answer_full === false ? numberOf(item.fields, "answer_clip") : 0)}>{previewKey === `${item.id}:${field.key}` ? "⏹ Стоп" : "▶ Слушать"}</button>
                          {/if}
                          <button class="btn" type="button" onclick={() => setField(item.id, field.key, null)}>Убрать</button>
                        {/if}
                      </div>
                    {/if}
                  {/if}
                  {#if field.help}<small class="help">{field.help}</small>{/if}
                  {#if field.kind === "audio"}<small class="help help--advice">{AUDIO_ADVICE}</small>{:else if field.kind === "midi"}<small class="help help--advice">{MIDI_ADVICE}</small>{/if}
                </div>
              {/each}
            </div>
          {/if}
        {/each}
      {:else}
        <div class="card empty">
          <h2>Выберите вопрос</h2>
          <p class="hint">Порядок работы: 1. «Новый тур» и выбор механики. 2. Настройка тура (название, подводка, музыка, тема, правила механики). 3. Вопросы тура: сначала главное, потом правильный ответ, потом дополнительное.</p>
        </div>
      {/if}
    </section>
  </div>
</main>

<audio bind:this={setupMusic} src="/media/Transcendence-chosic.com_.mp3" loop preload="auto" aria-hidden="true"></audio>
<AdminAccess bind:active={developerAccess} />

<!-- choice of the mechanic of a new round -->
<FloatingModal bind:visible={newRoundVisible}>
  <div class="modal">
    <h2>Выберите механику тура</h2>
    <p class="hint">Механику потом не поменять, но тур можно удалить и создать заново.</p>
    <div class="mech-grid">
      {#each selectableMechanics() as mechanic (mechanic.id)}
        <button class="mech-card" type="button" onclick={() => addRound(mechanic.id)}>
          <span class="mech-icon">{mechanic.icon}</span>
          <b>{mechanic.title}</b>
          <small>{mechanic.summary}</small>
        </button>
      {/each}
    </div>
  </div>
</FloatingModal>

<!-- settings of a round -->
<FloatingModal bind:visible={roundSettingsVisible}>
  {#if settingsRound}
    {@const round = settingsRound}
    {@const def = getMechanic(round.mechanic)}
    <div class="modal">
      <h2>{def.icon} Настройки тура</h2>
      <p class="hint"><b>{def.title}.</b> {def.summary}</p>

      <label class="field"><span class="fname">Название тура <b class="req">*</b></span>
        <input class="input" maxlength={MELODY_ROUND_NAME_MAX} value={round.name} oninput={(event) => setRoundProp(round.id, "name", event.currentTarget.value)} />
      </label>

      {#each def.roundFields as field (field.key)}
        {@const value = round.settings[field.key]}
        <div class="field">
          {#if field.kind === "bool"}
            <label class="check"><input type="checkbox" checked={value === true} onchange={(event) => setRoundSetting(round.id, field.key, event.currentTarget.checked)} /> <span>{field.label}</span></label>
          {:else}
            <span class="fname">{field.label}</span>
            <input class="input num" type="number" min={field.min} max={field.max} value={typeof value === "number" ? value : ""} oninput={(event) => { const n = Number(event.currentTarget.value); if (Number.isFinite(n)) setRoundSetting(round.id, field.key, n); }} onchange={(event) => { const fixed = clamp(field, event.currentTarget.value); event.currentTarget.value = String(fixed); setRoundSetting(round.id, field.key, fixed); }} />
          {/if}
          {#if field.help}<small class="help">{field.help}</small>{/if}
        </div>
      {/each}

      <label class="field"><span class="fname">Визуальная тема тура</span>
        <select class="input" value={round.theme_id} onchange={(event) => setRoundProp(round.id, "theme_id", event.currentTarget.value)}>
          <option value="">Как в игре (по умолчанию)</option>
          {#each themeList() as theme (theme.id)}<option value={theme.id}>{themeTitle(theme)}</option>{/each}
        </select>
      </label>

      <label class="field"><span class="fname">Подводка тура (прочитает ведущий)</span>
        <textarea class="input" rows="4" maxlength={MELODY_INTRO_MAX} value={round.intro_text} oninput={(event) => setRoundProp(round.id, "intro_text", event.currentTarget.value)}></textarea>
        <small class="help">Если оставить поле пустым, слайд подводки на проекторе не показывается. Правила тура появятся на экране автоматически после подводки.</small>
      </label>

      <div class="field"><span class="fname">Картинка к подводке</span>
        <div class="media-row">
          <button class="btn" type="button" onclick={() => pickRoundMedia(round, "image")}>{round.intro_image ? "🖼 Заменить" : "🖼 Выбрать картинку"}</button>
          {#if round.intro_image}<span class="media-name">{imageName(round.intro_image)}</span><button class="btn" type="button" onclick={() => setRoundProp(round.id, "intro_image", null)}>Убрать</button>{/if}
        </div>
      </div>

      <div class="field"><span class="fname">Фоновая музыка тура</span>
        <div class="media-row">
          <button class="btn" type="button" onclick={() => pickRoundMedia(round, "audio")}>{round.background_audio ? "🎵 Заменить" : "🎵 Добавить файл"}</button>
          {#if round.background_audio}
            <span class="media-name">{mediaName(round.background_audio)}</span>
            <button class="btn" type="button" onclick={() => togglePreview(`${round.id}:bg`, round.background_audio ?? "", 0, 0, round.background_volume / 100)}>{previewKey === `${round.id}:bg` ? "⏹ Стоп" : "▶ Слушать"}</button>
            <button class="btn" type="button" onclick={() => { stopPreview(); setRoundProp(round.id, "background_audio", null); }}>Убрать</button>
          {/if}
        </div>
        <label class="volume-row"><span>Громкость: {round.background_volume}%</span>
          <input type="range" min="0" max="100" step="5" value={round.background_volume} oninput={(event) => { const v = Number(event.currentTarget.value); setRoundProp(round.id, "background_volume", v); if (previewAudio) previewAudio.volume = v / 100; }} />
        </label>
        <small class="help">Звучит во время подводки и правил тура и повторяется по кругу.</small>
        <small class="help help--advice">{AUDIO_ADVICE}</small>
      </div>

      <div class="modal-actions"><button class="btn btn--primary" type="button" onclick={() => { stopPreview(); roundSettingsVisible = false; }}>Готово</button></div>
    </div>
  {/if}
</FloatingModal>

<!-- settings of the whole game -->
<FloatingModal bind:visible={gameSettingsVisible}>
  <div class="modal">
    <h2>⚙ Настройки игры</h2>
    <label class="field"><span class="fname">Название игры <b class="req">*</b></span>
      <input class="input" maxlength="70" bind:value={$melodyPackV2.name} placeholder="Например: Хиты 90-х" />
    </label>
    <label class="field"><span class="fname">Описание</span>
      <input class="input" maxlength="150" bind:value={$melodyPackV2.description} placeholder="Кратко об игре" />
    </label>
    <div class="field"><span class="fname">Заставка в начале игры (картинка)</span>
      <div class="row">
        <button class="btn" type="button" onclick={pickStartImage}>{$melodyPackV2.start_image ? "🖼 Заменить" : "🖼 Выбрать картинку"}</button>
        {#if $melodyPackV2.start_image}<span class="media-name">{imageName($melodyPackV2.start_image)}</span><button class="btn" type="button" onclick={() => update((pack) => { pack.start_image = null; })}>Убрать</button>{/if}
      </div>
    </div>
    <label class="field"><span class="fname">Максимум игроков <HelpTooltip id="melody-max-players" text={`От ${MIN_MAX_PLAYERS} до ${MAX_MAX_PLAYERS}. Как в викторине: больше участников подключиться не сможет.`} /></span>
      <input class="input num" type="number" min={MIN_MAX_PLAYERS} max={MAX_MAX_PLAYERS} bind:value={$melodyPackV2.max_players} onchange={normalizeGameSettings} />
    </label>
    <label class="field"><span class="fname">Максимум вопросов в игре <HelpTooltip id="melody-max-questions" text={`Не больше ${MAX_QUESTIONS}. Считаются все вопросы всех туров.`} /></span>
      <input class="input num" type="number" min="1" max={MAX_QUESTIONS} bind:value={$melodyPackV2.max_questions} onchange={normalizeGameSettings} />
    </label>
        <label class="field"><span>Фоновая мелодия заставки на проекторе</span><input type="file" accept="audio/*" onchange={chooseMenuMusic} /></label>
        {#if $melodyPackV2.menu_music}<button class="btn" type="button" onclick={() => ($melodyPackV2.menu_music = "")}>Убрать мелодию «{$mediaStore.find((item) => item.uuid === $melodyPackV2.menu_music)?.name ?? "файл"}»</button>{/if}
    <label class="field"><span class="fname">Фильтрация имён игроков <HelpTooltip id="melody-name-filtering" text="Как в викторине: отсекает нежелательные имена участников." /></span>
      <select class="input" bind:value={$melodyPackV2.filtering}>
        {#each Object.values(NameFiltering) as value (value)}
          <option {value}>{({ None: "Без фильтрации", Low: "Низкая", Medium: "Средняя", High: "Высокая" } as Record<string, string>)[value]}: {nameFilterText[value]}</option>
        {/each}
      </select>
    </label>
    <div class="modal-actions"><button class="btn btn--primary" type="button" onclick={() => { normalizeGameSettings(); gameSettingsVisible = false; }}>Готово</button></div>
  </div>
</FloatingModal>

<GuideDialog guide={melodyGuide} bind:open={guideVisible} />
<ImageStorage />
<SaveQuizModal bind:visible={saveModal} initialName={$melodyPackV2.name || "Новый пак мелодий"} existingAuthorNick={$melodyPackV2.author_nick} progress={saveProgress} status={saveStatus} onSave={saveExport} />

{#if previewId}<MelodyPreview itemId={previewId} onClose={() => (previewId = null)} />{/if}

{#if problems}
  <div class="check-back">
    <div class="card check-box" role="dialog" aria-label="Проверка пака">
      <h2>{problems.length ? `Найдено замечаний: ${problems.length}` : "Замечаний нет, пак готов к игре"}</h2>
      {#each problems as problem}
        <button class="btn" type="button" disabled={!problem.itemId} onclick={() => { activeItemId = problem!.itemId; problems = null; }}>{problem.text}</button>
      {/each}
      <button class="btn btn--primary" type="button" onclick={() => (problems = null)}>Закрыть</button>
    </div>
  </div>
{/if}

<style>
  .check-back { position: fixed; inset: 0; z-index: 10002; display: grid; place-items: center; background: #0008; }
  .check-box { width: min(40rem, 90vw); max-height: 80vh; overflow-y: auto; }
  .melody-editor { height: 100%; overflow-y: auto; padding: 1rem 1rem 5rem; box-sizing: border-box; display: flex; flex-direction: column; gap: 1rem; }
  .top { display: flex; gap: 0.6rem; flex-wrap: wrap; }
  .layout { display: grid; grid-template-columns: 26rem minmax(0, 1fr); gap: 1rem; align-items: start; }
  .side, .editor { display: grid; gap: 0.8rem; align-content: start; min-width: 0; }
  .side { width: 26rem; max-width: 100%; overflow: hidden; }
  .card { background: var(--surface); border: 1px solid var(--surface-light); border-radius: 0.8rem; padding: 1rem; display: grid; gap: 0.7rem; }
  .card h2, .card h3 { margin: 0; }
  .stat-row { display: flex; justify-content: space-between; gap: 0.6rem; }
  .over { color: #e5484d; }
  .size-box { display: grid; gap: 0.4rem; }
  .size-bar { height: 0.45rem; border-radius: 999px; background: var(--surface-light); overflow: hidden; }
  .size-fill { height: 100%; background: #2f9e5b; transition: width 0.2s; }
  .size-box--warn .size-fill { background: #e0a100; }
  .size-box--danger .size-fill { background: #e5484d; }
  .size-note { margin: 0; font-size: 0.85rem; line-height: 1.4; }
  .size-box--warn .size-note { color: #e0a100; }
  .size-box--danger .size-note { color: #e5484d; }
  .round { border: 1px solid var(--surface-light); border-radius: 0.8rem; background: var(--surface); padding: 0.6rem; display: grid; gap: 0.5rem; }
  .round-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
  .round-title { display: flex; align-items: center; gap: 0.5rem; min-width: 0; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; text-align: left; }
  .round-icon { font-size: 1.3rem; }
  .round-name { display: grid; min-width: 0; }
  .round-name small { opacity: 0.65; }
  .tools { display: flex; gap: 0.25rem; flex-wrap: wrap; align-items: center; }
  .mini { min-width: 2rem; height: 2rem; border: 1px solid var(--surface-light); border-radius: 0.4rem; background: var(--app-background); color: inherit; cursor: pointer; }
  .mini:disabled { opacity: 0.35; cursor: default; }
  .mini--danger:hover { border-color: #e5484d; }
  .group-head { display: flex; gap: 0.4rem; align-items: center; margin-top: 0.3rem; }
  .group-name { flex: 1; min-width: 0; font-weight: 700; }
  .item-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.3rem; }
  .item-list li { display: flex; gap: 0.25rem; align-items: stretch; min-width: 0; }
  .item-list li > button:not(.item-pick) { flex: none; }
  .item-pick { flex: 1; min-width: 0; display: flex; align-items: center; gap: 0.6rem; text-align: left; padding: 0.45rem 0.65rem; border: 1px solid var(--surface-light); border-radius: 0.5rem; background: var(--app-background); color: inherit; cursor: pointer; min-width: 0; }
  li.active .item-pick { border-color: var(--primary); box-shadow: 0 0 0 1px var(--primary); }
  .item-num { opacity: 0.6; min-width: 1.4rem; }
  .item-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item-name small { display: inline; }
  .side :global(h2), .side :global(h3), .side :global(.round-title), .side :global(.round-head b) { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .item-name small { opacity: 0.65; }
  .add-row { display: flex; gap: 0.4rem; flex-wrap: wrap; }
  .hint { margin: 0; opacity: 0.75; font-size: 0.9rem; line-height: 1.4; }
  .field { display: grid; gap: 0.3rem; }
  .fname { font-weight: 600; font-size: 0.92rem; }
  .req { color: #e5484d; }
  .help { opacity: 0.65; line-height: 1.35; }
  .help--advice { display: block; font-style: italic; }
  .check { display: flex; gap: 0.5rem; align-items: flex-start; cursor: pointer; }
  .num { max-width: 12rem; }
  .media-row { display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; }
  .media-name { opacity: 0.75; overflow-wrap: anywhere; }
  .editor-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 0.8rem; flex-wrap: wrap; }
  .editor-head small { opacity: 0.7; }
  .empty { text-align: center; padding: 2rem 1rem; }
  .volume-row { display: grid; gap: 0.25rem; margin-top: 0.4rem; }
  .modal { width: min(46rem, 88vw); display: grid; gap: 0.8rem; max-height: 82vh; overflow-y: auto; padding-right: 0.3rem; }
  .modal h2 { margin: 0; }
  .modal-actions { display: flex; justify-content: flex-end; }
  .mech-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr)); gap: 0.7rem; }
  .mech-card { display: grid; gap: 0.35rem; align-content: start; text-align: left; padding: 0.9rem; border: 1px solid var(--surface-light); border-radius: 0.8rem; background: var(--surface); color: inherit; cursor: pointer; }
  .mech-card:hover { border-color: var(--primary); }
  .mech-card small { opacity: 0.7; line-height: 1.35; }
  .mech-icon { font-size: 1.6rem; }
  @media (max-width: 60rem) { .layout { grid-template-columns: 1fr; } }
  /* The list of questions and the settings of the chosen question scroll separately */
  @media (min-width: 60.01rem) {
    .melody-editor { overflow: hidden; padding-bottom: 0; }
    .layout { flex: 1; min-height: 0; grid-template-rows: minmax(0, 1fr); align-items: stretch; }
    .side, .editor { height: 100%; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0 0.4rem 5rem 0; box-sizing: border-box; scrollbar-gutter: stable; }
  }
</style>
