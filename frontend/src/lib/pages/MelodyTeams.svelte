<!-- v1.9: team game "Угадай мелодию" (without phones). The operator plays the melody and presses the button of the team that
     answered first, then says whether the answer is right. The projector window shows the game for the room. -->
<script lang="ts">
  import { byStandings } from "$lib/utils/standings";
  import FinalResultsTable from "$components/FinalResultsTable.svelte";
  import MelodyNetwork from "$lib/components/MelodyNetwork.svelte";
  import { loudnessGain } from "$lib/utils/loudness";
  import ProjectorFullscreenButton from "$components/ProjectorFullscreenButton.svelte";
  import { onDestroy, onMount } from "svelte";
  import { v4 } from "uuid";
  import Back from "$assets/icons/back.svg?component";
  import Import from "$assets/icons/import.svg?component";
  import stateContext from "$lib/context/state";
  import QRCode from "qrcode";
  import { getNetworkInfo } from "$lib/api/http";
  import { acceptUpload } from "$lib/utils/file";
  import { MelodyRoomHost, makeRoomCode, type PhoneToHost, type PhoneView } from "$lib/utils/melodyRoom";
  import { songMatches } from "$lib/utils/melodyGuess";
  import { MelodyEngine, type MelodyState } from "$lib/utils/melodyEngine";
  import { parseMidi, type MidiNote } from "$lib/utils/melodyMidi";
  import { reverseAudioBlob } from "$lib/utils/melodyReverse";
  import { playPiano, type PianoPlayback } from "$lib/utils/melodyPiano";
  import { MelodyRoundsEngine, hasMarathon, ROUNDS_ENGINE_MECHANICS, countPlayableQuestions, needsRoundsEngine, playableRounds } from "$lib/utils/melodyRounds";
  import type { MelodyPack } from "$lib/utils/melodyFormat";
  import { readMelodyArchive, toLegacyPack, type MelodyPackV2 } from "$lib/utils/melodyPackV2";
  import { MELODY_CHANNEL, buildProjectorState } from "$lib/utils/melodyProjector";
  import { moveToSecondScreen, openOrFocusProjector } from "$lib/utils/projectorWindow";
  import { builtInThemes, normalizeTheme, prepareThemeForGame, readSavedThemes, themeTitle, type VisualTheme } from "$lib/visualTheme";
  import { AUTO_TOUR_THEME, melodyTourThemes, tourThemeId } from "$lib/utils/melodyTourThemes";
  import { buildMelodyHostScript } from "$lib/utils/melodyHostScript";
  import IntermediateResultsTable from "$components/IntermediateResultsTable.svelte";
  import { describeParts, estimateMelody, formatApproxTime, measureConcert, mediaSeconds } from "$lib/utils/gameDuration";
  import ConcertSetupModal from "$components/ConcertSetupModal.svelte";
  import ConcertStartButton from "$components/ConcertStartButton.svelte";
  import ConcertOperatorPanel from "$components/ConcertOperatorPanel.svelte";
  import { closeConcertUrls, concertSetup, findConcertBreak, openConcertPayload, type ConcertPayload } from "$stores/concertStore";
  import { pickQuizFolder, saveLocalFile } from "$lib/api/http";
  import { startDownload } from "$lib/utils/file";
  import { imageStore } from "$stores/imageStore";
  import { mediaStore } from "$stores/mediaStore";
  import { confirmDialog, errorDialog } from "$stores/dialogStore.svelte.ts";
  import { recordError, recordInfo } from "$stores/errorLogStore";

  const appState = stateContext.get();
  const MAX_TEAMS = 10;

  // Phone mode: the players join from their phones, the rules are the same.
  interface Props { phones?: boolean }
  let { phones = false }: Props = $props();
  const MAX_PHONES = 30;
  const ANSWER_SECONDS = 15;
  const room = makeRoomCode();
  let roomHost: MelodyRoomHost | null = null;
  let roomMessage = $state("Открываем комнату…");
  let roomOnline = $state(false);
  let lobbyPlayers = $state<{ id: number; name: string; online: boolean }[]>([]);
  let joinUrl = $state("");
  let qr = $state("");
  let netStatus = $state("Определяем адрес компьютера в локальной сети…");
  let answerText = $state("");
  let answeringSince = 0;
  let answerLeft = $state(ANSWER_SECONDS);

  // ---- setup -------------------------------------------------------------------------------------------------------
  let pack = $state<MelodyPack | null>(null);
  let teams = $state<{ id: string; name: string }[]>([{ id: v4(), name: "Команда 1" }, { id: v4(), name: "Команда 2" }]);
  // the old base themes are not offered any more, but a pack that already uses one still finds it
  const themes: VisualTheme[] = [...melodyTourThemes(), ...readSavedThemes()];
  // read anew each time: a pack that was just opened may have brought its themes
  const knownThemes = (): VisualTheme[] => [...builtInThemes(), ...melodyTourThemes(), ...readSavedThemes()];
  let themeId = $state(AUTO_TOUR_THEME);

  // ---- режим концерта и сценарий -----------------------------------------------------------------------------------
  let concertVisible = $state(false);
  let concertPayload = $state.raw<ConcertPayload | null>(null);
  let concertPaused = $state(false);
  let concertEnded = $state(false);
  let concertBlocked = $state(false);
  let concertProgress = $state<{ current: number; duration: number } | null>(null);
  let concertDoneIds = $state<string[]>([]);
  let concertNeededHint = $state(false);

  function concertBlocks(): { id: string; name: string }[] {
    if (!pack) return [];
    const rounds = useRounds && packV2 ? playableRounds(packV2) : [];
    return rounds.length ? rounds.map((round, i) => ({ id: round.id, name: round.name.trim() || `Тур ${i + 1}` })) : [{ id: "melody-game", name: pack.name }];
  }
  /** The tour that has just ended (between tours) or the last one (after the game). */
  function endedBlockId(state: MelodyState): string | null {
    const blocks = concertBlocks();
    if (state.phase === "finished") return blocks[blocks.length - 1]?.id ?? null;
    return state.phase === "round_end" && state.extra ? blocks[state.extra.roundIndex]?.id ?? null : null;
  }
  const pendingConcert = $derived.by(() => {
    $concertSetup;
    const id = view ? endedBlockId(view) : null;
    const item = id && !concertDoneIds.includes(id) ? findConcertBreak(id) : null;
    return item ? { id: item.blockId, title: item.title } : null;
  });
  /** The table of the intermediate results: the points of every player in every tour that is over. */
  function resultsFor(state: MelodyState | null) {
    if (!state || state.phase !== "round_end" || !state.extra || !intermediateOn) return null;
    const blocks = concertBlocks();
    if (state.extra.roundIndex >= blocks.length - 1) return null; // after the last tour come the final results
    if (intermediateRounds[blocks[state.extra.roundIndex]?.id ?? ""] === false) return null;
    const rounds = Array.from({ length: state.extra.roundIndex + 1 }, (_, k) => ({
      name: blocks[k]?.name ?? `Тур ${k + 1}`,
      scores: state.teams.map((team) => (roundScoreSnapshots[k]?.[team.id] ?? 0) - (k > 0 ? roundScoreSnapshots[k - 1]?.[team.id] ?? 0 : 0))
    }));
    return { label: phones ? "Игрок" : "Название команды", participants: state.teams.map((team) => ({ id: team.id, name: team.name, score: team.score })), rounds };
  }

  /** The final table of the quiz: the points of every tour that was played, including an unfinished one. */
  function finalFor(state: MelodyState) {
    const blocks = state.extra ? concertBlocks() : [];
    const played = state.extra ? state.extra.roundIndex + 1 : 0;
    const at = (k: number, id: string, total: number) => (k < 0 ? 0 : k === played - 1 ? total : (roundScoreSnapshots[k]?.[id] ?? 0));
    const rounds = Array.from({ length: played }, (_, k) => ({ name: blocks[k]?.name ?? `Тур ${k + 1}`, scores: state.teams.map((team) => at(k, team.id, team.score) - at(k - 1, team.id, team.score)) }));
    return { label: phones ? "Игрок" : "Название команды", participants: state.teams.map((team) => ({ id: team.id, name: team.name, score: team.score })), rounds };
  }

  // ---- approximate time of the game -----------------------------------------------------------------------------------
  let concertDurations = $state<Record<string, number>>({});
  $effect(() => {
    const setup = $concertSetup;
    let alive = true;
    void measureConcert(setup).then((value) => { if (alive) concertDurations = value; });
    return () => { alive = false; };
  });
  let recordings = $state<Record<string, number>>({});
  $effect(() => {
    const media = $mediaStore;
    let alive = true;
    void Promise.all(media.filter((item) => item.mime !== "audio/midi").map(async (item) => [item.uuid, await mediaSeconds(item.blob, item.kind === "video" ? "video" : "audio")] as const))
      .then((list) => { if (alive) recordings = Object.fromEntries(list.filter((entry): entry is readonly [string, number] => entry[1] !== null)); });
    return () => { alive = false; };
  });

  function startConcert(blockId: string) {
    const item = findConcertBreak(blockId);
    if (!item || concertPayload) return;
    stopAudio();
    concertDoneIds = [...concertDoneIds, blockId];
    concertPaused = concertEnded = concertBlocked = concertNeededHint = false;
    concertProgress = null;
    concertPayload = openConcertPayload(item);
    broadcast();
  }
  function finishConcert() {
    if (!concertPayload) return;
    concertPayload = null;
    closeConcertUrls();
    broadcast();
    // between tours the game continues by itself
    if (view?.phase === "round_end") next();
  }
  function onConcertMessage(data: any) {
    if (!concertPayload || data?.id !== undefined && data.id !== concertPayload.id) return;
    if (data?.type === "concert-ended") { concertEnded = true; if ($concertSetup.mode === "auto") finishConcert(); }
    else if (data?.type === "concert-progress") concertProgress = { current: Number(data.current) || 0, duration: Number(data.duration) || 0 };
    else if (data?.type === "concert-blocked") concertBlocked = true;
    else if (data?.type === "concert-playing") concertBlocked = false;
  }
  function openDisplaySettings() {
    try { if (!window.open("ms-settings:display", "_blank")) window.location.href = "ms-settings:display"; }
    catch { window.location.href = "ms-settings:display"; }
  }

  async function downloadScript() {
    recordInfo("Сценарий: кнопка нажата", { hasPack: !!packV2, desktop: !!(window as any).__TAURI__?.core?.invoke });
    if (!packV2) { errorDialog("Сценарий недоступен", "Сначала откройте пак игры."); return; }
    try {
      const names = phones ? namedPlayers.map((item) => item.name) : teams.map((team) => team.name.trim()).filter(Boolean);
      const { fileName, blob } = buildMelodyHostScript(packV2, names, phones ? "Игра с телефонов" : "Командная игра", $concertSetup, shuffleMarathon);
      if ((window as any).__TAURI__?.core?.invoke) {
        // В установленной программе скачивание через браузер не срабатывает: файл кладётся в выбранную папку.
        const folder = await pickQuizFolder();
        if (!folder) { recordInfo("Сценарий: папка не выбрана"); return; }
        const path = await saveLocalFile(blob, folder, fileName);
        recordInfo("Сценарий: сохранён", { path });
        await confirmDialog("Сценарий сохранён", String(path));
      } else {
        startDownload(fileName, blob);
      }
    } catch (error) {
      recordError("Сценарий: ошибка сохранения", error);
      errorDialog("Не удалось сохранить сценарий", error instanceof Error ? error.message : "Неизвестная ошибка");
    }
  }
  let autoNext = $state(false);
  let shuffleMarathon = $state(false);
  let shuffleCategories = $state(false);
  // the opening screen of the game: the picture of the pack stays until the operator starts
  let splashUrl = $state<string | null>(null);
  // intermediate results (the table of points) after the chosen tours, as in the quiz
  let intermediateOn = $state(false);
  let finalOn = $state(false);
  // the table reaches the projector only when the operator presses the button
  let tableOnProjector = $state(false);
  let endedEarly = $state(false); // then the table is shown whatever the settings are
  let tablePhase = "";
  function toggleTable() { tableOnProjector = !tableOnProjector; broadcast(); }
  let intermediateRounds = $state<Record<string, boolean>>({});
  let roundScoreSnapshots: Record<number, Record<string, number>> = {};
  let pauseMusic: HTMLAudioElement | undefined = $state();
  let resumeAfterPause = false;

  // ---- game --------------------------------------------------------------------------------------------------------
  let engine: MelodyEngine | MelodyRoundsEngine | null = null;
  // v1.15: a pack with rounds (туры) is played by the engine with rounds, a pack of the old kind by the old engine.
  let packV2 = $state<MelodyPackV2 | null>(null);
  const marathonInPack = $derived(!!packV2 && hasMarathon(packV2));
  let useRounds = $state(false);
  let introImageUrl: string | null = null;
  let revealImageUrl: string | null = null;
  let questionImageUrl: string | null = null;
  let bgAudio: HTMLAudioElement | null = null;
  let bgUrl: string | null = null;
  let bgKey = "";
  let bgVolume = 1;
  let marathonSongId = "";
  let appliedThemeId = "";
  // notes with bets: the parsed MIDI files, the piano that is playing now, the key of the attempt that was played last
  const midiCache = new Map<string, MidiNote[]>();
  let pianoContext: AudioContext | null = null;
  let piano: PianoPlayback | null = null;
  let notesKey = "";
  const reversedCache = new Map<string, Blob>();
  let reverseToken = 0;
  let betsInput = $state<Record<string, number | null | undefined>>({});
  let view = $state<MelodyState | null>(null);
  let channel: BroadcastChannel | null = null;
  let projectorTheme: VisualTheme | null = null;
  let themeDirty = true;
  let audio: HTMLAudioElement | null = null;
  let audioUrl: string | null = null;
  let videoUrl: string | null = null;
  // The clip on the operator's screen: without sound, it follows the player of the sound
  let clipUrl = $state<string | null>(null);
  let clipElement = $state<HTMLVideoElement>();
  $effect(() => {
    if (!clipUrl) return;
    const timer = setInterval(() => {
      if (!clipElement || !audio) return;
      if (Math.abs(clipElement.currentTime - audio.currentTime) > 0.4) clipElement.currentTime = audio.currentTime;
      if (audio.paused) clipElement.pause(); else void clipElement.play().catch(() => {});
    }, 300);
    return () => clearInterval(timer);
  });
  let lastVideoSync = 0;
  let coverUrl: string | null = null;
  let lastPhase: MelodyState["phase"] | null = null;
  let lastTick = performance.now();
  let revealStartedAt = 0;
  let timerId: ReturnType<typeof setInterval> | null = null;
  let revealLeft = $state(0);
  // The common volume slider of the program (bottom-left corner) also controls the melody
  let gameVolume = 1;
  let trackGain = 1; // evens out the loudness of different recordings
  function level(target: HTMLAudioElement, blob: Blob) {
    trackGain = 1;
    target.volume = gameVolume;
    void loudnessGain(blob).then((gain) => { if (audio === target) { trackGain = gain; target.volume = gameVolume * gain; } });
  }
  function readVolume() {
    try { const saved = Number(localStorage.getItem("klark-quizmaster-game-volume")); if (Number.isFinite(saved)) gameVolume = Math.max(0, Math.min(1, saved)); } catch { /* storage is not available */ }
  }
  const onVolume = () => { readVolume(); if (audio) audio.volume = gameVolume * trackGain; if (bgAudio) bgAudio.volume = bgVolume * gameVolume; };

  const playable = $derived(useRounds && packV2 ? countPlayableQuestions(packV2) : pack ? pack.songs.filter((song) => !!song.audio && song.title.trim()).length : 0);
  const rounds = $derived(useRounds && packV2 ? playableRounds(packV2).length : pack ? Math.max(1, Math.min(pack.rounds, playable)) : 0);
  const namedPlayers = $derived(lobbyPlayers.filter((item) => item.name));
  const buzzedTeam = $derived(view?.teams.find((team) => team.id === view?.buzzedTeamId) ?? null);
  const ranking = $derived(view ? byStandings(view.teams, finalFor(view).rounds) : []);
  const remaining = $derived(view ? Math.max(0, Math.ceil(view.guessTime - view.elapsed)) : 0);

  onMount(() => {
    readVolume();
    window.addEventListener("klark-game-volume-changed", onVolume);
    channel = new BroadcastChannel(MELODY_CHANNEL);
    channel.onmessage = (event) => {
      if (event.data?.type === "state-request") { themeDirty = true; broadcast(); }
      else onConcertMessage(event.data);
    };
    timerId = setInterval(onTick, 100);
    if (phones) {
      roomHost = new MelodyRoomHost(room, {
        onJoin: (id) => { const known = lobbyPlayers.find((item) => item.id === id); if (known) known.online = true; else lobbyPlayers = [...lobbyPlayers, { id, name: "", online: true }]; },
        onLeave: (id) => { const known = lobbyPlayers.find((item) => item.id === id); if (known) known.online = false; },
        onMessage: onPhoneMessage,
        onStatus: (connected, text) => { roomOnline = connected; roomMessage = text; }
      });
      roomHost.connect();
      void prepareJoinInfo();
    }
  });

  onDestroy(() => {
    stopPiano();
    stopBackground();
    releaseRoundImages();
    if (timerId) clearInterval(timerId);
    roomHost?.close();
    window.removeEventListener("klark-game-volume-changed", onVolume);
    stopAudio();
    releaseCover();
    closeConcertUrls();
    channel?.postMessage({ type: "state", state: null, theme: null });
    channel?.close();
  });

  // ---- setup actions -----------------------------------------------------------------------------------------------

  async function openPack() {
    const file = await acceptUpload(".quizler");
    if (!file) return;
    try {
      const loaded = await readMelodyArchive(file);
      const adapted = toLegacyPack(loaded);
      packV2 = loaded;
      midiCache.clear();
      reversedCache.clear();
      pack = adapted.pack;
      useRounds = needsRoundsEngine(loaded);
      if (useRounds) {
        const waiting = loaded.rounds.filter((round) => !ROUNDS_ENGINE_MECHANICS.includes(round.mechanic)).map((round) => round.name.trim() || round.mechanic);
        if (waiting.length > 0) errorDialog("Часть туров пока не играется", `Эти туры пропущены: ${waiting.join(", ")}. Их механики будут добавлены в следующих обновлениях программы. Остальные туры сыграются как обычно.`);
      }
    } catch (error) {
      recordError("Не удалось открыть пак мелодий для игры", error, { fileName: file.name });
      errorDialog("Не удалось открыть пак", error instanceof Error ? error.message : "Файл повреждён или имеет неверный формат");
    }
  }

  function addTeam() {
    if (teams.length >= MAX_TEAMS) return;
    teams = [...teams, { id: v4(), name: `Команда ${teams.length + 1}` }];
  }

  function removeTeam(id: string) {
    if (teams.length <= 2) return;
    teams = teams.filter((team) => team.id !== id);
  }

  function setupProblem(): string | null {
    if (!pack) return "Сначала откройте пак мелодий.";
    if (playable === 0) return "В паке нет ни одной мелодии с названием и аудио.";
    if (phones) return namedPlayers.length === 0 ? "Пока никто не подключился. Попросите участников отсканировать QR-код и ввести имя." : null;
    const names = teams.map((team) => team.name.trim());
    if (names.some((name) => !name)) return "У каждой команды должно быть название.";
    if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) return "Названия команд должны быть разными.";
    return null;
  }

  async function startGame() {
    const problem = setupProblem();
    if (problem || !pack) { errorDialog("Нельзя начать игру", problem ?? ""); return; }
    try {
      const chosen = knownThemes().find((theme) => theme.id === themeId) ?? null;
      projectorTheme = chosen ? normalizeTheme(await prepareThemeForGame(chosen)) : null;
      appliedThemeId = themeId;
      themeDirty = true;
      const players = phones ? namedPlayers.map((item) => ({ id: String(item.id), name: item.name })) : teams.map((team) => ({ id: team.id, name: team.name.trim() }));
      engine = useRounds && packV2 ? new MelodyRoundsEngine(packV2, players) : new MelodyEngine(pack, players);
      if (engine instanceof MelodyRoundsEngine) engine.setShuffleMarathon(shuffleMarathon);
      if (engine instanceof MelodyRoundsEngine) engine.setShuffleCategories(shuffleCategories);
      if (splashUrl) URL.revokeObjectURL(splashUrl);
      splashUrl = imageUrlOf(packV2?.start_image ?? null);
      engine.start();
      concertDoneIds = [];
      roundScoreSnapshots = {};
      window.dispatchEvent(new Event("klark-menu-music-stop"));
      lastPhase = null;
      openProjector();
      refresh();
    } catch (error) {
      recordError("Не удалось начать игру «Угадай мелодию»", error, {});
      errorDialog("Не удалось начать игру", error instanceof Error ? error.message : "Неизвестная ошибка");
    }
  }

  function openProjector() {
    const url = `${window.location.origin}${window.location.pathname}?projector=melody`;
    const opened = openOrFocusProjector(url);
    if (!opened) { errorDialog("Не удалось открыть проектор", "Разрешите всплывающие окна для Klark.QuizMaster."); return; }
    if (opened.created) void moveToSecondScreen(opened.win);
    themeDirty = true;
    setTimeout(broadcast, 600);
  }

  // ---- game actions ------------------------------------------------------------------------------------------------

  let soundStep = "";
  function refresh() {
    if (!engine) return;
    const next = engine.snapshot();
    if (next.phase !== soundStep) {
      soundStep = next.phase;
      if (next.phase !== "playing" && next.phase !== "answering") {
        if (answerTimer) { clearTimeout(answerTimer); answerTimer = null; }
        if (next.phase !== "ready") stopAudio();
        // the pictures of the answer are ready only now: send the screen once more
        if (next.phase === "reveal") queueMicrotask(broadcast);
      }
    }
    prepareRoundImages(next);
    void syncTheme(next);
    syncNotes(next);
    if (next.phase === "ready") betsInput = {};
    syncBackground(next);
    syncAudio(next);
    if (next.phase === "reveal" && lastPhase !== "reveal") { revealStartedAt = performance.now(); prepareCover(next); }
    if (next.phase === "answering" && lastPhase !== "answering") { answeringSince = performance.now(); answerLeft = answerLimit(next); answerText = ""; }
    if (next.phase === "round_end" && next.extra) roundScoreSnapshots[next.extra.roundIndex] = Object.fromEntries(next.teams.map((team) => [team.id, team.score]));
    const justFinished = next.phase === "finished" && lastPhase !== "finished";
    lastPhase = next.phase;
    view = next;
    broadcast();
    if (justFinished && $concertSetup.mode === "auto") { const id = endedBlockId(next); if (id) startConcert(id); }
  }

  function broadcast() {
    if (view && view.phase !== tablePhase) { tablePhase = view.phase; tableOnProjector = false; if (view.phase !== "finished") endedEarly = false; }
    if (!channel) return;
    if (!view || !pack) { channel.postMessage({ type: "state", state: null, theme: projectorTheme }); return; }
    const concert = concertPayload ? { ...concertPayload, paused: concertPaused } : null;
    const message: Record<string, unknown> = { type: "state", state: { menuTrackUrl, answerHidden: view.phase === "reveal" && !answerShown, splashUrl, results: !tableOnProjector ? null : view.phase === "finished" ? finalFor(view) : resultsFor(view), ...buildProjectorState(view.phase === "finished" ? { ...view, teams: ranking } : view, pack.name, coverUrl, { introImage: introImageUrl, revealImage: revealImageUrl, question: ["ready", "playing", "answering"].includes(view.phase) ? questionImageUrl : null, video: ["playing", "answering", "reveal"].includes(view.phase) ? videoUrl : null }), concert } };
    if (themeDirty) { message.theme = projectorTheme; themeDirty = false; }
    channel.postMessage(message);
    broadcastPhones();
  }

  function onTick() {
    const now = performance.now();
    const dt = (now - lastTick) / 1000;
    lastTick = now;
    // the picture of a clip follows the sound of the operator window
    if (audio && videoUrl && now - lastVideoSync > 300) {
      lastVideoSync = now;
      channel?.postMessage({ type: "melody-video-sync", time: audio.currentTime, playing: !audio.paused });
    }
    if (!engine || !view || view.paused) return;
    if (view.phase === "playing") {
      const before = view.phase;
      engine.tick(dt);
      const next = engine.snapshot();
      // update the screen about 4 times a second, and at once when the melody ends
      if (next.phase !== before || Math.floor(next.elapsed * 4) !== Math.floor(view.elapsed * 4)) refresh();
    } else if (view.phase === "answering" && phones) {
      // A player has a limited time to type; when it is over the answer is wrong.
      const limit = answerLimit(view);
      if (limit > 0) {
        const left = Math.max(0, Math.ceil(limit - (now - answeringSince) / 1000));
        if (left !== answerLeft) { answerLeft = left; broadcastPhones(); }
        if (left <= 0) judge(false);
      }
    } else if (view.phase === "reveal") {
      const left = Math.max(0, (view.extra?.revealSeconds ?? pack?.reveal_time ?? 10) - (now - revealStartedAt) / 1000);
      revealLeft = Math.ceil(left);
      if (autoNext && left <= 0) next();
    }
  }

  function play() { engine?.play(); refresh(); }
  function buzz(teamId: string) { if (engine?.buzz(teamId)) refresh(); }
  // The last decision of the operator can be taken back: the state of the game before it is kept
  let undoState = $state.raw<{ engine: object; data: Record<string, unknown> } | null>(null);
  function copy<V>(value: V, seen = new Map<unknown, unknown>()): V {
    if (value === null || typeof value !== "object" || value instanceof Blob) return value;
    if (seen.has(value)) return seen.get(value) as V;
    const result: any = Array.isArray(value) ? [] : value instanceof Map ? new Map() : value instanceof Set ? new Set() : Object.create(Object.getPrototypeOf(value));
    seen.set(value, result);
    if (value instanceof Map) value.forEach((item, key) => result.set(key, copy(item, seen)));
    else if (value instanceof Set) value.forEach((item) => result.add(copy(item, seen)));
    else for (const key of Object.keys(value as object)) result[key] = copy((value as any)[key], seen);
    return result;
  }
  function remember() {
    if (!engine) return;
    const data = Object.fromEntries(Object.entries(engine).filter(([, value]) => typeof value !== "function"));
    try { undoState = { engine, data: copy(data) }; } catch { undoState = null; }
  }
  function undo() {
    if (!engine || undoState?.engine !== engine) return;
    Object.assign(engine, undoState.data);
    undoState = null;
    stopAudio();
    marathonSongId = "";
    lastPhase = null;
    refresh();
    // the melody of the question is loaded again and continues from the same place
    const state = engine.snapshot();
    if (state.phase !== "reveal") {
      prepareAudio(state);
      if (audio) audio.currentTime = Math.max(0, (state.song?.start_seconds ?? 0) + state.elapsed);
      if (state.phase === "playing" && !state.paused) void audio?.play().catch(() => {});
    }
  }
  // The answer reaches the projector only when the operator says so
  let answerShown = $state(false);
  let answerTimer: ReturnType<typeof setTimeout> | null = null;
  function award(teamId: string) {
    if (!engine) return;
    remember();
    engine.award(teamId);
    refresh();
  }
  function showAnswer() {
    if (!view || view.phase !== "reveal" || answerTimer) return;
    const extra = view.extra;
    const music = extra?.revealAudio ?? view.song?.audio;
    if (music) playRevealAudio(music, extra?.revealStart ?? 0, extra?.revealClip ?? 0);
    answerTimer = setTimeout(() => { answerTimer = null; if (view?.phase === "reveal") { answerShown = true; broadcast(); } }, music ? 3000 : 0);
    broadcast();
  }
  function stopPlayback() {
    stopAudio();
    if (bgAudio) { bgAudio.pause(); bgAudio.currentTime = bgAudio.duration || 0; }
    broadcast();
  }
  // back to the previous question: the states before every "next" are kept
  let past = $state.raw<{ engine: object; data: Record<string, unknown> }[]>([]);
  const soloTurn = $derived(view?.extra?.mechanic === "marathon" && view.phase === "playing");
  function stopTurn() { if (view?.extra?.turn) buzz(view.extra.turn.teamId); }
  function onSpace(event: KeyboardEvent) {
    if (event.code !== "Space" || !soloTurn || event.repeat || (event.target as HTMLElement)?.closest?.("input, textarea, select")) return;
    event.preventDefault();
    stopTurn();
  }
  // the melody of the start screen is chosen by the author in the settings of the pack
  const menuTrackUrl = $derived.by(() => {
    const media = $mediaStore.find((item) => item.uuid === pack.menu_music);
    return media ? URL.createObjectURL(media.blob) : null;
  });
  function goStep() {
    remember();
    if (undoState) past = [...past, undoState];
    undoState = null;
    answerShown = false;
    if (answerTimer) clearTimeout(answerTimer);
    answerTimer = null;
  }
  function goNext() {
    goStep();
    next();
  }
  function goBack() {
    const last = past[past.length - 1];
    if (!last) return;
    past = past.slice(0, -1);
    undoState = last;
    answerShown = false;
    undo();
  }
  function judge(correct: boolean) { remember(); engine?.judge(correct); refresh(); }
  // the music of the pause is the same as in the quiz
  $effect(() => {
    const el = pauseMusic;
    if (!el) return;
    el.volume = Math.min(1, 0.5 * gameVolume);
    if (view?.paused && !concertPayload) { if (el.paused) void el.play().catch(() => {}); }
    else { el.pause(); try { el.currentTime = 0; } catch { /* nothing to rewind */ } }
  });

  function closeSplash() {
    if (!splashUrl) return;
    const url = splashUrl;
    splashUrl = null;
    broadcast();
    // the projector gets the new state first
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function togglePause() { if (engine && view) { engine.pause(!view.paused); refresh(); } }
  async function endGame() {
    if (!(await confirmDialog("Завершить игру?", "Вы точно хотите закончить игру? Будут показаны итоги на текущий момент."))) return;
    undoState = null;
    engine?.finishNow();
    endedEarly = true;
    refresh();
    tableOnProjector = true;
    broadcast();
  }
  function skip() { remember(); engine?.skip(); refresh(); }
  function next() {
    if (concertPayload) return;
    if (view?.phase === "round_end" && pendingConcert) {
      if ($concertSetup.mode === "auto") startConcert(pendingConcert.id); else concertNeededHint = true;
      return;
    }
    engine?.nextRound(); refresh();
  }
  function adjust(teamId: string, delta: number) { engine?.adjust(teamId, delta); refresh(); }

  async function stopGame() {
    const ok = await confirmDialog("Закончить игру", "Игра будет остановлена, результаты пропадут. Продолжить?");
    if (!ok) return;
    resetGame();
  }

  function resetGame() {
    window.dispatchEvent(new Event("klark-menu-music-start"));
    if (splashUrl) { URL.revokeObjectURL(splashUrl); splashUrl = null; }
    concertPayload = null; closeConcertUrls();
    engine = null;
    view = null;
    lastPhase = null;
    stopAudio();
    stopPiano();
    notesKey = "";
    marathonSongId = "";
    stopBackground();
    releaseRoundImages();
    releaseCover();
    broadcast();
  }

  // ---- sound (it plays in the operator window) -----------------------------------------------------------------------

  function stopAudio() {
    reverseToken++; // a recording that is still being turned round is dropped
    if (audio) { audio.pause(); audio.src = ""; audio = null; }
    if (audioUrl) { URL.revokeObjectURL(audioUrl); audioUrl = null; }
    videoUrl = null;
    clipUrl = null;
  }

  function prepareAudio(state: MelodyState) {
    stopAudio();
    if (!state.song?.audio) return; // a question made of notes has no recording
    if (state.extra?.mechanic === "reverse") { void prepareReversedAudio(state); return; }
    const media = $mediaStore.find((item) => item.uuid === state.song?.audio);
    if (!media) { errorDialog("Нет аудиофайла", `Для мелодии «${state.song?.title ?? ""}» не найден аудиофайл.`); return; }
    audioUrl = URL.createObjectURL(media.blob);
    if (media.kind === "video") videoUrl = clipUrl = audioUrl; // the same file: the operator plays its sound, the projector shows the picture
    audio = new Audio(audioUrl);
    audio.preload = "auto";
    level(audio, media.blob);
    if (state.extra?.fullSong || state.song?.full_song) {
      // "play to the end": the time of the question is the length of the recording
      const current = audio;
      current.addEventListener("loadedmetadata", () => {
        if (audio !== current || !engine) return;
        engine.setGuessTime(current.duration);
        refresh();
      });
    }
  }

  function syncAudio(state: MelodyState) {
    if (state.phase === "intro" || state.phase === "rules" || state.phase === "board") { stopAudio(); return; }
    // marathon: a new melody of the set starts by itself after every answer
    if (state.extra?.mechanic === "marathon") {
      if (state.phase === "turn" || state.phase === "turn_end") { stopAudio(); marathonSongId = ""; return; }
      if (state.phase === "playing" && state.song && state.song.id !== marathonSongId) {
        marathonSongId = state.song.id;
        prepareAudio(state);
        if (audio) audio.currentTime = Math.max(0, state.song.start_seconds ?? 0);
      }
    }
    if (state.phase === "ready" && lastPhase !== "ready") prepareAudio(state);
    // the answer has its own music (another fragment of the song, the whole song): it replaces the melody of the question
    if (state.phase === "reveal" && lastPhase !== "reveal") { stopAudio(); answerShown = false; if (autoNext) queueMicrotask(showAnswer); }
    if (false && lastPhase !== "reveal" && autoNext && state.extra?.revealAudio) { playRevealAudio(state.extra.revealAudio, state.extra.revealStart ?? 0, state.extra.revealClip ?? 0); return; }
    if (!audio) return;
    if (state.phase === "playing" && lastPhase === "ready") audio.currentTime = Math.max(0, state.song?.start_seconds ?? 0);
    if (state.paused && !audio.paused) resumeAfterPause = true;
    const resume = resumeAfterPause && !state.paused && (state.phase === "reveal" || state.phase === "playing");
    if (!state.paused) resumeAfterPause = false;
    const shouldPlay = (state.phase === "playing" && !state.paused) || (state.phase === "reveal" && lastPhase !== "reveal") || resume;
    if (shouldPlay) {
      audio.play().catch(() => errorDialog("Звук не запустился", "Браузер не разрешил воспроизведение. Нажмите «Пауза» и затем «Продолжить»."));
    } else if (state.phase === "answering" || state.paused || state.phase === "finished" || state.phase === "lobby") {
      audio.pause();
    }
    if (state.phase === "ready" && lastPhase === "reveal") { /* the old audio was replaced above */ }
  }

  /** "Песня наоборот": the sound is turned around in memory and plays like a normal file, so pause and resume work as usual. */
  async function prepareReversedAudio(state: MelodyState) {
    const uuid = state.song?.audio;
    if (!uuid) return;
    const token = ++reverseToken;
    let blob = reversedCache.get(uuid);
    if (!blob) {
      const media = $mediaStore.find((item) => item.uuid === uuid);
      if (!media) { errorDialog("Нет аудиофайла", "В паке не найден файл этого вопроса."); return; }
      try {
        blob = await reverseAudioBlob(media.blob);
        reversedCache.set(uuid, blob);
      } catch {
        errorDialog("Не удалось развернуть звук", "Браузер не смог прочитать этот аудиофайл. Проверьте, что это MP3, WAV, OGG или M4A.");
        return;
      }
    }
    if (token !== reverseToken) return; // the operator has gone on to another question
    stopAudio();
    audioUrl = URL.createObjectURL(blob);
    audio = new Audio(audioUrl);
    level(audio, blob);
    if (state.extra?.fullSong) {
      const current = audio;
      current.addEventListener("loadedmetadata", () => { if (audio === current && engine) { engine.setGuessTime(current.duration); refresh(); } });
    }
    audio.loop = false;
  }

  function playRevealAudio(uuid: string, start = 0, clip = 0) {
    stopAudio();
    const media = $mediaStore.find((item) => item.uuid === uuid);
    if (!media) return;
    audioUrl = URL.createObjectURL(media.blob);
    audio = new Audio(audioUrl);
    level(audio, media.blob);
    if (start > 0) audio.currentTime = start;
    if (clip > 0) {
      const current = audio;
      const stopAt = start + clip;
      current.addEventListener("timeupdate", () => { if (current.currentTime >= stopAt) current.pause(); });
    }
    audio.play().catch(() => { /* the operator can start the sound by hand */ });
  }

  // ---- music of a round (it plays during the intro and the rules) and pictures of a round ----------------------------------

  function stopBackground() {
    if (bgAudio) { bgAudio.pause(); bgAudio.src = ""; bgAudio = null; }
    if (bgUrl) { URL.revokeObjectURL(bgUrl); bgUrl = null; }
    bgKey = "";
  }

  function syncBackground(state: MelodyState) {
    const uuid = state.phase === "intro" || state.phase === "rules" || state.phase === "round_end" ? (state.extra?.backgroundAudio ?? null) : null;
    if (!uuid) { stopBackground(); return; }
    bgVolume = Math.max(0, Math.min(1, (state.extra?.backgroundVolume ?? 60) / 100));
    if (bgAudio && bgKey === uuid) {
      bgAudio.volume = bgVolume * gameVolume;
      if (state.paused) bgAudio.pause(); else if (bgAudio.paused && !bgAudio.ended) bgAudio.play().catch(() => { /* by hand */ });
      return;
    }
    stopBackground();
    const media = $mediaStore.find((item) => item.uuid === uuid);
    if (!media) return;
    bgUrl = URL.createObjectURL(media.blob);
    bgAudio = new Audio(bgUrl);
    bgAudio.loop = false;
    bgAudio.volume = bgVolume * gameVolume;
    bgKey = uuid;
    bgAudio.play().catch(() => { /* the operator can start the sound by hand */ });
  }

  function imageUrlOf(uuid: string | null): string | null {
    if (!uuid) return null;
    const image = $imageStore.find((item) => String(item.uuid) === String(uuid));
    return image ? URL.createObjectURL(image.blob) : null;
  }

  function releaseRoundImages() {
    if (introImageUrl) { URL.revokeObjectURL(introImageUrl); introImageUrl = null; }
    if (revealImageUrl) { URL.revokeObjectURL(revealImageUrl); revealImageUrl = null; }
    if (questionImageUrl) { URL.revokeObjectURL(questionImageUrl); questionImageUrl = null; }
  }

  function prepareRoundImages(state: MelodyState) {
    if (!state.extra) return;
    if (state.phase === "intro" && lastPhase !== "intro") {
      if (introImageUrl) URL.revokeObjectURL(introImageUrl);
      introImageUrl = imageUrlOf(state.extra.introImage);
    }
    if (state.phase === "ready" && lastPhase !== "ready") {
      if (questionImageUrl) URL.revokeObjectURL(questionImageUrl);
      questionImageUrl = imageUrlOf(state.extra.questionImage);
    }
    if (state.phase === "reveal" && lastPhase !== "reveal") {
      if (revealImageUrl) URL.revokeObjectURL(revealImageUrl);
      revealImageUrl = imageUrlOf(state.extra.revealImage);
    }
  }

  function pickCell(id: string) {
    goStep();
    if (engine instanceof MelodyRoundsEngine) { engine.pickCell(id); refresh(); }
  }

  function chooseTeam(id: string) {
    if (engine instanceof MelodyRoundsEngine) { engine.setChooser(id); refresh(); }
  }

  function endRound() {
    if (engine instanceof MelodyRoundsEngine) { engine.endRound(); refresh(); }
  }

  // ---- notes with bets: the program plays the first notes of the MIDI file with a piano sound ---------------------------------

  function stopPiano() {
    if (piano) { piano.stop(); piano = null; }
  }

  async function playAttempt(uuid: string, count: number, mergeTies = true) {
    stopPiano();
    const cacheKey = `${uuid}:${mergeTies}`;
    let notes = midiCache.get(cacheKey);
    if (!notes) {
      const media = $mediaStore.find((item) => item.uuid === uuid);
      if (!media) { errorDialog("Нет MIDI-файла", "В паке не найден MIDI-файл этого вопроса."); return; }
      try {
        notes = parseMidi(new Uint8Array(await media.blob.arrayBuffer()), { mergeTies });
        midiCache.set(cacheKey, notes);
      } catch (error) {
        errorDialog("MIDI-файл не читается", error instanceof Error ? error.message : "Файл повреждён.");
        return;
      }
    }
    try {
      if (!pianoContext || pianoContext.state === "closed") pianoContext = new AudioContext();
      try { await pianoContext.resume(); } catch { /* the sound starts after the next click */ }
      piano = playPiano(pianoContext, notes, Math.max(1, Math.floor(count) || 1), gameVolume);
    } catch (error) {
      recordError("Ноты: пианино не сыграло", error);
      errorDialog("Ноты не сыграли", error instanceof Error ? error.message : "Не удалось воспроизвести ноты.");
    }
  }

  /** Plays the notes of the attempt when it begins (or when the operator asks to repeat them), stops the piano on any other screen. */
  function syncNotes(state: MelodyState) {
    const notes = state.extra?.notes;
    if (state.phase !== "notes" || !notes || !state.extra?.midi) { stopPiano(); notesKey = ""; return; }
    const key = `${state.song?.id ?? ""}:${notes.playToken}`;
    if (key === notesKey) return;
    notesKey = key;
    void playAttempt(state.extra.midi, notes.attemptBet, state.extra.mergeTies !== false);
  }

  function submitBets() {
    if (!(engine instanceof MelodyRoundsEngine) || !view?.extra?.notes) return;
    const { minNotes, maxNotes } = view.extra.notes;
    const bets: Record<string, number> = {};
    for (const [teamId, value] of Object.entries(betsInput)) {
      const bet = Number(value);
      if (value !== null && value !== undefined && Number.isInteger(bet)) bets[teamId] = bet;
    }
    if (!engine.placeBets(bets)) { errorDialog("Ставки не приняты", `Введите ставку хотя бы одной команде: целое число от ${minNotes} до ${maxNotes} нот.`); return; }
    betsInput = {};
    refresh();
  }

  function replayNotes() {
    if (engine instanceof MelodyRoundsEngine) { engine.replay(); refresh(); }
  }

  function answerNow() {
    if (engine instanceof MelodyRoundsEngine) { engine.answerNow(); refresh(); }
  }

  /** A round can have its own visual theme: the projector changes it when the round begins. */
  async function syncTheme(state: MelodyState) {
    const wanted = state.extra?.themeId || (themeId === AUTO_TOUR_THEME ? tourThemeId(state.extra?.mechanic) : themeId);
    if (wanted === appliedThemeId) return;
    appliedThemeId = wanted;
    const chosen = knownThemes().find((theme) => theme.id === wanted) ?? null;
    try { projectorTheme = chosen ? normalizeTheme(await prepareThemeForGame(chosen)) : null; } catch { projectorTheme = null; }
    themeDirty = true;
    broadcast();
    broadcast();
  }

  function proceed() {
    goStep();
    if (engine instanceof MelodyRoundsEngine) { engine.proceed(); refresh(); }
  }

  function releaseCover() {
    if (coverUrl) { URL.revokeObjectURL(coverUrl); coverUrl = null; }
  }

  function prepareCover(state: MelodyState) {
    releaseCover();
    const cover = $imageStore.find((item) => item.uuid === state.song?.cover);
    if (cover) coverUrl = URL.createObjectURL(cover.blob);
  }

  // ---- phones ------------------------------------------------------------------------------------------------------

  async function prepareJoinInfo(hotspot = false) {
    try {
      const info = await getNetworkInfo();
      // The hotspot of Windows always has an address of 192.168.137.x
      const host = (hotspot && info.addresses.find((address) => address.startsWith("192.168.137."))) || info.addresses[0];
      if (!host) { netStatus = "Не удалось определить IP-адрес компьютера. Подключите компьютер к Wi‑Fi или включите «Мобильную точку доступа» Windows и нажмите «Проверить сеть»."; return; }
      const port = info.port === 80 ? "" : `:${info.port}`;
      joinUrl = `http://${host}${port}/?melody=${room}`;
      qr = await QRCode.toDataURL(joinUrl, { width: 260, margin: 2, errorCorrectionLevel: "M" });
      netStatus = info.addresses.length > 1 ? "✓ Найдено несколько сетевых адресов, выбран первый" : "✓ Локальная сеть найдена";
    } catch (error) {
      recordError("Не удалось определить сеть для игры с телефонами", error, {});
      netStatus = "Не удалось определить локальную сеть. Проверьте подключение компьютера.";
    }
  }

  function playerById(id: number) { return lobbyPlayers.find((item) => item.id === id); }

  /** Seconds a player has to answer. In a game with rounds the setting of the round is used; 0 = no limit (the marathon). */
  function answerLimit(state: MelodyState): number {
    if (!useRounds) return ANSWER_SECONDS;
    if (state.extra?.mechanic === "marathon") return 0;
    return state.extra?.answerSeconds && state.extra.answerSeconds > 0 ? state.extra.answerSeconds : ANSWER_SECONDS;
  }

  /** The name of a phone player is checked by the server with the same rules as in the quiz. null = the name is fine. */
  async function nameProblem(name: string): Promise<string | null> {
    try {
      const filtering = packV2?.filtering ?? "Medium";
      const response = await fetch(`/api/melody/check-name?name=${encodeURIComponent(name)}&filtering=${encodeURIComponent(filtering)}`);
      const data = await response.json();
      return data && data.ok === false ? String(data.reason ?? "Это имя не подходит, выберите другое") : null;
    } catch {
      return null; // the server is on this computer: if it cannot answer, the game must not stop
    }
  }

  async function onPhoneMessage(id: number, data: PhoneToHost) {
    const entry = playerById(id);
    if (!entry) return;
    if (data.t === "join") {
      const name = String(data.name ?? "").trim().slice(0, 24);
      if (!name) { roomHost?.send(id, { t: "rejected", reason: "Введите имя" }); return; }
      const problem = await nameProblem(name);
      if (problem) { roomHost?.send(id, { t: "rejected", reason: problem }); return; }
      // the limit of the players is the one of the pack (as in the quiz); the old packs keep the old limit
      const limit = useRounds && packV2 ? packV2.max_players : MAX_PHONES;
      if (!entry.name && lobbyPlayers.filter((item) => item.name).length >= limit) { roomHost?.send(id, { t: "rejected", reason: `Игра заполнена: не больше ${limit} игроков` }); return; }
      if (lobbyPlayers.some((item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) { roomHost?.send(id, { t: "rejected", reason: "Это имя уже занято, выберите другое" }); return; }
      entry.name = name;
      roomHost?.send(id, { t: "joined" });
      if (engine) { engine.addTeam({ id: String(id), name }); refresh(); } else broadcastPhones();
      return;
    }
    if (!engine || !entry.name) return;
    if (data.t === "buzz") {
      if (engine.buzz(String(id))) refresh();
    } else if (data.t === "answer" && !useRounds && view?.phase === "answering" && view.buzzedTeamId === String(id) && view.song) {
      answerText = String(data.text ?? "").slice(0, 100);
      judge(songMatches(answerText, view.song));
    }
  }

  function kick(id: number) {
    roomHost?.send(id, { t: "kicked" });
    lobbyPlayers = lobbyPlayers.filter((item) => item.id !== id);
    if (engine) { engine.removeTeam(String(id)); refresh(); }
  }

  function phoneView(state: MelodyState): PhoneView {
    const idOf = (teamId: string | null) => (teamId === null ? null : Number(teamId));
    const nameOf = (teamId: string | null) => state.teams.find((team) => team.id === teamId)?.name ?? null;
    return {
      t: "state",
      packName: pack?.name ?? "",
      phase: state.phase,
      round: state.round,
      total: state.total,
      remaining: Math.max(0, Math.ceil(state.guessTime - state.elapsed)),
      paused: state.paused,
      maskedTitle: state.maskedTitle,
      artistHint: state.artistHint,
      textHint: state.textHint,
      buzzedId: idOf(state.buzzedTeamId),
      buzzedName: nameOf(state.buzzedTeamId),
      answerLeft: state.phase === "answering" ? answerLeft : null,
      verbal: useRounds,
      players: (state.phase === "finished" ? byStandings(state.teams, finalFor(view ?? state).rounds) : state.teams).map((team) => ({ id: Number(team.id), name: team.name, score: team.score, out: team.out })),
      reveal: state.phase === "reveal" && state.song ? { title: state.song.title, artist: state.song.artist, year: state.song.year } : null,
      result: state.result ? { kind: state.result.kind, winnerId: idOf(state.result.teamId), winnerName: nameOf(state.result.teamId), points: state.result.points } : null
    };
  }

  function broadcastPhones() {
    if (!phones || !roomHost) return;
    if (!view) { for (const item of lobbyPlayers) if (item.name) roomHost.send(item.id, { t: "joined" }); return; }
    roomHost.send("all", phoneView(view));
  }

  // ---- keyboard ----------------------------------------------------------------------------------------------------

  function onKeydown(event: KeyboardEvent) {
    if (view?.paused || splashUrl) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
    if (!view || concertPayload) return;
    if (!phones && view.phase === "playing" && /^[1-9]$/.test(event.key)) {
      const team = view.teams[Number(event.key) - 1];
      if (team) { event.preventDefault(); buzz(team.id); }
    } else if (view.phase === "answering") {
      if (event.key === "Enter") { event.preventDefault(); judge(true); }
      else if (event.key === "Backspace" || event.key === "Delete") { event.preventDefault(); judge(false); }
    } else if (event.key === " " && (view.phase === "ready")) { event.preventDefault(); play(); }
  }
  const gameEstimate = $derived(packV2 ? estimateMelody({
    pack: packV2,
    teams: phones ? namedPlayers.length || 4 : teams.length,
    autoNext,
    intermediate: (id) => intermediateOn && intermediateRounds[id] !== false,
    concert: $concertSetup.enabled ? concertDurations : undefined,
    recordings
  }) : null);
</script>

<svelte:window onkeydown={(event) => { onSpace(event); if (!event.defaultPrevented) onKeydown(event); }} />

<main class="mt">
  <header class="mt-top">
    <button class="btn btn--icon" onclick={appState.setHome}><Back /><span>В главное меню</span></button>
    {#if view}
      <button class="btn" onclick={openProjector}>🖥 Включить экран</button><ProjectorFullscreenButton />
      <button class="btn" onclick={stopGame}>⏹ Закончить игру</button>
    {/if}
  </header>

  {#if !view}
    <!-- SETUP -->
    <section class="card setup-card">
      <h1>{phones ? "▶ Игра с телефонами «Угадай мелодию»" : "👑 Командная игра «Угадай мелодию»"}</h1>
      {#if phones}
        <p class="hint">Участники подключаются со своих телефонов, жмут кнопку «Я ЗНАЮ!» и печатают ответ. Программа сама проверяет ответ (мелкие опечатки допускаются): вы только запускаете мелодии. Интернет не нужен, нужна общая Wi‑Fi сеть.</p>
      {:else}
        <p class="hint">Вы запускаете мелодию, а команды жмут кнопку в своём углу стола. Вы нажимаете кнопку команды, которая ответила первой, и говорите, верный ли ответ.</p>
      {/if}

      <div class="row">
        <button class="btn btn--icon" onclick={openPack}><Import /><span>Открыть пак мелодий</span></button>
        {#if pack}<span class="packinfo"><b>{pack.name}</b>{#if useRounds} · туров: {rounds} · вопросов: {playable}{:else} · мелодий в паке: {playable} · в игре: {rounds} · {pack.guess_time} сек. на мелодию{/if}</span>{:else}<span class="hint">Пак создаётся в разделе «Создать пак мелодий».</span>{/if}
      </div>

<div class="setup-cols"><div class="panel">
      {#if phones}
        <h2>Подключение телефонов</h2>
        <MelodyNetwork onReady={prepareJoinInfo} />
        <div class="join">
          {#if qr}<img class="qr" src={qr} alt="QR-код для подключения" />{:else}<div class="qr qr--empty">Определяем сеть…</div>{/if}
          <div class="join__text">
            <p class="hint">Участники сканируют QR-код камерой телефона, вводят имя и жмут «Войти в игру».</p>
            {#if joinUrl}<code class="url">{joinUrl}</code>{/if}
            <p>Код игры: <b class="code">{room}</b></p>
            <p class="hint">{netStatus}</p>
            <p class="hint" class:warn={!roomOnline}>{roomOnline ? "✓ Комната открыта" : roomMessage}</p>
            
          </div>
        </div>
        <h2>Подключились: {namedPlayers.length} из {MAX_PHONES}</h2>
        {#if namedPlayers.length === 0}<p class="hint">Пока никого нет.</p>{/if}
        <div class="teams">
          {#each namedPlayers as item (item.id)}
            <div class="team-row"><span class="num">{item.online ? "🟢" : "⚪"}</span><span>{item.name}</span><button class="mini" onclick={() => kick(item.id)} title="Удалить участника">✕</button></div>
          {/each}
        </div>
      {:else}
      <h2 class:hidden={soloTurn}>Команды</h2>
      <div class="teams" class:hidden={soloTurn}>
        {#each teams as team, index (team.id)}
          <div class="team-row">
            <span class="num">{index + 1}</span>
            <input class="input" maxlength="30" bind:value={team.name} />
            <button class="mini" onclick={() => removeTeam(team.id)} disabled={teams.length <= 2} title="Удалить команду">✕</button>
          </div>
        {/each}
      </div>
      <button class="btn" onclick={addTeam} disabled={teams.length >= MAX_TEAMS}>＋ Добавить команду</button>
      {/if}

</div><div class="panel">
      <h2>Оформление</h2>
      <label class="check"><input type="checkbox" bind:checked={autoNext} /> После показа ответа переходить к следующей мелодии автоматически</label>
      {#if useRounds && concertBlocks().length > 1}
        <label class="check"><input type="checkbox" bind:checked={intermediateOn} /> Показывать промежуточные результаты (таблицу баллов)</label>
          <label class="check"><input type="checkbox" bind:checked={finalOn} /> Итоговая таблица в конце игры</label>
        {#if intermediateOn}
          <div class="rounds-pick">
            <p class="hint">После каких туров показывать таблицу? Можно выбрать несколько туров. После последнего тура игра сразу переходит к итогам.</p>
            {#each concertBlocks().slice(0, -1) as block (block.id)}
              <label class="check"><input type="checkbox" checked={intermediateRounds[block.id] !== false} onchange={(event) => (intermediateRounds = { ...intermediateRounds, [block.id]: (event.currentTarget as HTMLInputElement).checked })} /> {block.name}</label>
            {/each}
          </div>
        {/if}
      {/if}
      {#if useRounds && packV2?.rounds.some((round) => round.mechanic === "categories")}
        <label class="check"><input type="checkbox" bind:checked={shuffleCategories} /> Музыкальные категории: перемешать вопросы внутри категорий (на поле не видно, на сколько баллов вопрос)</label>
      {/if}
      {#if marathonInPack}
        <label class="check"><input type="checkbox" bind:checked={shuffleMarathon} /> Марафон: перемешать песни всех игроков (каждому выпадают случайные песни из общего набора, без повторов, в прежнем количестве)</label>
      {/if}

</div></div>
<div class="row"><button class="btn" type="button" onclick={openDisplaySettings}>🖥 Настройки дисплея Windows</button></div>
      <div class="row">
        <button type="button" class="btn" onclick={downloadScript} disabled={!pack}>📄 Сценарий для ведущего</button>
        <button type="button" class="btn" onclick={() => (concertVisible = true)} disabled={!pack}>🎤 Режим концерта{$concertSetup.enabled ? " · включён" : ""}</button>
      </div>

      {#if gameEstimate}
        <p class="hint time-estimate" role="status" title={describeParts(gameEstimate)}>⏱ <strong>Примерное время игры: {formatApproxTime(gameEstimate.seconds)}</strong> (наведите курсор, чтобы увидеть, из чего складывается)</p>
      {/if}
      <div class="row"><button class="btn btn--primary start" onclick={startGame} disabled={!pack || (phones && namedPlayers.length === 0)}>▶ Начать игру</button></div>
    </section>

  {:else if view.phase === "finished"}
    {@const final = finalFor(view)}
        <section class="card">
      <h1>🏆 Игра завершена</h1>
        <FinalResultsTable participants={final.participants} rounds={final.rounds} participantLabel={final.label} title={pack.name || "Итоги игры"} />
        {#if finalOn || endedEarly}<div class="row"><button class="btn" type="button" onclick={toggleTable}>{tableOnProjector ? "Скрыть таблицу на проекторе" : "📊 Показать таблицу на проекторе"}</button></div>{/if}
      <div class="row">
        <button class="btn" onclick={resetGame}>Играть заново</button>
        <button class="btn" onclick={appState.setHome}>В главное меню</button>
      </div>
    </section>

  {:else}
    <!-- GAME -->
    <section class="card game"><div class="row"><button class="btn" type="button" onclick={goBack} disabled={!past.length || past[past.length - 1].engine !== engine}>⏮ Предыдущий вопрос</button><button class="btn" type="button" onclick={stopPlayback}>⏹ Завершить воспроизведение</button><button class="btn" type="button" onclick={endGame}>🏁 Завершить игру</button></div>
      <div class="status">
        <b>{view.extra ? `Тур ${view.extra.roundIndex + 1} из ${view.extra.roundCount}: ${view.extra.roundName}` : `Мелодия ${view.round + 1} из ${view.total}`}{view.extra && view.phase !== "intro" && view.phase !== "rules" ? ` · вопрос ${view.extra.questionIndex + 1} из ${view.extra.questionCount}` : ""}</b>
        <span class="phase">
          {#if view.phase === "intro"}Подводка тура{:else if view.phase === "round_end"}Итоги тура{:else if view.phase === "bets"}Ставки{:else if view.phase === "notes"}Звучат ноты{:else if view.phase === "turn"}Ход игрока{:else if view.phase === "turn_end"}Ход завершён{:else if view.phase === "board"}Выбор ноты{:else if view.phase === "rules"}Правила тура{:else if view.phase === "ready"}Готово к запуску{:else if view.phase === "playing"}{view.paused ? "⏸ Пауза" : "Играет"} · {remaining} сек.{:else if view.phase === "answering"}Отвечает команда{:else}Ответ на экране{/if}
        </span>
      </div>

      {#if !concertPayload}
        <div class="row pause-row"><button class="btn" class:btn--primary={view.paused} onclick={togglePause}>{view.paused ? "▶ Продолжить игру" : "⏸ Пауза"}</button>{#if view.paused}<span class="hint">Игра на паузе: на втором экране показана пауза, таймеры и звук остановлены.</span>{/if}</div>
      {/if}
      {#if splashUrl}
        <div class="row"><button class="btn btn--primary big" onclick={closeSplash}>▶ Начать игру</button><span class="hint">На втором экране показана заставка игры.</span></div>
      {/if}
      <div class="game-body" inert={view.paused || !!splashUrl}>
      {#if view.song && view.phase !== "reveal"}
        <div class="secret" title="Это видите только вы">🤫 Ответ: <b>{view.song.title}</b>{#if view.song.artist.trim()} · {view.song.artist}{/if}{#if view.song.extra_answers.length} <small>(также: {view.song.extra_answers.join("; ")})</small>{/if}</div>
      {/if}

      {#if view.extra?.notice}<p class="hint">⚠ {view.extra.notice}</p>{/if}

      {#if (view.phase === "playing" || view.phase === "answering") && view.guessTime > 0}<div class="bar"><div class="bar__fill" style={`width:${Math.max(0, 100 - (view.elapsed / view.guessTime) * 100)}%`}></div></div>{/if}

      
        {#if (view.phase === "playing" || view.phase === "answering") && view.extra}
          <p class="hint">{view.extra.promptBefore}{#if view.song?.hint} · 💡 {view.song.hint}{/if}{#if view.extra.comment}<br />📝 {view.extra.comment}{/if}</p>
        {/if}
        {#if (view.phase === "intro" || view.phase === "rules") && view.extra}
        <div class="reveal">
          {#if view.phase === "intro"}
            <h2>{view.extra.roundName}</h2>
            <p class="hint">Прочитайте подводку. Она показана на экране проектора.</p>
            {#if view.extra.introText}<p>{view.extra.introText}</p>{/if}
            <button class="btn btn--primary big" onclick={proceed}>Далее: правила тура →</button>
          {:else}
            <h2>Правила тура</h2>
            <p>{view.extra.rulesText}</p>
            <p class="hint">Вопросов в туре: {view.extra.questionCount}. {view.extra.points > 0 ? `За правильный ответ: ${view.extra.points}.` : ""}</p>
            <button class="btn btn--primary big" onclick={proceed}>▶ Начать тур</button>
          {/if}
        </div>
      {:else if view.phase === "round_end" && view.extra}
        <div class="reveal">
          <h2>Итоги тура «{view.extra.roundName}»</h2>
          {#if resultsFor(view)}
            {@const table = resultsFor(view)!}
            <div class="row"><button class="btn" type="button" onclick={toggleTable}>{tableOnProjector ? "Скрыть таблицу на проекторе" : "📊 Показать таблицу на проекторе"}</button></div>
            <IntermediateResultsTable participants={table.participants} rounds={table.rounds} participantLabel={phones ? "Игрок" : "Название команды"} />
          {:else}
            <p class="hint">Тур завершён. Промежуточные результаты для этого тура не показываются.</p>
          {/if}
          <button class="btn btn--primary big" onclick={goNext}>{resultsFor(view) ? "▶ Продолжить игру" : "Дальше →"}</button>
        </div>
      {:else if view.extra?.mechanic === "notes_bet" && view.phase === "ready"}
        <div class="reveal">
          <h2>О чём песня</h2>
          <p>{view.extra.promptBefore}</p>
          <p class="hint">Прочитайте текст игрокам (он показан и на проекторе), затем примите ставки.</p>
          <button class="btn btn--primary big" onclick={play}>Принять ставки →</button>
        </div>
      {:else if view.extra?.notes && view.phase === "bets"}
        <div class="reveal">
          <h2>Ставки: за сколько нот узнаете песню?</h2>
          <p class="hint">От {view.extra.notes.minNotes} до {view.extra.notes.maxNotes} нот. Пустое поле: команда не участвует. Отвечать будут по очереди, начиная с наименьшей ставки.</p>
          <div class="board-op-row">
            {#each view.teams as team (team.id)}
              <label>{team.name}: <input class="input num" type="number" min={view.extra.notes.minNotes} max={view.extra.notes.maxNotes} bind:value={betsInput[team.id]} /></label>
            {/each}
          </div>
          <button class="btn btn--primary big" onclick={submitBets}>▶ Играть ноты</button>
        </div>
      {:else if view.extra?.notes && view.phase === "notes"}
        <div class="judge">
          <p>Попытка {view.extra.notes.attemptNumber} из {view.extra.notes.bets.length}: <b>{view.extra.notes.attemptTeamName}</b> · ставка {view.extra.notes.attemptBet} нот</p>
          <p class="hint">Играет пианино. Когда ноты закончились, нажмите «Игрок отвечает».</p>
          <div class="row">
            <button class="btn" onclick={replayNotes}>↻ Сыграть ещё раз</button>
            <button class="btn btn--primary big" onclick={answerNow}>Игрок отвечает →</button>
          </div>
        </div>
      {:else if view.extra?.mechanic === "marathon" && view.phase === "turn" && view.extra.turn}
        <div class="reveal">
          <h2>Играет: {view.extra.turn.teamName}</h2>
          <p>Время на ход: {view.extra.turn.timeSeconds} сек. Мелодий в наборе: {view.extra.turn.deckSize}.</p>
          <p class="hint">Игрок слушает мелодии по очереди. Когда он узнал песню, нажмите «Стоп», таймер остановится, и он ответит.</p>
          <button class="btn btn--primary big" onclick={proceed}>▶ Начать ход</button>
        </div>
      {:else if view.extra?.mechanic === "marathon" && view.phase === "playing" && view.extra.turn}
        <div class="judge">
          <p>Играет: <b>{view.extra.turn.teamName}</b> · угадано: {view.extra.turn.correct} · мелодия {view.extra.turn.songNumber} из {view.extra.turn.deckSize}</p>
          <button class="btn btn--primary big stop-turn" onclick={stopTurn}>⏹ СТОП (пробел): игрок узнал песню</button>
        </div>
      {:else if view.extra?.mechanic === "marathon" && view.phase === "turn_end" && view.extra.turn}
        <div class="reveal">
          <h2>Ход завершён</h2>
          <p>{view.extra.turn.teamName}: угадано {view.extra.turn.correct}, +{view.extra.turn.points} баллов.</p>
          <button class="btn btn--primary big" onclick={() => { undoState = null; next(); }}>Дальше →</button>
        </div>
      {:else if view.phase === "board" && view.extra?.board}
        {@const board = view.extra.board}
        <div class="reveal">
          <h2>Выберите ноту</h2>
          <label class="hint">Выбирает команда:
            <select class="input" value={board.chooserTeamId ?? ""} onchange={(event) => chooseTeam(event.currentTarget.value)}>
              {#each view.teams as team (team.id)}<option value={team.id}>{team.name}</option>{/each}
            </select>
          </label>
          {#each board.categories as category}
            <div class="board-op-row">
              <b>{category.name || "Категория"}</b>
              {#each category.cells as cell (cell.id)}
                <button class="btn" disabled={cell.used} onclick={() => pickCell(cell.id)}>{cell.used ? "—" : board.hidePrices ? "♪" : cell.price}</button>
              {/each}
            </div>
          {/each}
          <button class="btn" onclick={endRound}>Завершить тур</button>
        </div>
      {:else if view.phase === "ready"}
          {#if !questionImageUrl && view.extra?.comment}<p class="hint">📝 {view.extra.comment}</p>{/if}
        <button class="btn btn--primary big" onclick={play}>▶ Запустить мелодию</button>
      {:else if view.phase === "answering" && buzzedTeam}
        <div class="judge">
          <p>🔔 Отвечает: <b>{buzzedTeam.name}</b>{phones ? ` · осталось ${answerLeft} сек.` : ""}</p>
          {#if phones}<p class="hint">Ответ проверяется автоматически, когда игрок его отправит. Если нужно решить самому, нажмите кнопку.</p>{/if}
          <div class="row">
            <button class="btn btn--primary big ok" onclick={() => judge(true)}>✓ Верно (Enter)</button>
            <button class="btn big no" onclick={() => judge(false)}>✗ Неверно (Backspace)</button>
          </div>
        </div>
      {:else if view.phase === "reveal"}
        <div class="reveal">
          <h2>{view.song?.title}</h2>
          <p>{view.song?.artist}{view.song?.year ? ` · ${view.song.year}` : ""}</p>
          {#if view.extra?.fullText}<p>{view.extra.fullText}</p>{/if}
          {#if view.extra?.comment}<p class="hint">📝 Заметка ведущему: {view.extra.comment}</p>{/if}
            {#if view.result?.kind !== "correct"}
              <p class="hint">Кто ответил правильно? Если никто, просто покажите ответ.</p>
              <div class="row">{#each view.teams as team (team.id)}<button class="btn" type="button" onclick={() => award(team.id)}>✅ {team.name}</button>{/each}</div>
            {/if}
            {#if !answerShown}<button class="btn btn--primary big" onclick={showAnswer}>📢 Показать ответ на проекторе</button>{/if}
          <p>{#if view.result?.kind === "correct"}✅ Угадала команда «{view.teams.find((team) => team.id === view.result?.teamId)?.name}»: +{view.result.points}{#if !view.extra} (бонус за скорость {view.result.speedBonus}, за серию {view.result.streakBonus}){/if}{:else if view.result?.kind === "skipped"}Мелодия пропущена{:else}Никто не угадал{/if}</p>
          <button class="btn btn--primary big" onclick={() => { undoState = null; next(); }}>{view.round + 1 >= view.total ? "🏁 К итогам" : view.extra ? "Дальше →" : "Следующая мелодия →"}{autoNext ? ` (${revealLeft})` : ""}</button>
        </div>
      {/if}

      {#if undoState && undoState.engine === engine}
        <div class="row"><button class="btn" type="button" onclick={undo}>↩ Отменить последнее решение</button></div>
      {/if}

      {#if view.phase === "playing" || view.phase === "answering" || view.phase === "ready" || view.phase === "bets" || view.phase === "notes"}
        <div class="row">
          <button class="btn" onclick={skip}>⏭ Пропустить мелодию</button>
        </div>
      {/if}

      <h2>{phones ? "Игроки" : "Команды"} {view.phase === "playing" ? (phones ? "— жмут кнопки на телефонах" : "— нажмите кнопку той, что ответила первой (клавиши 1–9)") : ""}</h2>
      <div class="team-grid">
        {#each view.teams as team, index (team.id)}
          <div class="team" class:team--out={team.out} class:team--buzz={team.id === view?.buzzedTeamId}>
            <button class="team-button" onclick={() => buzz(team.id)} disabled={phones || view?.phase !== "playing" || team.out}>
              <span class="key">{index + 1}</span>
              <span class="name">{team.name}</span>
              {#if team.out}<small>выбыла из этой мелодии</small>{/if}
            </button>
            {#if phones}<button class="mini" onclick={() => kick(Number(team.id))} title="Удалить игрока">✕</button>{/if}
          </div>
        {/each}
      </div>
      </div>
    </section>
  {/if}
</main>

<audio bind:this={pauseMusic} loop preload="auto" src="/media/shagi-v-neizvedannoe-2-8224a9.mp3" aria-hidden="true"></audio>
<ConcertSetupModal bind:visible={concertVisible} blocks={concertBlocks()} />
{#if concertPayload}
  <ConcertOperatorPanel payload={concertPayload} paused={concertPaused} mode={$concertSetup.mode} blocked={concertBlocked} ended={concertEnded} progress={concertProgress}
    onSeek={(time) => channel?.postMessage({ type: "concert-seek", id: concertPayload?.id, time })}
    onTogglePause={() => { concertPaused = !concertPaused; broadcast(); }} onFinish={finishConcert} />
{:else if pendingConcert && $concertSetup.mode === "manual"}
  <ConcertStartButton floating title={pendingConcert.title} onclick={() => startConcert(pendingConcert!.id)} />
  {#if concertNeededHint}<p class="concert-hint" role="status">Сначала запустите концертный номер, потом начнётся следующий тур.</p>{/if}
{/if}

<style>
  .concert-hint { position: fixed; left: 50%; bottom: 1rem; transform: translateX(-50%); z-index: 70; padding: .6rem 1rem; border-radius: .6rem; background: #1d2440; color: #fff; }
  .mt { height: 100%; overflow-y: auto; padding: 1rem 1rem 5rem; box-sizing: border-box; display: grid; gap: 1rem; align-content: start; }
  .mt-top { display: flex; gap: 0.6rem; flex-wrap: wrap; }
  .card { background: var(--surface); border: 1px solid var(--surface-light); border-radius: 0.8rem; padding: 1.2rem; display: grid; gap: 0.9rem; max-width: 70rem; width: 100%; margin: 0 auto; box-sizing: border-box; }
  h1, h2 { margin: 0; }
  .hint { margin: 0; opacity: 0.75; line-height: 1.45; }
  .row { display: flex; gap: 0.7rem; align-items: center; flex-wrap: wrap; }
  .packinfo { opacity: 0.9; }
  .teams { display: grid; gap: 0.5rem; max-width: 30rem; }
  .team-row { display: grid; grid-template-columns: 2rem 1fr 2.2rem; gap: 0.5rem; align-items: center; }
  .num { opacity: 0.6; text-align: center; }
  .field { display: grid; gap: 0.3rem; max-width: 30rem; }
  .check { display: flex; gap: 0.5rem; cursor: pointer; }
  .mini { width: 2.2rem; height: 2.2rem; border: 1px solid var(--surface-light); border-radius: 0.5rem; background: var(--app-background); color: inherit; cursor: pointer; }
  .mini:disabled { opacity: 0.35; cursor: default; }
  .start, .big { padding: 0.9rem 1.6rem; font-size: 1.15rem; }
  .status { display: flex; justify-content: space-between; gap: 1rem; flex-wrap: wrap; font-size: 1.1rem; }
  .phase { opacity: 0.85; }
  .secret { padding: 0.6rem 0.9rem; border-radius: 0.6rem; background: var(--app-background); border: 1px dashed var(--surface-light); }
  .bar { height: 0.7rem; border-radius: 1rem; background: var(--app-background); overflow: hidden; }
  .bar__fill { height: 100%; background: var(--primary); transition: width 0.2s linear; }
  .judge { display: grid; gap: 0.6rem; }
  .judge p { margin: 0; font-size: 1.4rem; }
  .ok { background: #2e9d57; }
  .no { background: #c0443c; color: #fff; }
  .reveal { display: grid; gap: 0.5rem; }
  .reveal p { margin: 0; }
  .team-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: 0.8rem; }
  .team { display: grid; gap: 0.4rem; padding: 0.6rem; border-radius: 0.8rem; border: 1px solid var(--surface-light); background: var(--app-background); }
  .team--out { opacity: 0.45; }
  .team--buzz { outline: 3px solid var(--primary); }
  .team-button { display: grid; gap: 0.2rem; padding: 0.9rem; border-radius: 0.6rem; border: none; background: var(--primary); color: #fff; cursor: pointer; font-size: 1.1rem; text-align: center; }
  .team-button:disabled { background: var(--surface-light); cursor: default; opacity: 0.7; }
  .key { opacity: 0.8; font-size: 0.9rem; }
  .name { font-weight: 700; overflow-wrap: anywhere; }
  .score { display: flex; justify-content: center; align-items: center; gap: 0.8rem; font-size: 1.4rem; }
  .final { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  .final li { display: grid; grid-template-columns: 3rem 1fr auto; gap: 1rem; padding: 0.7rem 1rem; border-radius: 0.6rem; background: var(--app-background); font-size: 1.3rem; }
  .join { display: flex; gap: 1.2rem; flex-wrap: wrap; align-items: center; }
  .qr { width: 15rem; height: 15rem; border-radius: 0.8rem; background: #fff; }
  .qr--empty { display: grid; place-items: center; color: #333; text-align: center; padding: 1rem; box-sizing: border-box; }
  .join__text { display: grid; gap: 0.5rem; max-width: 30rem; }
  .url { word-break: break-all; padding: 0.4rem 0.6rem; border-radius: 0.5rem; background: var(--app-background); }
  .code { font-size: 1.6rem; letter-spacing: 0.2em; }
  .warn { color: #ffb4a8; }
  .board-op-row { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; margin: 0.4rem 0; }
  .board-op-row b { min-width: 12rem; }
  .media-stage { position: relative; height: 70vh; background: #000; border-radius: 0.8rem; overflow: hidden; }
  .media-stage :is(img, video) { width: 100%; height: 100%; object-fit: contain; }
  .media-text { position: absolute; left: 2%; right: 2%; bottom: 2%; padding: 0.8rem 1rem; border-radius: 0.8rem; background: #0009; color: #fff; backdrop-filter: blur(8px); text-align: center; font-size: 1.2rem; }
  .media-text:empty { display: none; }
  /* The settings of the coming game look as in the quiz: a header and panels side by side */
  .setup-card { max-width: 90rem; background: transparent; border: 0; }
  .setup-card h1 { text-align: center; margin: 0; }
  .setup-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr)); gap: 1rem; align-items: start; }
  .panel { display: grid; gap: 0.8rem; align-content: start; padding: 1.2rem; border-radius: 1rem; background: var(--surface); border: 1px solid var(--surface-light); box-shadow: 0 0.6rem 1.8rem #0004; }
  .panel h2 { margin: 0; padding-bottom: 0.5rem; border-bottom: 2px solid var(--primary); font-size: 1.15rem; }
  .setup-card .start { font-size: 1.3rem; padding: 1rem 2.5rem; margin-inline: auto; }
  .hidden { display: none !important; }
  .stop-turn { width: 100%; font-size: 1.8rem; padding: 1.5rem; background: #d62828; }
</style>
