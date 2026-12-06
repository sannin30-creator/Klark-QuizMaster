<!-- v1.8: pack editor of the game "Угадай мелодию": a list of melodies (audio file, title, performer, hints, cover) and the
     game settings (time, rounds, hints, points). The pack is saved to the same .quizler container as the quiz packs. -->
<script lang="ts">
  import { onDestroy } from "svelte";
  import { v4 } from "uuid";
  import Back from "$assets/icons/back.svg?component";
  import Import from "$assets/icons/import.svg?component";
  import Export from "$assets/icons/export.svg?component";
  import stateContext from "$lib/context/state";
  import QuPreviewImage from "$components/editor/QuPreviewImage.svelte";
  import ImageStorage from "$components/ImageStorage.svelte";
  import SaveQuizModal from "$components/editor/SaveQuizModal.svelte";
  import HelpTooltip from "$components/editor/HelpTooltip.svelte";
  import { ImageFit } from "$api/models";
  import { saveQuizFile } from "$lib/api/http";
  import { acceptUpload, acceptUploadMany } from "$lib/utils/file";
  import { MELODY_DEFAULT_GUESS_TIME, MELODY_MAX_GUESS_TIME, MELODY_MAX_SONGS, MELODY_MIN_GUESS_TIME } from "$lib/constants";
  import { createEmptySong, createMelodyBlob, createMelodyDefaults, loadMelodyBlob, validateMelodyPack, type MelodyPack, type MelodySong } from "$lib/utils/melodyFormat";
  import { guessMediaMime } from "$lib/utils/mediaMime";
  import { melodyPack } from "$stores/melodyStore";
  import { imageStore, selectImage } from "$stores/imageStore";
  import { mediaStore, type StoredMedia } from "$stores/mediaStore";
  import GuideDialog from "$lib/components/GuideDialog.svelte";
  import { melodyGuide } from "$lib/guides";
  import { confirmDialog, errorDialog, successDialog } from "$stores/dialogStore.svelte.ts";
  import { recordError } from "$stores/errorLogStore";

  const appState = stateContext.get();

  const MAX_AUDIO_BYTES = 100 * 1024 * 1024;

  let saveModal = $state(false);
  let guideVisible = $state(false);
  let saveProgress = $state(0);
  let saveStatus = $state("");
  let activeId = $state<string | null>(null);
  let previewingId = $state<string | null>(null);

  // ---- helpers -----------------------------------------------------------------------------------------------------

  const activeSong = $derived($melodyPack.songs.find((song) => song.id === activeId) ?? null);
  const mediaName = (uuid: string | null) => ($mediaStore.find((item) => item.uuid === uuid)?.name ?? "");
  const maxRounds = $derived(Math.max(1, Math.min(MELODY_MAX_SONGS, $melodyPack.songs.length || 1)));

  function update(change: (pack: MelodyPack) => void) {
    melodyPack.update((pack) => { change(pack); return pack; });
  }

  function songLabel(song: MelodySong, index: number) {
    return song.title.trim() || `Мелодия ${index + 1}`;
  }

  /** "Исполнитель - Название.mp3" -> performer and title */
  function parseFileName(name: string): { artist: string; title: string } {
    const base = name.replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
    const parts = base.split(/\s[-–—]\s/);
    if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(" - ").trim() };
    return { artist: "", title: base };
  }

  function storeAudio(file: File): StoredMedia | null {
    if (file.size > MAX_AUDIO_BYTES) {
      errorDialog("Файл слишком большой", `«${file.name}» больше ${Math.round(MAX_AUDIO_BYTES / 1024 / 1024)} МБ. Для «Угадай мелодию» достаточно короткого фрагмента песни.`);
      return null;
    }
    const mime = file.type && file.type.startsWith("audio/") ? file.type : guessMediaMime(file.name, "audio");
    const item: StoredMedia = { uuid: v4(), name: file.name, size: file.size, mime, kind: "audio", blob: new Blob([file], { type: mime }) };
    mediaStore.update((store) => [...store, item]);
    return item;
  }

  // ---- songs -------------------------------------------------------------------------------------------------------

  async function addSongs() {
    if ($melodyPack.songs.length >= MELODY_MAX_SONGS) {
      errorDialog("Достигнут предел", `В паке может быть не больше ${MELODY_MAX_SONGS} мелодий.`);
      return;
    }
    const files = await acceptUploadMany("audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac");
    if (!files || files.length === 0) return;
    let added = 0;
    let lastId: string | null = null;
    for (const file of Array.from(files)) {
      if ($melodyPack.songs.length + added >= MELODY_MAX_SONGS) break;
      const media = storeAudio(file);
      if (!media) continue;
      const parsed = parseFileName(file.name);
      const song: MelodySong = { ...createEmptySong(), title: parsed.title, artist: parsed.artist, audio: media.uuid };
      update((pack) => { pack.songs = [...pack.songs, song]; });
      lastId = song.id;
      added += 1;
    }
    if (lastId) activeId = lastId;
    if (added > 0) update((pack) => { pack.rounds = Math.min(Math.max(pack.rounds, Math.min(10, pack.songs.length)), pack.songs.length); });
  }

  function addEmptySong() {
    if ($melodyPack.songs.length >= MELODY_MAX_SONGS) return;
    const song = createEmptySong();
    update((pack) => { pack.songs = [...pack.songs, song]; });
    activeId = song.id;
  }

  async function replaceAudio(song: MelodySong) {
    const file = await acceptUpload("audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac");
    if (!file) return;
    const media = storeAudio(file);
    if (!media) return;
    stopPreview();
    update((pack) => { const item = pack.songs.find((entry) => entry.id === song.id); if (item) item.audio = media.uuid; });
  }

  async function removeSong(song: MelodySong) {
    const ok = await confirmDialog("Удаление мелодии", `Удалить «${song.title.trim() || "мелодию"}» из пака?`);
    if (!ok) return;
    stopPreview();
    update((pack) => { pack.songs = pack.songs.filter((entry) => entry.id !== song.id); pack.rounds = Math.min(pack.rounds, Math.max(1, pack.songs.length)); });
    if (activeId === song.id) activeId = null;
  }

  function moveSong(song: MelodySong, direction: -1 | 1) {
    update((pack) => {
      const index = pack.songs.findIndex((entry) => entry.id === song.id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= pack.songs.length) return;
      const copy = [...pack.songs];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      pack.songs = copy;
    });
  }

  async function chooseCover(song: MelodySong) {
    const image = await selectImage();
    if (!image) return;
    update((pack) => { const item = pack.songs.find((entry) => entry.id === song.id); if (item) item.cover = image.uuid; });
  }

  function clearCover(song: MelodySong) {
    update((pack) => { const item = pack.songs.find((entry) => entry.id === song.id); if (item) item.cover = null; });
  }

  function setField(song: MelodySong, field: "title" | "artist" | "year" | "hint", value: string) {
    update((pack) => { const item = pack.songs.find((entry) => entry.id === song.id); if (item) item[field] = value; });
  }

  function setSeconds(song: MelodySong, field: "start_seconds" | "clip_seconds", value: string) {
    const seconds = Math.max(0, Math.round(Number(value) || 0));
    update((pack) => { const item = pack.songs.find((entry) => entry.id === song.id); if (item) item[field] = seconds; });
  }

  function setExtraAnswers(song: MelodySong, text: string) {
    update((pack) => {
      const item = pack.songs.find((entry) => entry.id === song.id);
      if (item) item.extra_answers = text.split(/[;\n]/).map((part) => part.trim()).filter(Boolean).slice(0, 10);
    });
  }

  function numberOr(value: unknown, fallback: number, min: number, max: number): number {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  }

  function normalizeSettings() {
    update((pack) => {
      pack.guess_time = Math.round(numberOr(pack.guess_time, MELODY_DEFAULT_GUESS_TIME, MELODY_MIN_GUESS_TIME, MELODY_MAX_GUESS_TIME));
      pack.reveal_time = Math.round(numberOr(pack.reveal_time, 10, 3, 60));
      pack.rounds = Math.round(numberOr(pack.rounds, 10, 1, Math.max(1, pack.songs.length)));
      pack.scoring.base_points = Math.round(numberOr(pack.scoring.base_points, 1, 1, 10));
    });
  }

  // ---- listening ---------------------------------------------------------------------------------------------------

  let previewAudio: HTMLAudioElement | null = null;
  let previewUrl: string | null = null;
  let previewTimer: ReturnType<typeof setTimeout> | null = null;

  function stopPreview() {
    if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
    if (previewAudio) { previewAudio.pause(); previewAudio = null; }
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    previewingId = null;
  }

  async function togglePreview(song: MelodySong) {
    if (previewingId === song.id) { stopPreview(); return; }
    stopPreview();
    const media = $mediaStore.find((item) => item.uuid === song.audio);
    if (!media) { errorDialog("Нет аудиофайла", "Добавьте аудиофайл этой мелодии."); return; }
    previewUrl = URL.createObjectURL(media.blob);
    const audio = new Audio(previewUrl);
    previewAudio = audio;
    previewingId = song.id;
    audio.onended = () => stopPreview();
    try {
      audio.currentTime = Math.max(0, song.start_seconds);
      await audio.play();
      const seconds = song.clip_seconds > 0 ? song.clip_seconds : $melodyPack.guess_time;
      previewTimer = setTimeout(stopPreview, seconds * 1000);
    } catch {
      stopPreview();
      errorDialog("Не удалось воспроизвести", "Браузер не смог проиграть этот файл. Проверьте, что это MP3, WAV, OGG или M4A.");
    }
  }

  onDestroy(stopPreview);

  // ---- open / save -------------------------------------------------------------------------------------------------

  async function openPack() {
    const file = await acceptUpload(".quizler");
    if (!file) return;
    try {
      const loaded = await loadMelodyBlob(file);
      stopPreview();
      melodyPack.set(loaded);
      activeId = loaded.songs[0]?.id ?? null;
    } catch (error) {
      recordError("Не удалось открыть пак мелодий", error, { fileName: file.name });
      errorDialog("Не удалось открыть пак", error instanceof Error ? error.message : "Файл повреждён или имеет неверный формат");
    }
  }

  async function newPack() {
    if ($melodyPack.songs.length > 0 || $melodyPack.name.trim()) {
      const ok = await confirmDialog("Новый пак", "Текущий пак будет закрыт. Несохранённые изменения пропадут. Продолжить?");
      if (!ok) return;
    }
    stopPreview();
    melodyPack.set(createMelodyDefaults());
    imageStore.set([]);
    mediaStore.set([]);
    activeId = null;
  }

  function startSave() {
    const problem = validateMelodyPack($melodyPack, $mediaStore);
    if (problem) {
      errorDialog("Нельзя сохранить пак", problem);
      return;
    }
    saveModal = true;
  }

  async function saveExport(folder: string, fileName: string, authorNick: string) {
    const problem = validateMelodyPack($melodyPack, $mediaStore);
    if (problem) throw new Error(problem);
    if (authorNick.trim()) update((pack) => { pack.author_nick = authorNick.trim(); });
    let stage = "Подготовка аудио и изображений";
    saveProgress = 0;
    saveStatus = stage;
    try {
      const blob = await createMelodyBlob($melodyPack, $imageStore, $mediaStore, (percent) => {
        saveProgress = percent;
        saveStatus = percent < 100 ? "Подготовка файла…" : "Передача файла на сохранение…";
      });
      stage = "Запись файла в выбранную папку";
      saveStatus = stage;
      const path = await saveQuizFile(blob, folder, fileName, (percent) => {
        saveProgress = percent;
        saveStatus = "Сохранение файла…";
      });
      successDialog("Пак мелодий сохранён", `Файл сохранён:\n${path}`);
    } catch (error) {
      recordError("Не удалось сохранить пак мелодий", error, { stage, fileName, songs: $melodyPack.songs.length });
      saveStatus = `Ошибка: ${stage}`;
      throw new Error(`${stage}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
</script>

<main class="melody-editor">
  <header class="top">
    <button class="btn btn--icon" onclick={appState.setHome}><Back /><span>Назад</span></button>
    <button class="btn btn--icon" onclick={openPack}><Import /><span>Открыть пак</span></button>
    <button class="btn btn--icon" onclick={startSave}><Export /><span>Сохранить пак...</span></button>
    <button class="btn btn--icon" onclick={newPack}><span>＋ Новый пак</span></button>
    <button class="btn btn--icon" type="button" onclick={() => (guideVisible = true)} title="Пошаговая инструкция по созданию пака"><span>📘 Инструкция</span></button>
  </header>

  <div class="layout">
    <!-- LEFT: pack settings and the list of melodies -->
    <aside class="side">
      <section class="card">
        <h2>🎵 Пак «Угадай мелодию»</h2>
        <label class="field"><span>Название пака</span><input class="input" maxlength="70" bind:value={$melodyPack.name} placeholder="Например: Хиты 90-х" /></label>
        <label class="field"><span>Описание</span><input class="input" maxlength="150" bind:value={$melodyPack.description} placeholder="Кратко о паке" /></label>
      </section>

      <section class="card">
        <h3>Правила игры</h3>
        <div class="grid2">
          <label class="field"><span>Время на мелодию, сек <HelpTooltip id="melody-guess-time" text={`От ${MELODY_MIN_GUESS_TIME} до ${MELODY_MAX_GUESS_TIME} секунд. Столько играет мелодия и столько у участников есть, чтобы её угадать.`} /></span><input class="input" type="number" min={MELODY_MIN_GUESS_TIME} max={MELODY_MAX_GUESS_TIME} bind:value={$melodyPack.guess_time} onchange={normalizeSettings} /></label>
          <label class="field"><span>Показ ответа, сек</span><input class="input" type="number" min="3" max="60" bind:value={$melodyPack.reveal_time} onchange={normalizeSettings} /></label>
          <label class="field"><span>Сколько мелодий в игре <HelpTooltip id="melody-rounds" text="Если в паке больше мелодий, чем нужно для игры, каждый раз выбираются случайные." /></span><input class="input" type="number" min="1" max={maxRounds} bind:value={$melodyPack.rounds} onchange={normalizeSettings} /></label>
          <label class="field"><span>Баллов за ответ</span><input class="input" type="number" min="1" max="10" bind:value={$melodyPack.scoring.base_points} onchange={normalizeSettings} /></label>
        </div>
        <label class="check"><input type="checkbox" bind:checked={$melodyPack.artist_hint} /> Сразу показывать исполнителя (подсказка)</label>
        <label class="check"><input type="checkbox" bind:checked={$melodyPack.letter_hints} /> Открывать буквы названия по ходу раунда</label>
        {#if $melodyPack.letter_hints}<label class="check check--sub"><input type="checkbox" bind:checked={$melodyPack.letter_random} /> Буквы открываются в случайном порядке</label>{/if}
        <label class="check"><input type="checkbox" bind:checked={$melodyPack.scoring.speed_bonus} /> Бонус за скорость (+2 в первую четверть времени, +1 во вторую)</label>
        <label class="check"><input type="checkbox" bind:checked={$melodyPack.scoring.streak_bonus} /> Бонус +1 за третий верный ответ подряд</label>
      </section>

      <section class="card songs">
        <div class="songs__head">
          <h3>Мелодии: {$melodyPack.songs.length} / {MELODY_MAX_SONGS}</h3>
        </div>
        <div class="songs__buttons">
          <button class="btn" onclick={addSongs}>🎵 Добавить файлы…</button>
          <button class="btn" onclick={addEmptySong}>＋ Пустая мелодия</button>
        </div>
        {#if $melodyPack.songs.length === 0}
          <p class="hint">Нажмите «Добавить файлы…» и выберите сразу несколько MP3. Название и исполнитель возьмутся из имени файла вида «Исполнитель - Название.mp3».</p>
        {/if}
        <ol class="song-list">
          {#each $melodyPack.songs as song, index (song.id)}
            <li class:active={song.id === activeId} class:incomplete={!song.title.trim() || !song.audio}>
              <button type="button" class="song-pick" onclick={() => (activeId = song.id)}>
                <span class="song-num">{index + 1}</span>
                <span class="song-name">{songLabel(song, index)}{#if song.artist.trim()}<small>{song.artist}</small>{/if}</span>
                {#if !song.audio}<span class="song-warn" title="Нет аудио">⚠</span>{/if}
              </button>
              <button type="button" class="mini" title="Выше" onclick={() => moveSong(song, -1)} disabled={index === 0}>↑</button>
              <button type="button" class="mini" title="Ниже" onclick={() => moveSong(song, 1)} disabled={index === $melodyPack.songs.length - 1}>↓</button>
            </li>
          {/each}
        </ol>
      </section>
    </aside>

    <!-- RIGHT: the chosen melody -->
    <section class="editor">
      {#if activeSong}
        {@const song = activeSong}
        <div class="card">
          <h2>Мелодия {$melodyPack.songs.findIndex((entry) => entry.id === song.id) + 1}</h2>

          <div class="audio-row">
            <button class="btn" onclick={() => togglePreview(song)} disabled={!song.audio}>{previewingId === song.id ? "⏹ Остановить" : "▶ Прослушать"}</button>
            <button class="btn" onclick={() => replaceAudio(song)}>{song.audio ? "Заменить аудио" : "Добавить аудио"}</button>
            <span class="audio-name">{song.audio ? mediaName(song.audio) || "файл добавлен" : "Аудио не добавлено"}</span>
          </div>

          <label class="field"><span>Название мелодии (правильный ответ) *</span><input class="input" maxlength="100" value={song.title} oninput={(event) => setField(song, "title", event.currentTarget.value)} placeholder="Например: Группа крови" /></label>
          <div class="grid2">
            <label class="field"><span>Исполнитель</span><input class="input" maxlength="100" value={song.artist} oninput={(event) => setField(song, "artist", event.currentTarget.value)} placeholder="Например: Кино" /></label>
            <label class="field"><span>Год</span><input class="input" maxlength="10" value={song.year} oninput={(event) => setField(song, "year", event.currentTarget.value)} placeholder="1988" /></label>
          </div>
          <label class="field"><span>Подсказка для участников <HelpTooltip id="melody-hint" text="Короткая подсказка, которая показывается во время игры, например «из мультфильма» или «рок-баллада»." /></span><input class="input" maxlength="100" value={song.hint} oninput={(event) => setField(song, "hint", event.currentTarget.value)} placeholder="Например: песня из фильма" /></label>
          <label class="field"><span>Другие принимаемые ответы <HelpTooltip id="melody-extra" text="Через точку с запятой. Ответ засчитывается, если совпал с названием, исполнителем или любым из этих вариантов. Мелкие опечатки, регистр и «ё» не мешают." /></span><input class="input" value={song.extra_answers.join("; ")} onchange={(event) => setExtraAnswers(song, event.currentTarget.value)} placeholder="Например: Звезда по имени Солнце; Кино" /></label>

          <div class="grid2">
            <label class="field"><span>Начать с секунды <HelpTooltip id="melody-start" text="С какой секунды файла начинает играть мелодия. Удобно, чтобы пропустить длинное вступление." /></span><input class="input" type="number" min="0" step="1" value={song.start_seconds} onchange={(event) => setSeconds(song, "start_seconds", event.currentTarget.value)} /></label>
            <label class="field"><span>Длина фрагмента, сек (0 = всё время раунда)</span><input class="input" type="number" min="0" step="1" value={song.clip_seconds} onchange={(event) => setSeconds(song, "clip_seconds", event.currentTarget.value)} /></label>
          </div>

          <div class="cover-row">
            <div class="cover-preview">
              {#if song.cover}<QuPreviewImage uuid={song.cover} fit={ImageFit.Cover} />{:else}<span>Без обложки</span>{/if}
            </div>
            <div class="cover-actions">
              <p class="hint">Обложка показывается вместе с ответом, когда мелодия угадана или время вышло.</p>
              <button class="btn" onclick={() => chooseCover(song)}>🖼 {song.cover ? "Заменить обложку" : "Добавить обложку"}</button>
              {#if song.cover}<button class="btn" onclick={() => clearCover(song)}>Убрать обложку</button>{/if}
            </div>
          </div>

          <div class="danger-row"><button class="btn btn--danger" onclick={() => removeSong(song)}>🗑 Удалить мелодию</button></div>
        </div>
      {:else}
        <div class="card empty"><h2>Выберите мелодию</h2><p>Выберите мелодию слева или добавьте новые файлы.</p></div>
      {/if}
    </section>
  </div>
</main>

<GuideDialog guide={melodyGuide} bind:open={guideVisible} />
<ImageStorage />
<SaveQuizModal bind:visible={saveModal} initialName={$melodyPack.name || "Новый пак мелодий"} existingAuthorNick={$melodyPack.author_nick} progress={saveProgress} status={saveStatus} onSave={saveExport} />

<style>
  .melody-editor { height: 100%; overflow-y: auto; padding: 1rem 1rem 5rem; box-sizing: border-box; display: flex; flex-direction: column; gap: 1rem; }
  .top { display: flex; gap: 0.6rem; flex-wrap: wrap; }
  .layout { display: grid; grid-template-columns: minmax(20rem, 28rem) 1fr; gap: 1rem; align-items: start; }
  .side, .editor { display: grid; gap: 1rem; }
  .card { background: var(--surface); border: 1px solid var(--surface-light); border-radius: 0.8rem; padding: 1rem; display: grid; gap: 0.8rem; }
  .card h2, .card h3 { margin: 0; }
  .field { display: grid; gap: 0.3rem; }
  .field > span { font-weight: 600; font-size: 0.92rem; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0.7rem; }
  .check { display: flex; gap: 0.5rem; align-items: flex-start; cursor: pointer; }
  .check--sub { margin-left: 1.6rem; }
  .hint { margin: 0; opacity: 0.7; font-size: 0.9rem; line-height: 1.4; }
  .songs__buttons { display: flex; gap: 0.5rem; flex-wrap: wrap; }
  .song-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.35rem; max-height: 46vh; overflow: auto; }
  .song-list li { display: flex; gap: 0.3rem; align-items: stretch; }
  .song-pick { flex: 1; display: flex; align-items: center; gap: 0.6rem; text-align: left; padding: 0.5rem 0.7rem; border: 1px solid var(--surface-light); border-radius: 0.5rem; background: var(--app-background); color: inherit; cursor: pointer; min-width: 0; }
  li.active .song-pick { border-color: var(--primary); box-shadow: 0 0 0 1px var(--primary); }
  li.incomplete .song-pick { border-style: dashed; }
  .song-num { opacity: 0.6; min-width: 1.5rem; }
  .song-name { display: grid; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .song-name small { opacity: 0.65; }
  .song-warn { margin-left: auto; }
  .mini { width: 2rem; border: 1px solid var(--surface-light); border-radius: 0.4rem; background: var(--app-background); color: inherit; cursor: pointer; }
  .mini:disabled { opacity: 0.35; cursor: default; }
  .audio-row { display: flex; gap: 0.6rem; align-items: center; flex-wrap: wrap; }
  .audio-name { opacity: 0.75; overflow-wrap: anywhere; }
  .cover-row { display: flex; gap: 1rem; align-items: flex-start; flex-wrap: wrap; }
  .cover-preview { width: 10rem; aspect-ratio: 1 / 1; border: 1px dashed var(--surface-light); border-radius: 0.6rem; overflow: hidden; display: grid; place-items: center; opacity: 0.95; }
  .cover-actions { display: grid; gap: 0.5rem; max-width: 22rem; }
  .danger-row { display: flex; justify-content: flex-end; }
  .empty { text-align: center; padding: 3rem 1rem; }
  @media (max-width: 60rem) { .layout { grid-template-columns: 1fr; } }
</style>
