<script lang="ts">
  import { confirmDialog } from "$stores/dialogStore.svelte.ts";
  import ProjectorFullscreenButton from "$components/ProjectorFullscreenButton.svelte";
  import { get } from "svelte/store";
  import { onMount, untrack } from "svelte";
  import Crown from "$assets/icons/crown.svg?component";
  import Medal from "$assets/icons/medal.svg?component";
  import IntermediateResultsTable from "$components/IntermediateResultsTable.svelte";
  import ConcertScreen from "$components/ConcertScreen.svelte";
  import { boostAlarm } from "$lib/utils/alarmBoost";
  import { measureQuestionAudio } from "$lib/utils/audioDuration";
  import ConcertOperatorPanel from "$components/ConcertOperatorPanel.svelte";
  import ConcertSetupModal from "$components/ConcertSetupModal.svelte";
  import ConcertStartButton from "$components/ConcertStartButton.svelte";
  import { describeParts, estimateQuiz, formatApproxTime as formatTime, measureConcert, concertTotal, type Estimate } from "$lib/utils/gameDuration";
  import { closeConcertUrls, concertBreakLabel, concertSetup, findConcertBreak, openConcertPayload, type ConcertPayload } from "$stores/concertStore";
  import { QuestionType, type Question } from "$api/models";
  import { decorationMotion, screenTimelineMs } from "$lib/utils/themeMotion";
  import type { PaperDocxForm, PaperDocxQuestion, PaperDocxSection } from "$lib/utils/paperDocx";
  import { buildPaperExcel, parsePaperExcel, mapPaperExcelToMarks, XLSX_MIME, type PaperExcelMarks, type PaperExcelModel } from "$lib/utils/paperExcel";
  import { loadQuizBlob } from "$lib/utils/format";
  import { pickQuizFolder, saveLocalFile } from "$lib/api/http";
  import { imagePreviewStore } from "$stores/imageStore";
  import stateContext from "$lib/context/state";
  import Back from "$assets/icons/back.svg?component";
  import Play from "$assets/icons/play.svg?component";
  import Import from "$assets/icons/import.svg?component";
  import HelpTooltip from "$components/editor/HelpTooltip.svelte";
  import { findMedia, mediaStore } from "$stores/mediaStore";
  import { imageStore } from "$stores/imageStore";
  import { APP_VERSION } from "$lib/constants";
  import { CompatibilityError, INCOMPATIBLE_TITLE } from "$lib/versions";
  import ProjectorQuestionVideo from "$lib/components/ProjectorQuestionVideo.svelte";
  import { saveHostScriptDoc } from "$lib/utils/hostScript";
  import { saveAnalyticsGame, type AnalyticsMode } from "$lib/analytics";
  import FinalResultsTable from "$components/FinalResultsTable.svelte";
  import PrizeWinnersScreen from "$components/PrizeWinnersScreen.svelte";
  import { builtInThemes, installThemeFont, normalizeTheme, resolveThemeScreenKind, themeCss, themeScreen, type ThemeScreenKind, type VisualTheme } from "$lib/visualTheme";

  let preGameMusic = $state<HTMLAudioElement | null>(null);
  let preGameMusicBlocked = $state(false);
  let operatorBackgroundMusic = $state<HTMLAudioElement | null>(null);
  let operatorQuestionAudio = $state<HTMLAudioElement | null>(null);
  let operatorGameAudio = $state<HTMLAudioElement | null>(null);
  // An <audio> element plays only the sound track of the video file. A hidden <video> decoded every frame a
  // second time next to the projector, which made the projector video stutter on weak computers.
  // A <video> element (not <audio>): it plays the sound of every video container/codec combination that the picture can play;
  // an <audio> element refused some of the very same files, so the sound of some videos was missing.
  let operatorQuestionVideo = $state<HTMLVideoElement | null>(null);
  let operatorRevealMedia = $state<HTMLMediaElement | null>(null);
  let operatorPauseMusic = $state<HTMLAudioElement | null>(null);
  let operatorAlarm = $state<HTMLAudioElement | null>(null);
  let operatorAlarmWasActive = false;
  const operatorAlarmOn = $derived(
    !projector && running && !gamePaused && ((mode !== "paper" && remaining > 0 && remaining <= 5) || (mode === "paper" && ((paperPhase === "answering" && paperRemaining > 0 && paperRemaining <= 5) || (paperPhase === "submitting" && paperRemaining > 0 && paperRemaining <= 5))))
  );
  let operatorVolume = $state(1);
  let analyticsStartedAt = $state(0);
  let analyticsGameId = $state("");
  let analyticsRecorded = $state(false);
  const operatorMediaUrls = new Map<string, string>();

  function localMediaUrl(uuid: string | null | undefined): string | null {
    if (!uuid) return null;
    const existing = operatorMediaUrls.get(uuid);
    if (existing) return existing;
    const media = findMedia(uuid);
    if (!media) return null;
    const url = URL.createObjectURL(media.blob);
    operatorMediaUrls.set(uuid, url);
    return url;
  }

  // The single playback routine of the operator window. The tour background music and the music of a question both
  // use it, so they behave identically: the source is attached once per file, the volume follows the game volume,
  // and the element plays while `active` is true and is paused otherwise. Only the rule that decides `active` and the
  // `loop` flag differ between the two (the tour music loops, the music of a question plays once and is not looped).
  function driveOperatorAudio(el: HTMLMediaElement, ref: { uuid: string; volume?: number } | null | undefined, active: boolean, loop: boolean, startAt: number | null = null) {
    el.loop = loop;
    el.dataset.baseVolume = String(ref?.volume ?? 1);
    el.volume = operatorVolume * Number(el.dataset.baseVolume);
    const url = localMediaUrl(ref?.uuid);
    let sourceChanged = false;
    if (el.src !== (url ?? "")) {
      el.src = url ?? ""; el.currentTime = 0; sourceChanged = true;
      // The log names the file if the browser refuses it.
      const stored = findMedia(ref?.uuid);
      el.dataset.mediaUuid = ref?.uuid ?? ""; el.dataset.mediaName = stored?.name ?? ""; el.dataset.mediaMime = stored?.mime ?? ""; el.dataset.mediaSize = String(stored?.size ?? "");
    }
    // A file the browser has refused is not requested again by every later update (each request wrote an error to the log).
    if (el.error && !sourceChanged) return;
    if (active && url) {
      // The sound of a question video joins at the position the projector picture has reached (applied once).
      if (startAt !== null && el.paused) { try { el.currentTime = startAt; } catch {} }
      // A finished, non-looped track is not restarted by an unrelated re-run (for example a volume change).
      if (loop || sourceChanged || !el.ended) void el.play().catch(() => {});
    } else el.pause();
  }

  function setOperatorVolume(value: number) {
    operatorVolume = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1));
    for (const el of [operatorBackgroundMusic, operatorQuestionAudio, operatorQuestionVideo, operatorRevealMedia, operatorPauseMusic, operatorAlarm]) {
      if (el) el.volume = operatorVolume * Number(el.dataset.baseVolume ?? 1);
    }
  }

  function startPreGameMusic() { /* Menu music is owned by App.svelte and plays on the operator PC. */ }
  function stopPreGameMusic() { /* Menu music is owned by App.svelte and plays on the operator PC. */ }

  $effect(() => {
    if (!running && !forceFinished) startPreGameMusic();
    else stopPreGameMusic();
  });

  // Menu music belongs only to the lobby/menu. Teams.svelte stays mounted
  // while the game is running, so explicitly stop the App-level menu music
  // when gameplay starts or the final screen is reached.
  $effect(() => {
    if (running || forceFinished) {
      window.dispatchEvent(new Event("klark-menu-music-stop"));
    }
  });

  // Keep the projector alive on final/round-result screens. It is closed only
  // by an explicit operator action (New game / close projector), not by state changes.

  $effect(() => {
    if (projector) return;
    const savedRaw = localStorage.getItem("klark-quizmaster-game-volume");
    const saved = savedRaw === null || savedRaw === "" ? NaN : Number(savedRaw);
    if (Number.isFinite(saved)) setOperatorVolume(saved);
    const onVolume = (event: Event) => setOperatorVolume(Number((event as CustomEvent<number>).detail));
    window.addEventListener("klark-game-volume-changed", onVolume);
    return () => window.removeEventListener("klark-game-volume-changed", onVolume);
  });

  $effect(() => {
    if (projector) return;
    const el = operatorBackgroundMusic;
    // In turn-based and first-to-answer games, only the tour background track is used.
    // It continues through correct-answer reveals and loops; answer_audio is reserved
    // for the paper mode. A question's own audio/video takes exclusive audio focus.
    const continuousTourMusic = mode === "standard" || mode === "first";
    const paperReveal = mode === "paper" && paperPhase === "reveal";
    const paperRepeat = mode === "paper" && paperPhase === "repeat";
    const answerPhase = showCorrectAnswer || roundBreak || paperReveal;
    // The answer-reveal music of the tour; when the author did not set one, the tour music simply continues.
    const source = (continuousTourMusic ? currentRoundAudioBlock?.background_audio : (answerPhase ? (currentRoundAudioBlock?.answer_audio ?? currentRoundAudioBlock?.background_audio) : currentRoundAudioBlock?.background_audio)) ?? null;
    // The game-wide presentation remains silent. Pause music takes precedence via gamePaused.
    // The question's own audio/video takes exclusive audio focus only while the question is being asked.
    // While the correct answer is shown the tour music plays again, unless the author attached an audio or
    // video to the answer itself (that media is played instead).
    // A video holds the audio focus only while it is playing; once the question is shown without the video
    // (the timer is running) the tour music starts. A question with its own audio keeps the music silent.
    const videoPlaying = !!currentQuestion?.video && (questionVideoWaiting || paperVideoWaiting);
    const ownMedia = (!!currentQuestion?.audio || videoPlaying) && !answerPhase && !paperRepeat;
    const paperRevealItem = paperReveal && paperAnswerRevealed ? (roundRevealItems[paperRevealIndex] ?? null) : null;
    const answerOwnMedia = (showCorrectAnswer && (!!currentQuestion?.reveal_audio || !!currentQuestion?.reveal_video))
      || (!!paperRevealItem && (!!paperRevealItem.reveal_audio_uuid || !!paperRevealItem.reveal_video_uuid));
    const active = !!source && running && !gamePaused && !presentationActive && !ownMedia && !answerOwnMedia && !gameMusicActive && !concertPayload;
    if (!el) return;
    driveOperatorAudio(el, source, active, true);
  });

  // v1.4: the music of the game itself (set in the quiz settings). It plays while the title slide and the rules are shown
  // at the start and while the final results are shown at the end, with the very same routine as the tour music (looped).
  const gameMusicActive = $derived(
    !projector && running && !gamePaused && !!quizGameAudio &&
    (presentationActive || forceFinished || (mode === "paper" ? paperFinished : finished))
  );

  $effect(() => {
    if (projector) return;
    const el = operatorGameAudio;
    if (!el) return;
    driveOperatorAudio(el, quizGameAudio, gameMusicActive, true);
  });

  // v1.4: the music of a question. It is played by the very same routine as the tour music (driveOperatorAudio) and
  // is not looped. Before 1.4 the rule required `remaining > 0`; that counter exists only in the live modes, so in
  // the paper mode ("По бланкам") the music of a question never started. The rule now knows both families of modes.
  const questionAudioActive = $derived.by(() => {
    if (projector || !running || gamePaused || presentationActive || !currentQuestion?.audio) return false;
    if (mode === "paper") return paperPhase === "answering" && !paperTimeExpired && !paperSubmissionLocked;
    return !roundIntroActive && !roundBreak && !showCorrectAnswer && !answered && !skipped && !timeExpired && remaining > 0;
  });

  $effect(() => {
    if (projector) return;
    const el = operatorQuestionAudio;
    if (!el) return;
    driveOperatorAudio(el, currentQuestion?.audio ?? null, questionAudioActive, false);
  });

  // The file may become playable a moment after play() was requested (large file, slow disk): start it then.
  function resumeQuestionAudioWhenReady() {
    const el = operatorQuestionAudio;
    if (!el || !questionAudioActive || !el.paused || el.ended) return;
    void el.play().catch(() => {});
  }

  // v1.4: the question video is shown by the projector as a MUTED picture (<ProjectorQuestionVideo>); the SOUND of the
  // video is played by this (operator) window with the very same routine as the tour music and the music of a question
  // (driveOperatorAudio), not looped. The operator window has been clicked, so the browser always lets it play; the
  // projector window is never clicked, and a video with sound there was refused by the browser. Whenever the picture
  // starts or goes on after a pause the projector reports where it is (message "projector-video-sound") and the sound is
  // brought to that position (alignVideoSound). When no projector window starts the video within a few seconds (a game
  // played from a single window) the sound starts after that pause.
  let videoFallbackAudio = $state(false);
  let projectorVideoStarted = false;
  let videoSoundTarget: number | null = null;
  $effect(() => {
    if (projector) return;
    const waiting = !!currentQuestion?.video && (questionVideoWaiting || paperVideoWaiting) && paperPhase !== "repeat" && running;
    projectorVideoStarted = false;
    if (!waiting) { videoFallbackAudio = false; videoSoundTarget = null; return; }
    const timer = setTimeout(() => { if (!projectorVideoStarted) videoFallbackAudio = true; }, 6000);
    return () => clearTimeout(timer);
  });

  function alignVideoSound(time: number) {
    videoSoundTarget = Math.max(0, Number.isFinite(time) ? time : 0) + 0.12;
    applyVideoSoundTarget();
  }

  // The sound is moved only when it is really out of step (more than a third of a second), once per report.
  function applyVideoSoundTarget() {
    const el = operatorQuestionVideo;
    if (!el || videoSoundTarget === null || el.readyState < 1) return;
    const target = videoSoundTarget;
    videoSoundTarget = null;
    if (Math.abs(el.currentTime - target) > 0.35) { try { el.currentTime = target; } catch {} }
  }

  $effect(() => {
    if (projector) return;
    const el = operatorQuestionVideo;
    if (!el) return;
    const active = !!currentQuestion?.video && videoFallbackAudio && running && !gamePaused && !answered && !skipped && (questionVideoWaiting || paperVideoWaiting) && paperPhase !== "repeat";
    driveOperatorAudio(el, currentQuestion?.video ?? null, active, false);
    applyVideoSoundTarget();
  });

  // If the video file cannot be loaded at all (missing or damaged), the video slide must not hold the game forever.
  $effect(() => {
    if (projector) return;
    const waiting = !!currentQuestion?.video && (questionVideoWaiting || paperVideoWaiting) && running && !gamePaused;
    if (!waiting) return;
    const watchdog = setTimeout(() => {
      const el = operatorQuestionVideo;
      if (!projectorVideoStarted && (!el || (el.readyState === 0 && !el.duration))) {
        console.warn("Видео вопроса не загрузилось — продолжаем игру без него.");
        handleQuestionMediaEnded();
      }
    }, 30000);
    return () => clearTimeout(watchdog);
  });

  $effect(() => {
    if (projector) return;
    const el = operatorAlarm;
    const active = operatorAlarmOn;
    if (!el) return;
    void boostAlarm(el);

    // Keep the operator alarm element playing silently from the beginning of
    // the game. Chromium may block a newly-started audible element when the
    // timer reaches 5 seconds, so the audible transition must happen on an
    // element that is already playing.
    if (!active) {
      operatorAlarmWasActive = false;
      el.muted = true;
      el.volume = 0;
      if (el.paused) void el.play().catch(() => {});
      return;
    }

    el.volume = operatorVolume;
    el.muted = false;
    if (!operatorAlarmWasActive) {
      try { el.currentTime = 0; } catch {}
      operatorAlarmWasActive = true;
    }
    if (el.paused) void el.play().catch(() => {});
  });

  $effect(() => {
    if (projector) return;
    const el = operatorPauseMusic;
    if (!el) return;
    el.volume = 0.5 * operatorVolume;
    if (gamePaused) { if (el.paused) void el.play().catch(() => {}); }
    else { el.pause(); try { el.currentTime = 0; } catch {} }
  });

  $effect(() => {
    if (projector) return;
    const item = roundRevealItems[roundRevealIndex] ?? null;
    const paperItem = mode === "paper" && paperPhase === "reveal" && paperAnswerRevealed ? (roundRevealItems[paperRevealIndex] ?? null) : null;
    const uuid = roundAnswerRevealed ? (item?.reveal_video_uuid ?? item?.reveal_audio_uuid ?? null)
      : paperItem ? (paperItem.reveal_video_uuid ?? paperItem.reveal_audio_uuid ?? null) : null;
    const el = operatorRevealMedia;
    if (!el) return;
    const url = localMediaUrl(uuid);
    if (el.src !== (url ?? "")) { el.src = url ?? ""; el.currentTime = 0; }
    el.volume = operatorVolume;
    if (url && ((roundShowAnswers && roundAnswerRevealed) || paperItem) && !gamePaused) void el.play().catch(() => {}); else el.pause();
  });

  type Team = { name: string; score: number };


  const appState = stateContext.get();
  let questions: Question[] = $state([]);
  let quizName = $state("");
  // Length of the music of the questions (uuid -> ms). A question with music lasts exactly as long as the music.
  let audioDurationsMs = $state<Record<string, number>>({});
  function questionAudioMs(question: Question | null | undefined): number | null {
    const uuid = question?.audio?.uuid;
    const ms = uuid ? audioDurationsMs[uuid] : undefined;
    return ms && ms >= 1000 ? ms : null;
  }
  // The start slide of the pack: the picture and the text that the author set for it
  let quizStartImageUuid = $state<string | null>(null);
  let quizStartText = $state("");
  let organizerCommentsEnabled = $state(false);
  let organizerComments = $state("");
  let quizDataBlocks = $state<any[]>([]);
  // Raw state: themes (embedded images, GIFs, fonts) are replaced as a whole and never edited in place.
  let quizThemes = $state.raw<VisualTheme[]>([]);
  let quizDefaultThemeId = $state<string | null>(null);
  let quizNoTourSettings = $state<any>({ answer_time: 15000, background_audio: null, answer_audio: null });
  // The music of the game itself (quiz settings): title slide and rules at the start, final results at the end.
  let quizGameAudio = $state<{ uuid: string; volume: number } | null>(null);
  let teams: Team[] = $state([
    { name: "Команда 1", score: 0 },
    { name: "Команда 2", score: 0 }
  ]);
  let questionIndex = $state(0);
  let running = $state(false);
  let selectedTeam = $state<number | null>(null);
  let answered = $state(false);
  let remaining = $state(0);
  let timer: ReturnType<typeof setInterval> | null = null;
  let error = $state("");
  let unsupportedPackMessage = $state("");
  // True when the pack was refused because it was made by a newer program (a different window title and text).
  let unsupportedPackIsVersion = $state(false);
  let firstStopped = $state(false);
  let presentationActive = $state(false);
  let presentationSlide = $state(1);
  let tourStartScores = $state<number[]>([]);
  let firstAnswerResult = $state<"correct" | "wrong" | null>(null);
  let mode = $state<"standard" | "first" | "paper">("standard");
  let timeoutAdvance = $state<"auto" | "manual">("auto");
  // How slides with the correct answers are switched: "auto" or only on the operator's command. Not chosen yet
  // (null) means the historical default of each mode: live modes advance by themselves, paper mode waits.
  let revealControl = $state<"operator" | "auto" | null>(null);
  const revealAuto = $derived((revealControl ?? (mode === "paper" ? "operator" : "auto")) === "auto");
  function setRevealControl(value: "operator" | "auto") {
    revealControl = value;
    timeoutAdvance = value === "auto" ? "auto" : "manual";
  }
  let standardOrder = $state<"sequential" | "random">("sequential");
  let standardTeamOrder = $state<number[]>([]);
  let pauseHadRunningTimer = $state(false);
  let timeExpired = $state(false);
  let roundBreak = $state(false);
  // v1.7: concert number between tours ("Режим концерта")
  let concertVisible = $state(false);
  let concertPayload = $state<ConcertPayload | null>(null);
  let concertPaused = $state(false);
  let concertEnded = $state(false);
  let concertBlocked = $state(false);
  // paper mode: the number runs on the projector while the operator keeps counting the sheets on the operator screen
  let concertCompact = $state(false);
  // v1.14.3: the operator tried to go on while a planned number (manual mode) has not been started
  let concertNeededHint = $state(false);
  let concertProgress = $state<{ current: number; duration: number } | null>(null);
  let concertDoneIds = $state<string[]>([]);
  let concertResume: (() => void) | null = null;
  let lastRoundBlockId = $state<string | null>(null);
  let roundIntroActive = $state(false);
  let roundIntroName = $state("");
  let roundIntroText = $state("");
  let roundName = $state("");
  let roundAnswers = $state<string[]>([]);
  let roundShowAnswers = $state(false);
  let roundNumber = $state(0);
  let roundRevealItems = $state<any[]>([]);
  let roundRevealIndex = $state(0);
  let roundAnswerRevealed = $state(false);
  let roundShowIntermediate = $state(false);
  let operatorIntermediateResults = $state(false);
  let operatorIntermediateRounds = $state<Record<string, boolean>>({});
  let operatorRevealResults = $state(false);
  let operatorRevealRounds = $state<Record<string, boolean>>({});
  let operatorExpressRepeatEnabled = $state(false);
  let operatorExpressRepeatRounds = $state<Record<string, boolean>>({});
  let roundExpressRepeatActive = $state(false);
  let showRoundResultsAtEnd = $state(true);
  let roundScoreSnapshots = $state<{ name: string; scores: number[] }[]>([]);
  let showProjectorFinalTable = $state(false);
  let attemptedTeams = $state<number[]>([]);
  let threePlusOneCorrect = $state<Record<string, string[]>>({});
  let blitzWagers = $state<Record<string, boolean>>({});
  let paperStakes = $state<Record<string, boolean[]>>({});
  let skipped = $state(false);
  let projector = $state(false);
  let projectorGlobalVolume = $state(1);
  let projectorPrepMusicElement = $state<HTMLAudioElement | null>(null);
  let projectorAudioUnlocked = $state(false);
  let resultMessage = $state("");
  let showCorrectAnswer = $state(false);
  let advanceTimer: ReturnType<typeof setTimeout> | null = null;
  let transferTimer: ReturnType<typeof setTimeout> | null = null;
  let channel: BroadcastChannel | null = null;
  let lastBroadcastMediaUuid: string | null | undefined = undefined;
  // Large theme payloads are sent only when the theme collection changes, not on every timer tick.
  let lastBroadcastThemesRef: VisualTheme[] | null = null;
  const cachedProjectorMedia = new Set<string>();
  const projectorMediaCacheInFlight = new Map<string, Promise<boolean>>();
  const projectorMediaObjectUrls = new Map<string, string>();
  let projectorRevealMediaUrls = $state<Record<string, string>>({});
  const projectorRevealMediaLoading = new Set<string>();
  let projectorWindow: Window | null = null;
  let paperBlanksWindow: Window | null = null;
  let projectorOpen = $state(false);
  let projectorWindowWatch: ReturnType<typeof setInterval> | null = null;
  let projectorSyncSeq = 0;
  // Publishing the whole state costs a JSON serialisation, a localStorage write and a structured clone, and the
  // projector then has to apply it. While a video plays nothing changes, yet the state was re-sent every 2 seconds
  // on request, which made the video stutter. Identical state is no longer re-published (see publishState), and the
  // operator sends a tiny heartbeat with the number of the last published state instead.
  let lastPublishedSig = "";
  let lastPublishedSeq = 0;
  let forceNextPublish = false;
  let lastProjectorSignalAt = Date.now();
  let lastProjectorRequestAt = 0;
  let lastThemeRequestAt = 0;
  let operatorSyncHeartbeat: ReturnType<typeof setInterval> | null = null;
  const projectorSessionId = globalThis.crypto?.randomUUID?.() ?? `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  type PaperPhase = "briefing" | "answering" | "submitting" | "grading" | "reveal" | "repeat" | "intermediate";
  type PaperRoundSetting = { repeat: boolean; repeatSeconds: number };
  let paperPhase = $state<PaperPhase>("briefing");
  let paperRoundIndex = $state(0);
  let paperRoundKeys = $state<string[]>([]);
  let paperRoundKey = $state("__main__");
  let paperSubmissionSeconds = $state(30);
  let paperTimerMode = $state<"round" | "question">("question");
  let paperQuestionAdvanceMode = $state<"auto" | "operator">("auto");
  let paperRevealAutoTimer: ReturnType<typeof setTimeout> | null = null;
  let paperAnswerTimeValue = $state(10);
  let paperGradingMinutes = $state(5);
  let paperGradingTimerEnabled = $state(false);
  let paperGradingEnabled = $state(false);
  let paperGradingRounds = $state<Record<string, boolean>>({});
  // Operator setting is kept separate from the transient projector slide state.
  let paperIntermediateEnabled = $state(false);
  let paperShowIntermediateResults = $state(false);
  let paperIntermediateRounds = $state<Record<string, boolean>>({});
  let paperGradeAfterRound = $state(0);
  let paperRepeatSeconds = $state(4);
  let paperRepeatEnabled = $state(true);
  let paperRevealRounds = $state<Record<string, boolean>>({});
  let paperRoundSettings = $state<Record<string, PaperRoundSetting>>({});
  let paperRemaining = $state(0);
  let paperTimer: ReturnType<typeof setInterval> | null = null;
  let paperGradeTeam = $state(0);
  let paperGradeQuestionIndex = $state(0);
  let paperAnswers = $state<Record<string, string[]>>({});
  let paperScores = $state<Record<string, number[]>>({});
  let paperGraded = $state<Record<string, boolean[]>>({});
  let paperStoredAnswers = $state<Record<string, Record<string, string[]>>>({});
  let paperStoredScores = $state<Record<string, Record<string, number[]>>>({});
  let paperStoredGraded = $state<Record<string, Record<string, boolean[]>>>({});
  let paperStoredStakes = $state<Record<string, Record<string, boolean[]>>>({});
  let paperRoundScored = $state<Record<string, boolean>>({});
  let paperGradingQueue = $state<string[]>([]);
  let paperGradeQueueIndex = $state(0);
  let paperGradeRoundKey = $state("__main__");
  let paperRepeatIndex = $state(0);
  let paperRevealIndex = $state(0);
  let paperAnswerRevealed = $state(false);
  let paperTimeExpired = $state(false);
  let paperSubmissionLocked = $state(false);
  let paperFinished = $state(false);
  let forceFinished = $state(false);
  let gamePaused = $state(false);
  let pausedTimerRemaining = $state(0);
  let questionVideoWaiting = $state(false);
  let paperVideoWaiting = $state(false);
  let paperRestoreReady = $state(false);
  const PAPER_CHECKPOINT_KEY = "klark-quizmaster-paper-checkpoint-v1";
  const PROJECTOR_THEMES_KEY = "klark-quizmaster-team-projector-themes-v1";
  let lastPaperCheckpointAt = 0;
  const PROJECTOR_MEDIA_DB = "klark-quizmaster-projector-media-v1";
  const PROJECTOR_MEDIA_STORE = "media";

  async function cacheProjectorMedia(uuid: string, blob: Blob, mime: string): Promise<void> {
    // Broadcasts happen while the timer runs. Never write the same media Blob to
    // IndexedDB once per second: that synchronous scheduling/storage churn can
    // stall the operator UI on slower disks and CPUs.
    if (cachedProjectorMedia.has(uuid)) return;
    const pending = projectorMediaCacheInFlight.get(uuid);
    if (pending) {
      if (await pending) return;
    }
    const operation = new Promise<boolean>((resolve) => {
      try {
        const request = indexedDB.open(PROJECTOR_MEDIA_DB, 1);
        request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(PROJECTOR_MEDIA_STORE)) request.result.createObjectStore(PROJECTOR_MEDIA_STORE); };
        request.onsuccess = () => {
          let tx: IDBTransaction;
          try {
            tx = request.result.transaction(PROJECTOR_MEDIA_STORE, "readwrite");
            tx.objectStore(PROJECTOR_MEDIA_STORE).put({ blob, mime }, uuid);
          } catch {
            request.result.close();
            resolve(false);
            return;
          }
          tx.oncomplete = () => { request.result.close(); resolve(true); };
          tx.onerror = () => { request.result.close(); resolve(false); };
          tx.onabort = () => { request.result.close(); resolve(false); };
        };
        request.onerror = () => resolve(false);
      } catch { resolve(false); }
    });
    projectorMediaCacheInFlight.set(uuid, operation);
    const succeeded = await operation;
    if (projectorMediaCacheInFlight.get(uuid) === operation) projectorMediaCacheInFlight.delete(uuid);
    if (succeeded) cachedProjectorMedia.add(uuid);
  }

  async function getCachedProjectorMedia(uuid: string): Promise<Blob | null> {
    return await new Promise<Blob | null>((resolve) => {
      try {
        const request = indexedDB.open(PROJECTOR_MEDIA_DB, 1);
        request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(PROJECTOR_MEDIA_STORE)) request.result.createObjectStore(PROJECTOR_MEDIA_STORE); };
        request.onsuccess = () => { const tx = request.result.transaction(PROJECTOR_MEDIA_STORE, "readonly"); const getRequest = tx.objectStore(PROJECTOR_MEDIA_STORE).get(uuid); getRequest.onsuccess = () => { const cached = getRequest.result; request.result.close(); const blob = cached?.blob as Blob | undefined; const mime = String(cached?.mime ?? ""); if (blob && mime && (!blob.type || blob.type === "application/octet-stream")) resolve(new Blob([blob], { type: mime })); else resolve(blob ?? null); }; getRequest.onerror = () => { request.result.close(); resolve(null); }; };
        request.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }

  function tryPlayProjectorMedia(event?: Event) {
    event?.stopPropagation();
    const element = (event?.currentTarget as HTMLMediaElement | null) ?? projectorAudioElement;
    if (!element) return;
    const volume = Number(projectorState?.questionMediaVolume ?? 1);
    element.volume = Math.max(0, Math.min(1, (Number.isFinite(volume) ? volume : 1) * projectorGlobalVolume));
    void element.play().then(() => {
      projectorMediaBlocked = false;
      projectorQuestionMediaPlaying = true;
    }).catch(() => {
      // Chromium may reject autoplay for a newly-created media element even when
      // the previous question video was already allowed to play. Keep the media
      // visible and offer an explicit user-gesture fallback instead of silently
      // leaving a black projector screen.
      projectorMediaBlocked = true;
      try { channel?.postMessage({ type: "projector-media-blocked" }); } catch {}
    });
  }

  function manualPlayProjectorMedia() {
    const element = projectorAudioElement;
    if (!element) return;
    projectorMediaBlocked = false;
    const volume = Number(projectorState?.questionMediaVolume ?? 1);
    element.volume = Math.max(0, Math.min(1, (Number.isFinite(volume) ? volume : 1) * projectorGlobalVolume));
    void element.play().then(() => {
      projectorMediaBlocked = false;
      projectorQuestionMediaPlaying = true;
      try { channel?.postMessage({ type: "projector-media-playing" }); } catch {}
    }).catch(() => { projectorMediaBlocked = true; });
  }

  function notifyProjectorQuestionMediaStarted() {
    projectorQuestionMediaPlaying = true;
    try { channel?.postMessage({ type: "question-media-started" }); } catch {}
    try { channel?.postMessage({ type: "projector-media-playing" }); } catch {}
  }

  // ---- question video (v1.4) -------------------------------------------------------------------------------
  // The picture is played by <ProjectorQuestionVideo>: one element that nothing else touches. Here are only its reports to
  // the operator window: "the picture is at this position" (the sound of the video joins there) and "it cannot be played".
  function handleProjectorVideoPlaying(time: number) {
    notifyProjectorQuestionMediaStarted();
    try { channel?.postMessage({ type: "projector-video-sound", enabled: false, currentTime: time }); } catch {}
  }

  function handleProjectorVideoFailed() {
    projectorMediaBlocked = true;
    try { channel?.postMessage({ type: "projector-media-blocked" }); } catch {}
  }

  function notifyProjectorQuestionMediaEnded() {
    projectorQuestionMediaPlaying = false;
    try { channel?.postMessage({ type: "question-media-ended" }); } catch {}
  }

  async function loadProjectorMedia(uuid: string | null, kind: "audio" | "video" | null, attempt = 0) {
    if (!uuid || !kind || !projector) return;
    const blob = await getCachedProjectorMedia(uuid);
    if (!blob) { if (attempt < 30) setTimeout(() => void loadProjectorMedia(uuid, kind, attempt + 1), Math.min(1000, 150 * (attempt + 1))); return; }
    const old = projectorMediaObjectUrls.get(uuid);
    // Keep cached object URLs alive for the whole projector session. Revoking
    // the active URL during a slide transition races the media element's DOM
    // update and can leave a revoked URL in the cache; revisiting that UUID
    // would then fail with MediaLoadInvalidURI.
    if (old) {
      if (projectorMediaUuid === uuid) { projectorMediaUrl = old; projectorMediaKind = kind; }
      return;
    }
    const url = URL.createObjectURL(blob);
    projectorMediaObjectUrls.set(uuid, url);
    if (projectorMediaUuid === uuid) { projectorMediaUrl = url; projectorMediaKind = kind; }
  }

  let projectorImageLoadingUuid: string | null = null;
  async function loadProjectorImage(uuid: string, attempt = 0) {
    if (projectorImageUrls[uuid] || projectorImageUrlsInFlight.has(uuid)) return;
    projectorImageUrlsInFlight.add(uuid);
    if (attempt === 0 && projectorImageUuid === uuid) projectorImageLoadingUuid = uuid;
    const blob = await getCachedProjectorMedia(uuid);
    if (!blob) {
      if (attempt < 30) setTimeout(() => void loadProjectorImageRetry(uuid, attempt + 1), Math.min(1000, 150 * (attempt + 1)));
      else {
        projectorImageUrlsInFlight.delete(uuid);
        if (projectorImageLoadingUuid === uuid) projectorImageLoadingUuid = null;
      }
      return;
    }
    const objectUrl = URL.createObjectURL(blob);
    projectorImageUrls = { ...projectorImageUrls, [uuid]: objectUrl };
    if (projectorImageUuid === uuid && !projectorImageUrl) projectorImageUrl = objectUrl;
    projectorImageUrlsInFlight.delete(uuid);
    if (projectorImageLoadingUuid === uuid) projectorImageLoadingUuid = null;
  }
  async function loadProjectorImageRetry(uuid: string, attempt: number) {
    projectorImageUrlsInFlight.delete(uuid);
    await loadProjectorImage(uuid, attempt);
  }
  function getProjectorImageUrl(uuid: string | null | undefined, fallback: string | null | undefined): string | null {
    if (uuid && projectorImageUrls[uuid]) return projectorImageUrls[uuid];
    if (uuid && projector && !projectorImageUrlsInFlight.has(uuid)) void loadProjectorImage(uuid);
    return fallback ?? null;
  }

  const currentQuestion = $derived(questions[questionIndex] ?? null);
  function advancePaperQuestionOrSubmit() {
    if (paperPhase !== "answering" || paperTimerMode !== "question") { beginPaperSubmission(); return; }
    const list = paperQuestionsFor(paperRoundKey);
    const pos = list.findIndex((q) => q.id === currentQuestion?.id);
    if (pos >= 0 && pos < list.length - 1) {
      const next = list[pos + 1];
      questionIndex = questions.findIndex((q) => q.id === next.id);
      resetPaperQuestionTimer(next.video);
      broadcast(true);
    } else beginPaperSubmission();
  }
  let lastEndedQuestionAudioKey = $state<string | null>(null);

  $effect(() => {
    const key = currentQuestion?.audio?.uuid ?? null;
    if (key !== lastEndedQuestionAudioKey) lastEndedQuestionAudioKey = null;
    if ((timeExpired || answered || skipped) && key && lastEndedQuestionAudioKey !== key) {
      lastEndedQuestionAudioKey = key;
      window.dispatchEvent(new CustomEvent("quiz-question-media-ended"));
    }
  });
  const currentBlock = $derived.by(() => {
    const id = currentQuestion?.block_id ?? null;
    return id ? (quizBlocks.find((block) => block.id === id) ?? null) : null;
  });
  // Resolve intro images from both the preview cache and the actual image store.
  // Preview URLs are not guaranteed to exist after importing a quiz pack or when
  // starting a different game mode, while the stored image blob is still available.
  const introImageObjectUrls = new Map<string, string>();
  function resolveIntroImageUrl(uuid: string | null | undefined): string | null {
    if (!uuid) return null;
    const previewUrl = get(imagePreviewStore)[uuid];
    if (previewUrl) return previewUrl;
    const cachedUrl = introImageObjectUrls.get(uuid);
    if (cachedUrl) return cachedUrl;
    const storedImage = get(imageStore).find((image) => image.uuid === uuid);
    if (!storedImage?.blob) return null;
    const objectUrl = URL.createObjectURL(storedImage.blob);
    introImageObjectUrls.set(uuid, objectUrl);
    return objectUrl;
  }
  const currentRoundIntroImageUrl = $derived.by(() => resolveIntroImageUrl(currentBlock?.intro_image?.uuid));
  const currentQuestionPoints = $derived(currentBlock?.points ?? currentQuestion?.scoring.max_score ?? 0);
  const currentRoundAudioBlock = $derived(currentBlock ?? ({
    id: "__main__",
    name: "Без тура",
    show_correct_answers: false,
    background_audio: quizNoTourSettings.background_audio ?? null,
    answer_audio: quizNoTourSettings.answer_audio ?? null,
    answer_time: quizNoTourSettings.answer_time ?? 15000,
    show_intermediate_results: false,
    intro_text: "",
    intro_image: null,
    points: 100,
    three_plus_one: false,
    blitz: false,
    theme_id: null
  }));
  const quizBlocks = $derived.by(() => {
    const loaded = (quizDataBlocks as any[]) ?? [];
    return loaded;
  });
  const currentPaperBlock = $derived(paperGradeRoundKey === "__main__" ? null : blockById(paperGradeRoundKey));
  const finished = $derived(running && questionIndex >= questions.length);
  $effect(() => {
    if (running && (forceFinished || finished || paperFinished)) recordAnalytics();
  });
  const availableTeams = $derived(teams.map((_, i) => i).filter((i) => !attemptedTeams.includes(i)));
  const nextAvailableTeam = $derived(availableTeams[0] ?? null);
  const projectorUrl = $derived(`${window.location.origin}${window.location.pathname}?projector=1`);
  const imageUrl = $derived.by(() => {
    const image = currentQuestion?.image;
    if (!image) return null;
    return get(imagePreviewStore)[image.uuid] ?? resolveIntroImageUrl(image.uuid) ?? null;
  });

  const paperQuestions = $derived.by(() => {
    if (paperRoundKey === "__main__") return questions.filter((q) => !q.block_id);
    return questions.filter((q) => q.block_id === paperRoundKey);
  });
  const paperRoundName = $derived.by(() => {
    if (paperRoundKey === "__main__") return "Основной тур";
    return displayBlockName(quizBlocks.find((b) => b.id === paperRoundKey) ?? null);
  });
  const paperRoundSetting = $derived(paperRoundSettings[paperRoundKey] ?? { repeat: paperRepeatEnabled, repeatSeconds: paperRepeatSeconds });
  const paperGradeRoundName = $derived(paperGradeRoundKey === "__main__" ? "Основной тур" : displayBlockName(quizBlocks.find((b) => b.id === paperGradeRoundKey) ?? null));
  const currentRevealItem = $derived(roundRevealItems[roundRevealIndex] ?? null);
  const currentPaperRevealItem = $derived(roundRevealItems[paperRevealIndex] ?? null);
  let roundRevealCommentVisible = $state(false);
  let paperRevealCommentVisible = $state(false);

  $effect(() => {
    roundRevealIndex; roundAnswerRevealed;
    roundRevealCommentVisible = false;
    if (!roundAnswerRevealed || !currentRevealItem?.reveal_comment_enabled || !currentRevealItem?.reveal_comment?.trim()) return;
    roundRevealCommentVisible = true;
    const timer = setTimeout(() => { roundRevealCommentVisible = false; }, Math.max(1, Number(currentRevealItem.reveal_comment_duration ?? 5)) * 1000);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    paperRevealIndex; paperAnswerRevealed;
    paperRevealCommentVisible = false;
    if (!paperAnswerRevealed || !currentPaperRevealItem?.reveal_comment_enabled || !currentPaperRevealItem?.reveal_comment?.trim()) return;
    paperRevealCommentVisible = true;
    const timer = setTimeout(() => { paperRevealCommentVisible = false; }, Math.max(1, Number(currentPaperRevealItem.reveal_comment_duration ?? 5)) * 1000);
    return () => clearTimeout(timer);
  });
  const revealImageUrl = $derived.by(() => {
    const image = currentRevealItem?.reveal_image;
    if (!image) return null;
    return get(imagePreviewStore)[image.uuid] ?? resolveIntroImageUrl(image.uuid) ?? null;
  });
  const currentQuestionRevealImageUrl = $derived.by(() => resolveIntroImageUrl(currentQuestion?.reveal_image?.uuid));
  const paperRevealImageUrl = $derived.by(() => {
    const image = currentPaperRevealItem?.reveal_image;
    if (!image) return null;
    return get(imagePreviewStore)[image.uuid] ?? resolveIntroImageUrl(image.uuid) ?? null;
  });

  function formatApproxTime(totalSeconds: number): string {
    const minutes = Math.max(1, Math.round(totalSeconds / 60));
    if (minutes < 60) return `около ${minutes} мин.`;
    const h = Math.floor(minutes / 60); const m = minutes % 60;
    return m ? `около ${h} ч. ${m} мин.` : `около ${h} ч.`;
  }

  function estimateGameSeconds(): number {
    const qs = questions ?? [];
    const blocks = quizBlocks ?? [];
    const blockOf = (q: Question) => q.block_id ? blocks.find((b) => b.id === q.block_id) : quizNoTourSettings;
    const answerSeconds = (q: Question) => Math.max(1, Number(questionAudioMs(q) ?? blockOf(q)?.answer_time ?? 15000) / 1000);
    const roundKeys = [...new Set(qs.map((q) => q.block_id ?? "__main__"))];
    const roundCount = roundKeys.length || 1;
    const mediaSeconds = (q: Question) => q.video ? 20 : q.audio ? 5 : 0;
    const revealSeconds = (q: Question) => {
      const key = q.block_id ?? "__main__";
      const selected = mode === "paper" ? !!paperRevealRounds[key] : !!operatorRevealRounds[key];
      if (!operatorRevealResults || !selected) return 0;
      return Math.max(3, Number(q.reveal_comment_duration ?? 5)) + (q.reveal_video ? 15 : q.reveal_audio ? 5 : 0);
    };
    if (mode === "paper") {
      let total = 0;
      for (const key of roundKeys) {
        const list = qs.filter((q) => (q.block_id ?? "__main__") === key);
        total += list.reduce((sum, q) => sum + configuredPaperQuestionSeconds(q), 0);
        total += list.reduce((sum, q) => sum + mediaSeconds(q), 0);
        total += Math.max(0, Number(paperSubmissionSeconds));
        const setting = paperRoundSettings[key] ?? { repeat: paperRepeatEnabled, repeatSeconds: paperRepeatSeconds };
        if (setting.repeat) total += list.length * Math.max(1, Number(setting.repeatSeconds));
        if (operatorRevealResults) total += list.reduce((sum, q) => sum + revealSeconds(q), 0);
        if (key === roundKeys[roundKeys.length - 1] || (paperIntermediateEnabled && !!paperIntermediateRounds[key])) total += paperGradingTimerEnabled ? Math.max(1, Number(paperGradingMinutes)) * 60 : list.length * teams.length * 5;
        if (paperIntermediateEnabled && (paperIntermediateRounds[key] ?? false)) total += 20;
      }
      return total + roundCount * 20 + (showRoundResultsAtEnd ? 20 : 0);
    }
    return 0;
  }

  // How long each concert number lasts: the length of its video or music.
  let concertDurations = $state<Record<string, number>>({});
  $effect(() => {
    const setup = $concertSetup;
    let alive = true;
    void measureConcert(setup).then((value) => { if (alive) concertDurations = value; });
    return () => { alive = false; };
  });

  /** The time of the game, made up of parts (the same model is used by every kind of game). */
  const gameEstimate = $derived.by((): Estimate => {
    const qs = questions ?? [];
    const keys = [...new Set(qs.map((q) => q.block_id ?? "__main__"))];
    const concert = $concertSetup.enabled ? concertTotal(concertDurations, keys.filter((key) => key !== "__main__")) : 0;
    if (mode === "paper") {
      const seconds = estimateGameSeconds();
      return { seconds: seconds + concert, parts: [{ label: "Игра с бланками (ответы, проверка, итоги)", seconds }, ...(concert ? [{ label: "Концерт", seconds: concert }] : [])] };
    }
    const toTour = (block: any) => ({ answerSeconds: Math.max(1, Number(block?.answer_time ?? 15000) / 1000), introText: String(block?.intro_text ?? ""), hasIntroImage: !!block?.intro_image });
    const tours: Record<string, ReturnType<typeof toTour>> = { __main__: toTour(quizNoTourSettings) };
    for (const block of quizBlocks ?? []) tours[block.id] = toTour(block);
    return estimateQuiz({
      mode: mode === "first" ? "first" : "standard",
      teams: teams.length,
      tours,
      questions: qs.map((q) => ({
        block: q.block_id ?? null, text: q.text ?? "",
        audioSeconds: (questionAudioMs(q) ?? 0) / 1000 || null, hasAudio: !!q.audio,
        videoSeconds: q.video?.duration_ms ? q.video.duration_ms / 1000 : null, hasVideo: !!q.video,
        revealAudioSeconds: q.reveal_audio?.duration_ms ? q.reveal_audio.duration_ms / 1000 : null, hasRevealAudio: !!q.reveal_audio,
        revealVideoSeconds: q.reveal_video?.duration_ms ? q.reveal_video.duration_ms / 1000 : null, hasRevealVideo: !!q.reveal_video,
        commentSeconds: q.reveal_comment_enabled && q.reveal_comment?.trim() ? Math.max(1, Number(q.reveal_comment_duration ?? 5)) : 0
      })),
      startSlide: !!quizStartText || !!quizStartImageUuid,
      reveal: (key) => operatorRevealResults && !!operatorRevealRounds[key],
      revealByOperator: !revealAuto,
      intermediate: (key) => operatorIntermediateResults && !!operatorIntermediateRounds[key],
      express: (key) => operatorExpressRepeatEnabled && !!operatorExpressRepeatRounds[key],
      finalResults: showRoundResultsAtEnd,
      concertSeconds: concert
    });
  });

  const estimatedGameTime = $derived(formatTime(gameEstimate.seconds));

  function modeRules(): string[] {
    if (mode === "first") return [
      "На экране появляется вопрос и начинается время на обдумывание.",
      "Команда, которая первой подняла руку, получает право ответа. Ведущий нажимает «Стоп!» и выбирает команду.",
      "Правильный ответ приносит 100% стоимости вопроса. После ошибки команда больше не отвечает на этот вопрос.",
      "Следующая команда получает 50%, затем 25%, 12,5%, 6,25% и так далее. Баллы округляются до целого числа.",
      "После неправильного ответа второго таймера нет: остальные команды продолжают поднимать руки, а ведущий снова нажимает «Стоп!». ",
      "Если никто не поднял руку или все команды ответили неправильно, вопрос заканчивается без дополнительных баллов.",
      "В конце каждого тура проектор показывает правильные ответы; настройка показа после отдельного вопроса на это не влияет."
    ];
    if (mode === "standard") return [
      "На вопрос сначала отводится общее время на обдумывание.",
      standardOrder === "random" ? "После окончания времени команды отвечают в случайном порядке, который определяется отдельно для каждого вопроса." : "После окончания времени команды отвечают по порядку списка.",
      "Ведущий оценивает каждый ответ. Правильный ответ приносит настроенное количество баллов; за неправильный ответ баллы не начисляются.",
      "После оценки одной команды ведущий явно передаёт ход следующей команде.",
      "После ответов всех команд игра переходит к следующему вопросу.",
      "В конце каждого тура проектор показывает правильные ответы; настройка показа после отдельного вопроса на это не влияет."
    ];
    return [
      "Команды записывают ответы на бумажных бланках.",
      "Вопросы показываются на экране, после чего бланки сдаются ведущему.",
      "Ведущий проверяет ответы команд и начисляет баллы за правильные ответы.",
      "После завершения тура при необходимости показываются промежуточные результаты и правильные ответы."
    ];
  }

  function questionDisplayNumber(): number {
    if (mode !== "first") return Math.min(questionIndex + 1, questions.length);
    return questions.slice(0, Math.min(questionIndex + 1, questions.length)).filter((q) => !isThreePlusOneQuestion(q)).length;
  }

  function roundCount(): number {
    const source = mode === "first" ? questions.filter((q) => !isThreePlusOneQuestion(q)) : questions;
    const keys = source.map((q) => q.block_id ?? "__main__");
    return new Set(keys).size || 1;
  }

  function currentTourScore(index: number): number {
    return Math.max(0, (teams[index]?.score ?? 0) - (tourStartScores[index] ?? 0));
  }

  function blockById(id: string | null) {
    return id ? (quizBlocks.find((block) => block.id === id) ?? null) : null;
  }

  function isThreePlusOneQuestion(q: Question | null | undefined): boolean {
    return !!q?.block_id && !!blockById(q.block_id)?.three_plus_one;
  }

  function isBlitzQuestion(q: Question | null | undefined): boolean {
    return !!q?.block_id && !!blockById(q.block_id)?.blitz;
  }

  function displayBlockName(block: any): string {
    if (!block) return "Основной тур";
    return block.three_plus_one ? `${block.name} · 3 + 1` : block.blitz ? `${block.name} · ×2` : block.name;
  }

  function currentThreePlusOneGroupName(q: Question | null | undefined): string | null {
    if (!q?.block_id || !q.three_plus_one_group_id) return null;
    const block = blockById(q.block_id);
    return block?.three_plus_one_groups?.find((g: any) => g.id === q.three_plus_one_group_id)?.name ?? null;
  }

  function nextPlayableIndexForMode(start: number): number {
    if (mode !== "first") return start;
    let index = start;
    while (index < questions.length) {
      const q = questions[index];
      if (!isThreePlusOneQuestion(q) && !isBlitzQuestion(q)) return index;
      const blockId = q.block_id;
      while (index < questions.length && questions[index].block_id === blockId) index += 1;
    }
    return questions.length;
  }

  function roundQuestionsCount(blockId: string | null): number {
    return questions.filter((q) => (q.block_id ?? null) === blockId).length;
  }

  // Header of a question slide: the name of the tour and the number of the question inside this tour.
  // Question over a picture: a compact frame at the bottom that never covers the main part of the picture.
  // The font size follows the text length so that the whole question fits into about a fifth of the screen.
  function imageQuestionSize(text: string | undefined): string {
    const n = (text ?? "").length;
    const vh = n <= 70 ? 4.6 : n <= 130 ? 3.9 : n <= 210 ? 3.3 : n <= 320 ? 2.8 : 2.4;
    return `${vh}vh`;
  }

  function roundHeaderInfo() {
    const blockId = currentQuestion?.block_id ?? null;
    const sameRound = (item: Question) => (item.block_id ?? null) === blockId && (mode !== "first" || !isThreePlusOneQuestion(item));
    const total = questions.filter(sameRound).length;
    const position = Math.min(total, questions.slice(0, Math.min(questionIndex + 1, questions.length)).filter(sameRound).length);
    return { name: displayBlockName(currentBlock), position: Math.max(1, position), total: Math.max(1, total) };
  }

  function formatAnswerTime(ms: number): string {
    const seconds = Math.max(1, Math.round(ms / 1000));
    if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60} мин.`;
    return `${seconds} сек.`;
  }

  function roundIntroDetails(block: any, blockId: string | null) {
    const count = roundQuestionsCount(blockId);
    const answerTime = mode === "paper"
      ? (paperTimerMode === "round" ? `${Math.max(1, Number(paperAnswerTimeValue))} мин.` : `${Math.max(1, Number(paperAnswerTimeValue))} сек.`)
      : formatAnswerTime(Number(block?.answer_time ?? quizNoTourSettings.answer_time ?? 15000));
    const points = Number(block?.points ?? 100);
    const roundKey = blockId ?? "__main__";
    const express = mode === "paper"
      ? !!(paperRoundSettings[roundKey]?.repeat ?? paperRepeatEnabled)
      : !!(operatorExpressRepeatEnabled && operatorExpressRepeatRounds[roundKey]);
    return { count, answerTime, points, express };
  }

  function showCurrentRoundIntro(): boolean {
    if (mode === "paper" || !currentQuestion) return false;
    const blockId = currentQuestion.block_id ?? null;
    const block = blockById(blockId);
    const details = roundIntroDetails(block, blockId);
    roundIntroActive = true;
    roundIntroName = displayBlockName(block);
    const customIntro = String(block?.intro_text ?? "").trim();
    const threePlusOneText = isThreePlusOneQuestion(currentQuestion)
      ? "Вопросы идут блоками по три. Если все три вопроса блока решены правильно, добавляется бонус +1 стоимости вопроса. Ошибка не отнимает уже заработанные баллы — теряется только бонус за полный блок."
      : "";
    const blitzText = isBlitzQuestion(currentQuestion)
      ? "Особенность «×2»: обычный правильный ответ даёт стандартные баллы. Перед ответом можно выбрать ×2: при правильном ответе начисляется двойная стоимость вопроса, при ошибке снимается стоимость одного вопроса. Без ставки ошибка ничего не отнимает."
      : "";
    roundIntroText = [
      `Количество вопросов: ${details.count}`,
      `Время на обдумывание вопроса: ${details.answerTime}`,
      `За правильный ответ: ${details.points} баллов`,
      customIntro,
      threePlusOneText,
      blitzText
    ].filter(Boolean).join("\n");
    stopTimer();
    return true;
  }

  function continueAfterRoundIntro() {
    roundIntroActive = false;
    roundIntroName = "";
    roundIntroText = "";
    startQuestionTimerWhenReady();
    broadcast(true);
  }

  function prepareStandardOrder() {
    const order = teams.map((_, index) => index);
    if (standardOrder === "random") {
      for (let i = order.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
    }
    standardTeamOrder = order;
  }

  function nextStandardAvailableTeam(): number | null {
    const order = standardTeamOrder.length === teams.length ? standardTeamOrder : teams.map((_, i) => i);
    return order.find((i) => !attemptedTeams.includes(i)) ?? null;
  }

  function startQuestionTimerWhenReady() {
    if (roundIntroActive) return;
    if (mode === "standard") prepareStandardOrder();
    if (!currentQuestion?.video) {
      questionVideoWaiting = false;
      // v1.5: a question with music lasts as long as the tour's time for a question says (the length of the music is not
      // used), and the countdown starts as soon as the question appears; the music is played while the time runs.
      startTimer();
      return;
    }
    // A question video is a pre-roll: the thinking timer starts only after
    // the video has actually finished on the active question screen.
    questionVideoWaiting = true;
    stopTimer();
    broadcast(true);
  }

  function finishPresentation() {
    presentationActive = false;
    presentationSlide = 1;
    if (mode === "paper") initPaperRound();
    else if (!showCurrentRoundIntro()) startQuestionTimerWhenReady();
    broadcast(true);
  }

  function handleQuestionMediaEnded() {
    if (!running || projector || gamePaused) return;
    if (paperVideoWaiting && mode === "paper" && paperPhase === "answering" && currentQuestion?.video) {
      paperVideoWaiting = false;
      resultMessage = "";
      if (paperTimerMode === "question") paperRemaining = configuredPaperQuestionSeconds(currentQuestion);
      stopPaperTimer();
      paperTimer = setInterval(() => {
        paperRemaining -= 1;
        if (paperRemaining <= 0 && paperPhase === "answering") {
          const list = paperQuestionsFor(paperRoundKey);
          const pos = list.findIndex((q) => q.id === currentQuestion?.id);
          if (paperTimerMode === "question" && paperQuestionAdvanceMode === "auto" && pos >= 0 && pos < list.length - 1) {
            const next = list[pos + 1];
            questionIndex = questions.findIndex((q) => q.id === next.id);
            resetPaperQuestionTimer(next.video);
            broadcast(true);
          } else if (paperTimerMode === "question" && paperQuestionAdvanceMode === "operator") {
            paperRemaining = 0;
            paperTimeExpired = true;
            stopPaperTimer();
            broadcast(true);
          } else beginPaperSubmission();
        }
      }, 1000);
      broadcast(true);
      return;
    }
    if (!questionVideoWaiting || !currentQuestion?.video) return;
    questionVideoWaiting = false;
    resultMessage = "";
    startTimer();
    broadcast(true);
  }

  function nextPresentationSlide() {
    if (presentationSlide < 2) presentationSlide += 1;
    else finishPresentation();
    broadcast(true);
  }

  function addTeam() {
    if (teams.length < 10) teams = [...teams, { name: `Команда ${teams.length + 1}`, score: 0 }];
  }

  function removeTeam(index: number) {
    if (teams.length <= 2) return;
    teams = teams.filter((_, i) => i !== index);
  }

  function selectTeam(index: number) {
    if (questionVideoWaiting) return; // while the question video is on nothing is asked yet
    if (answered || !running) return;
    if (mode === "first" && (!firstStopped || attemptedTeams.includes(index))) return;
    selectedTeam = index;
    if (mode === "first") firstAnswerResult = null;
  }

  function stopTransfer() {
    if (transferTimer !== null) clearTimeout(transferTimer);
    transferTimer = null;
  }

  function stopAdvance() {
    if (advanceTimer !== null) clearTimeout(advanceTimer);
    advanceTimer = null;
    if (revealDelayTimer !== null) clearTimeout(revealDelayTimer);
    revealDelayTimer = null;
  }

  // ---- showing the correct answer in the live modes ---------------------------------------------------------
  let revealDelayTimer: ReturnType<typeof setTimeout> | null = null;
  const REVEAL_COMMENT_LEAD_MS = 6000;

  function questionRevealHasComment(): boolean {
    return !!currentQuestion?.reveal_comment_enabled && !!String(currentQuestion?.reveal_comment ?? "").trim();
  }

  // How long the answer stays on the screen before the game moves on by itself.
  function questionRevealHoldMs(): number {
    const comment = questionRevealHasComment() ? 2500 + String(currentQuestion?.reveal_comment ?? "").length * 60 : 0;
    const media = currentQuestion?.reveal_video ? 15000 : currentQuestion?.reveal_audio ? 8000 : 0;
    return Math.min(40000, Math.max(6000, comment, media));
  }

  /**
   * The question is over (everybody answered). With the answer reveal switched on for this tour:
   *  - automatic mode with a comment: the question stays on the screen for 6 seconds, then the correct answer lights up;
   *  - otherwise the correct answer lights up at once;
   *  then, in automatic mode, the game moves on after the display time; otherwise it waits for the operator.
   * Without a reveal the automatic mode just continues after a short pause.
   */
  // When the operator turns the answer slides on, all tours (and the questions outside tours) are selected at once;
  // before, nothing was selected and no slide was shown until the tours were ticked one by one.
  function defaultRevealRounds(): Record<string, boolean> {
    const all: Record<string, boolean> = { __main__: true };
    for (const block of quizBlocks) all[block.id] = true;
    return all;
  }

  function startAnswerReveal(revealOn: boolean) {
    if (revealDelayTimer !== null) { clearTimeout(revealDelayTimer); revealDelayTimer = null; }
    if (!revealOn) {
      showCorrectAnswer = false;
      if (revealAuto) scheduleAdvance();
      return;
    }
    const light = () => {
      revealDelayTimer = null;
      if (!answered) return;
      showCorrectAnswer = true;
      broadcast(true);
      if (revealAuto) {
        stopAdvance();
        advanceTimer = setTimeout(() => {
          advanceTimer = null;
          if (gamePaused) { startAnswerAdvanceRetry(); return; }
          nextQuestion();
        }, questionRevealHoldMs());
      }
    };
    showCorrectAnswer = false;
    if (revealAuto && questionRevealHasComment()) revealDelayTimer = setTimeout(() => { revealDelayTimer = null; light(); }, REVEAL_COMMENT_LEAD_MS);
    else light();
  }

  function startAnswerAdvanceRetry() {
    advanceTimer = setTimeout(() => {
      advanceTimer = null;
      if (gamePaused) { startAnswerAdvanceRetry(); return; }
      nextQuestion();
    }, 500);
  }

  function scheduleAdvance() {
    stopAdvance();
    if (timeoutAdvance !== "auto" || !answered) return;
    advanceTimer = setTimeout(() => {
      advanceTimer = null;
      nextQuestion();
    }, 1800);
  }

  function transferToNextTeam() {
    stopTransfer();
    if (answered || mode !== "first" || !firstStopped) return;
    const next = availableTeams[0] ?? null;
    if (next === null) {
      answered = true;
      skipped = true;
      resultMessage = "Все команды ошиблись — вопрос без баллов";
      stopTimer();
      scheduleAdvance();
      return;
    }
    selectedTeam = next;
    resultMessage = `Ход команды «${teams[next].name}»`;
  }

  function scheduleTransfer() {
    stopTransfer();
    if (mode !== "first" || answered || availableTeams.length === 0) return;
    transferTimer = setTimeout(() => {
      transferTimer = null;
      transferToNextTeam();
    }, 1200);
  }

  function stopTimer() {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  // The question time is over: the thinking timer reached zero, or the question's music has finished.
  function onQuestionTimeUp() {
    remaining = 0;
    stopTimer();
    timeExpired = true;
    if (mode === "standard") {
      // In «По очереди» this timer is only the common thinking time.
      // After it expires the game pauses for team-by-team oral answers.
      answered = false;
      skipped = false;
      selectedTeam = nextStandardAvailableTeam() ?? 0;
      resultMessage = `Время на обдумывание вышло — отвечает «${teams[selectedTeam]?.name ?? ""}`;
      return;
    }
    if (mode === "first") {
      answered = true;
      skipped = true;
      selectedTeam = null;
      firstStopped = false;
      resultMessage = "Время на обдумывание вышло — никто не получил право ответа";
      scheduleAdvance();
      return;
    }
    answered = true;
    skipped = true;
    selectedTeam = null;
    resultMessage = timeoutAdvance === "auto"
      ? "Время вышло — переход к следующему вопросу автоматически"
      : "Время вышло — вопрос завершён. Следующий вопрос запускает оператор.";
    if (timeoutAdvance === "auto") scheduleAdvance();
      
  }

  function startTimer(initialRemaining?: number) {
    stopTimer();
    if (gamePaused) return;
    timeExpired = false;
    const configuredTime = questionAudioMs(currentQuestion) ?? currentBlock?.answer_time ?? quizNoTourSettings.answer_time ?? currentQuestion?.answer_time ?? 15000;
    const progressiveExtraMs = currentQuestion?.answer_reveal_mode === "progressive" ? 5000 : 0;
    remaining = initialRemaining ?? Math.max(1, Math.ceil((configuredTime + progressiveExtraMs) / 1000));
    timer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) onQuestionTimeUp();
    }, 1000);
  }

  function getProjectorMediaObjectUrl(uuid: string | null): string | null {
    if (!uuid) return null;
    const existing = projectorMediaObjectUrls.get(uuid);
    if (existing) return existing;
    const media = findMedia(uuid);
    if (!media) return null;
    const playableBlob = media.blob && media.mime && (!media.blob.type || media.blob.type === "application/octet-stream")
      ? new Blob([media.blob], { type: media.mime })
      : media.blob;
    const objectUrl = URL.createObjectURL(playableBlob);
    projectorMediaObjectUrls.set(uuid, objectUrl);
    return objectUrl;
  }

  function getProjectorRevealMediaUrl(uuid: string | null | undefined, kind: "audio" | "video"): string | null {
    if (!uuid) return null;
    if (projectorRevealMediaUrls[uuid]) return projectorRevealMediaUrls[uuid];
    const local = getProjectorMediaObjectUrl(uuid);
    if (local) return local;
    if (projector && !projectorRevealMediaLoading.has(uuid)) {
      projectorRevealMediaLoading.add(uuid);
      void getCachedProjectorMedia(uuid).then((blob) => {
        if (blob && !projectorRevealMediaUrls[uuid]) {
          const typedBlob = blob.type ? blob : new Blob([blob], { type: kind === "video" ? "video/mp4" : "audio/mpeg" });
          projectorRevealMediaUrls = { ...projectorRevealMediaUrls, [uuid]: URL.createObjectURL(typedBlob) };
        }
      }).finally(() => projectorRevealMediaLoading.delete(uuid));
    }
    return null;
  }

  const projectorScreenKind = $derived.by((): ThemeScreenKind => {
    if (!projectorState) return "menu";
    if (projectorState?.gamePaused) return "pause";
    if (projectorState?.paperPhase === "intermediate" || projectorState?.paperPhase === "grading") return "results";
    if (projectorState?.paperPhase === "submitting") return "finish";
    if (projectorState?.finished) return "final";
    if (projectorState?.presentationActive) return "game-intro";
    if (projectorState?.roundIntroActive || projectorState?.paperPhase === "briefing") return "intro";
    if (projectorState?.roundBreak) return projectorState?.roundShowIntermediate ? "results" : "finish";
    if (!projectorState?.running && !projectorState?.finished) return "menu";
    if (projectorState?.showCorrectAnswer || projectorState?.paperPhase === "reveal") return "answer-commentary";
    // Express repeat shows only the question: no video, no question audio (the tour music plays instead).
    if (projectorState?.paperPhase === "repeat") return projectorState?.imageUrl ? "question-image" : "question";
    if (projectorState?.questionMediaKind === "video") return "question-video";
    // Dedicated music slide is used only when the author attached audio but no image.
    if (projectorState?.questionMediaKind === "audio" && !projectorState?.imageUrl) return "question-music";
    if (projectorState?.imageUrl) return "question-image";
    return "question";
  });

  const projectorActiveTheme = $derived.by(() => {
    const globalId = projectorState?.defaultThemeId ?? quizDefaultThemeId;
    const roundThemeId = projectorState?.roundThemeId ?? null;
    const tourScene = ["question", "question-image", "question-video", "question-music", "answer-commentary", "intro", "phone", "results", "finish"].includes(projectorScreenKind);
    const id = tourScene ? (roundThemeId ?? globalId) : globalId;
    const selected = (projectorState?.themes ?? quizThemes).find((theme: VisualTheme) => theme.id === id) ?? null;
    return selected ?? builtInThemes()[0] ?? null;
  });
  // v1.5: the results table of the operator window has the design of the projector: the theme of the game (the theme of the tour
  // if it has one), its background and colours, and it is scaled to stand on the screen as a whole.
  const operatorResultsTheme = $derived.by(() => {
    const id = currentRoundAudioBlock?.theme_id ?? quizDefaultThemeId;
    return quizThemes.find((theme: VisualTheme) => theme.id === id) ?? builtInThemes()[0] ?? null;
  });
  const operatorResultsKind = $derived(operatorResultsTheme ? resolveThemeScreenKind(operatorResultsTheme, "results") : "results");
  $effect(() => { if (!projector && operatorResultsTheme) installThemeFont(operatorResultsTheme); });

  // Svelte action: shrinks the content (never enlarges it) so that it fits into its parent box completely.
  function fitContent(node: HTMLElement) {
    const box = node.parentElement;
    if (!box) return {};
    const update = () => {
      const width = node.offsetWidth;
      const height = node.offsetHeight;
      if (!width || !height) return;
      const scale = Math.min(1, box.clientWidth / width, box.clientHeight / height);
      node.style.transform = scale < 1 ? `scale(${scale})` : "";
    };
    const observer = new ResizeObserver(update);
    observer.observe(box);
    observer.observe(node);
    update();
    return { destroy() { observer.disconnect(); } };
  }

  // A slide that the theme has no design for falls back to the start slide of the selected theme.
  const projectorThemeScreenKind = $derived(projectorActiveTheme ? resolveThemeScreenKind(projectorActiveTheme, projectorScreenKind) : projectorScreenKind);
  const projectorActiveScreen = $derived(projectorActiveTheme ? themeScreen(normalizeTheme(projectorActiveTheme), projectorThemeScreenKind) : null);
  // State received from the operator window (projector window only).
  // $state.raw: the received state is replaced as a whole and never edited in place, so Svelte must not wrap this
  // large object (themes with embedded images, result tables) in reactive proxies.
  let projectorState = $state.raw<any>(null);
  // The preview of a tour (and its end-of-tour slide) takes priority over the theme: when the author gave the tour
  // a picture, that picture and the lead-in text are shown instead of the theme's background and decorations.
  const projectorOwnImageSlide = $derived(!!projectorState
    && !!getProjectorImageUrl(projectorState.introImageUuid, projectorState.introImageUrl)
    && (!!projectorState.roundIntroActive || (!!projectorState.roundBreak && !projectorState.roundShowIntermediate && !projectorState.roundShowAnswers) || (projectorState.paperPhase === "submitting" && !!projectorState.paperSubmissionLocked)));
  // While the question video fills the screen the theme's own video/decorations are not drawn: they are hidden
  // behind the video anyway and a second decoding video slows weak computers down.
  const projectorVideoPrerollActive = $derived(projectorState?.questionMediaKind === "video" && (!!projectorState?.questionVideoWaiting || !!projectorState?.paperVideoWaiting));
  // True/false: the answer cards stay for 3 seconds, then only the correct answer itself remains on the screen.
  const projectorTfRevealKey = $derived(projectorState?.questionType === "true-false" && projectorState?.showCorrectAnswer ? String(projectorState.questionIndex) : "");
  let projectorTfAnswerOnly = $state(false);
  $effect(() => {
    const key = projectorTfRevealKey;
    projectorTfAnswerOnly = false;
    if (!key) return;
    const timer = setTimeout(() => { projectorTfAnswerOnly = true; }, 3000);
    return () => clearTimeout(timer);
  });
  $effect(() => { if (projectorActiveTheme) installThemeFont(projectorActiveTheme); });

  async function broadcast(forceMedia = false, forceThemes = false) {
    if (!channel || projector) return;
    // Prefer video if both references are present. Only a lightweight blob URL is sent
    // to the second window; copying a large Blob through BroadcastChannel can freeze UI.
    const mediaRef = currentQuestion?.video?.uuid ?? currentQuestion?.audio?.uuid ?? null;
    const mediaChanged = forceMedia || mediaRef !== lastBroadcastMediaUuid;
    if (mediaChanged) lastBroadcastMediaUuid = mediaRef;
    // Themes can be several megabytes (embedded images, GIFs, fonts). Send them only when
    // they changed or the projector explicitly asked for them. The projector keeps the last
    // received themes, restores them from localStorage, and re-requests them itself
    // (state-request with includeThemes) if they are ever missing, so resending them on
    // every question transition only stalled weak computers.
    const includeThemes = forceThemes || lastBroadcastThemesRef !== quizThemes;
    // Round-intro details are pure and identical for all four fields below, so compute them once per broadcast.
    const roundHeader = roundHeaderInfo();
    const introDetails = roundIntroActive
      ? roundIntroDetails(blockById(currentQuestion?.block_id ?? null), currentQuestion?.block_id ?? null)
      : null;
    const stateMessage = {
      type: "state",
      syncSeq: ++projectorSyncSeq,
      syncAt: Date.now(),
      syncSessionId: projectorSessionId,
      running,
      finished,
      quizName,
      startImageUuid: quizStartImageUuid,
      startSlideText: quizStartText,
      // Themes can contain embedded SVG/font data. Sending them on each one-second
      // timer update needlessly serializes and copies a large object graph.
      ...(includeThemes ? { themes: quizThemes } : {}),
      defaultThemeId: quizDefaultThemeId,
      roundThemeId: currentRoundAudioBlock?.theme_id ?? null,
      questionIndex,
      questionCount: mode === "first" ? questions.filter((q) => !isThreePlusOneQuestion(q) && !isBlitzQuestion(q)).length : questions.length,
      questionDisplayNumber: questionDisplayNumber(),
      questionRoundName: roundHeader.name,
      questionRoundPosition: roundHeader.position,
      questionRoundTotal: roundHeader.total,
      questionText: currentQuestion?.text ?? "",
      questionType: currentQuestion?.ty === QuestionType.TrueFalse ? "true-false" : currentQuestion?.ty === QuestionType.Typer ? "free-text" : "choice",
      questionThreePlusOneGroupName: currentThreePlusOneGroupName(currentQuestion),
      answers: currentQuestion ? answerText(currentQuestion) : [],
      visibleAnswerFrameCount: visibleAnswerFrameCount,
      visibleAnswerTextCount: visibleAnswerTextCount,
      answerInstruction: answerInstruction(currentQuestion),
      teams: teams.map((team) => ({ name: team.name, score: team.score })),
      remaining,
      mode,
      timeoutAdvance,
      timeExpired,
      roundBreak,
      roundIntroActive,
      roundIntroName,
      roundIntroText,
      roundIntroQuestionCount: introDetails ? introDetails.count : 0,
      roundIntroAnswerTime: introDetails ? introDetails.answerTime : "",
      roundIntroPoints: introDetails ? introDetails.points : 0,
      roundIntroExpressRepeat: introDetails ? introDetails.express : false,
      roundIntroThreePlusOne: roundIntroActive ? isThreePlusOneQuestion(currentQuestion) : false,
      roundIntroBlitz: roundIntroActive ? isBlitzQuestion(currentQuestion) : false,
      roundName,
      roundAnswers: [...roundAnswers],
      roundShowAnswers,
      roundExpressRepeatActive,
      roundNumber,
      roundRevealIndex,
      roundRevealCount: roundRevealItems.length,
      roundAnswerRevealed,
      roundShowIntermediate,
      roundRevealQuestionText: currentRevealItem?.questionText ?? "",
      roundRevealQuestionImageUuid: currentRevealItem?.questionImageUuid ?? null,
      roundRevealQuestionImageUrl: currentRevealItem?.questionImageUrl ?? null,
      roundRevealAnswers: currentRevealItem?.answers ?? [],
      roundRevealOptions: currentRevealItem?.options ?? [],
      // answers with options are shown as the options with the right ones lit, without repeating them as text
      roundRevealHasOptions: !!currentRevealItem?.options?.length && currentRevealItem?.questionType !== "true-false",
      roundRevealImageUuid: currentRevealItem?.reveal_image?.uuid ?? null,
      roundRevealImageUrl: revealImageUrl,
      roundRevealAudioUuid: currentRevealItem?.reveal_audio_uuid ?? null,
      roundRevealVideoUuid: currentRevealItem?.reveal_video_uuid ?? null,
      roundRevealCommentEnabled: currentRevealItem?.reveal_comment_enabled ?? false,
      roundRevealComment: currentRevealItem?.reveal_comment ?? "",
      roundRevealCommentDuration: currentRevealItem?.reveal_comment_duration ?? 5,
      selectedTeam,
      answered,
      attemptedTeams: [...attemptedTeams],
      skipped,
      imageUrl,
      imageUuid: currentQuestion?.image?.uuid ?? null,
      resultMessage,
      showCorrectAnswer,
      currentQuestionRevealImageUuid: currentQuestion?.reveal_image?.uuid ?? null,
      currentQuestionRevealImageUrl,
      currentQuestionRevealCommentEnabled: currentQuestion?.reveal_comment_enabled ?? false,
      currentQuestionRevealComment: currentQuestion?.reveal_comment ?? "",
      currentQuestionRevealAudioUuid: currentQuestion?.reveal_audio?.uuid ?? null,
      currentQuestionRevealVideoUuid: currentQuestion?.reveal_video?.uuid ?? null,
      answerRevealMode: currentQuestion?.answer_reveal_mode ?? "all",
      introImageUuid: currentBlock?.intro_image?.uuid ?? null,
      introImageUrl: currentRoundIntroImageUrl,
      currentQuestionPoints,
      correctAnswers: correctAnswerText(currentQuestion),
      questionMediaUuid: mediaRef,
      questionMediaKind: currentQuestion?.video ? "video" : (currentQuestion?.audio ? "audio" : null),
      questionMediaUrl: null,
      questionMediaVolume: currentQuestion?.video?.volume ?? currentQuestion?.audio?.volume ?? 1,
      backgroundAudioUuid: ((mode === "standard" || mode === "first")
        ? (currentQuestion?.audio || currentQuestion?.video ? null : (currentRoundAudioBlock?.background_audio?.uuid ?? null))
        : (showCorrectAnswer && (currentQuestion?.audio || currentQuestion?.video) ? null : ((roundBreak || showCorrectAnswer ? currentRoundAudioBlock?.answer_audio?.uuid : currentRoundAudioBlock?.background_audio?.uuid) ?? null))),
      backgroundAudioVolume: ((mode === "standard" || mode === "first") ? currentRoundAudioBlock?.background_audio?.volume : (roundBreak || showCorrectAnswer ? currentRoundAudioBlock?.answer_audio?.volume : currentRoundAudioBlock?.background_audio?.volume)) ?? 1,
      // Фоновая музыка игры играет во время обычного ответа и других этапов
      // игры. Она должна замолкать только на паузе или когда на проекторе
      // действительно воспроизводится медиафайл вопроса.
      gamePaused,
      pausedTimerRemaining,
      backgroundAudioActive: !gamePaused && !concertPayload && !!currentRoundAudioBlock && running,
      concert: concertPayload ? { ...concertPayload, paused: concertPaused } : null,
      questionMediaActive: !gamePaused && paperPhase !== "repeat" && ((!!currentQuestion?.audio && remaining > 0) || (!!currentQuestion?.video && (questionVideoWaiting || paperVideoWaiting))),
      questionOverVideo: !!currentQuestion?.question_over_video,
      questionVideoWaiting,
      paperPhase,
      paperSubmissionLocked,
      paperQuestionAdvanceMode,
      paperShowIntermediateResults,
      paperVideoWaiting,
      paperRoundName,
      paperRoundQuestionCount: paperQuestionsFor(paperRoundKey).length,
      paperRoundAnswerTime: `${Math.round(configuredPaperQuestionSeconds(currentQuestion))} сек. на вопрос`,
      paperRoundPoints: Number(blockById(paperRoundKey)?.points ?? 100),
      paperRoundExpressRepeat: !!paperRoundSetting.repeat,
      paperRoundThreePlusOne: !!blockById(paperRoundKey)?.three_plus_one,
      paperRoundBlitz: !!blockById(paperRoundKey)?.blitz,
      paperRemaining,
      paperRoundIndex,
      paperRoundCount: paperRoundKeys.length,
      paperRevealIndex,
      paperAnswerRevealed,
      paperRevealQuestionText: currentPaperRevealItem?.questionText ?? "",
      paperRevealQuestionType: currentPaperRevealItem?.questionType ?? "choice",
      paperRevealQuestionImageUuid: currentPaperRevealItem?.questionImageUuid ?? null,
      paperRevealQuestionImageUrl: currentPaperRevealItem?.questionImageUrl ?? null,
      paperRevealAnswers: currentPaperRevealItem?.answers ?? [],
      paperRevealOptions: currentPaperRevealItem?.options ?? [],
      paperRevealImageUuid: currentPaperRevealItem?.reveal_image?.uuid ?? null,
      paperRevealImageUrl,
      paperRevealAudioUuid: currentPaperRevealItem?.reveal_audio_uuid ?? null,
      paperRevealVideoUuid: currentPaperRevealItem?.reveal_video_uuid ?? null,
      paperRevealCommentEnabled: currentPaperRevealItem?.reveal_comment_enabled ?? false,
      paperRevealComment: currentPaperRevealItem?.reveal_comment ?? "",
      paperRevealCommentDuration: currentPaperRevealItem?.reveal_comment_duration ?? 5,
      paperFinished,
      finalScores: finalStandings().map((item) => ({ name: item.team.name, score: item.team.score, place: item.place, leader: item.leader })),
      presentationActive,
      presentationSlide,
      roundCount: roundCount(),
      modeRules: modeRules(),
      tourScores: teams.map((_, i) => currentTourScore(i)),
      firstAnswerResult,
      firstStopped,
      standardOrder,
      showRoundResultsAtEnd,
      roundScoreSnapshots,
      finalTableRounds: finalTableRounds(),
      showFinalTable: showProjectorFinalTable
    };
    if (includeThemes) lastBroadcastThemesRef = quizThemes;
    // The projector is a separate browser window. Cache the current question and
    // round music in IndexedDB so only that window produces game audio.
    const cacheRefs = [
      currentQuestion?.video?.uuid, currentQuestion?.audio?.uuid, currentQuestion?.image?.uuid,
      currentBlock?.intro_image?.uuid, currentQuestion?.reveal_image?.uuid, quizStartImageUuid,
      currentQuestion?.reveal_audio?.uuid, currentQuestion?.reveal_video?.uuid,
      currentRevealItem?.questionImageUuid, currentRevealItem?.reveal_image?.uuid,
      currentRevealItem?.reveal_audio_uuid, currentRevealItem?.reveal_video_uuid,
      currentPaperRevealItem?.questionImageUuid, currentPaperRevealItem?.reveal_image?.uuid,
      currentPaperRevealItem?.reveal_audio_uuid, currentPaperRevealItem?.reveal_video_uuid,
      ((mode === "standard" || mode === "first") ? currentRoundAudioBlock?.background_audio?.uuid : (roundBreak || showCorrectAnswer ? currentRoundAudioBlock?.answer_audio?.uuid : currentRoundAudioBlock?.background_audio?.uuid))
    ].filter(Boolean) as string[];
    // Publish the gameplay state immediately. Previously the projector waited for
    // every media blob to be copied into IndexedDB before receiving even simple
    // changes (pause, answer, next question), causing visible lag.
    if (includeThemes) {
      try { localStorage.setItem(PROJECTOR_THEMES_KEY, JSON.stringify(quizThemes)); } catch (e) { console.warn("Не удалось сохранить тему проектора", e); }
    }
    const publishState = (republish = false) => {
      // stateMessage contains Svelte reactive proxies (themes, round snapshots, reveal items).
      // The browser cannot structured-clone a Proxy, so channel.postMessage(stateMessage) threw
      // every time and the projector depended on the localStorage fallback alone. That fallback
      // also fails when the visual themes of the game pack exceed the storage quota, which is why
      // the themes of a game pack sometimes never reached the projector. Serialize once and send
      // a plain copy through both routes, independently of each other.
      let json: string | null = null;
      try { json = JSON.stringify(stateMessage); }
      catch (e) { console.warn("Не удалось подготовить состояние проектора", e); }
      if (json === null) return;
      // syncSeq/syncAt/syncSessionId come first; the rest of the string describes the screen.
      const signature = json.slice(json.indexOf('"running":'));
      if (!forceNextPublish && !republish && signature === lastPublishedSig) return;
      forceNextPublish = false;
      lastPublishedSig = signature;
      if (republish) {
        // Re-send after caching media: a new sequence number, otherwise the projector ignores it as a duplicate.
        stateMessage.syncSeq = ++projectorSyncSeq;
        stateMessage.syncAt = Date.now();
        json = JSON.stringify(stateMessage);
      }
      lastPublishedSeq = stateMessage.syncSeq;
      try { localStorage.setItem("klark-quizmaster-team-game", json); } catch {}
      try { channel?.postMessage(JSON.parse(json)); }
      catch (e) { console.warn("Не удалось передать состояние проектору через BroadcastChannel", e); }
    };
    publishState();
    // Cache media in the background. Re-publish the same latest state after
    // caching so the projector can retry loading media without delaying controls.
    const cacheJobs = cacheRefs.map((uuid) => {
      if (cachedProjectorMedia.has(uuid)) return null;
      const media = findMedia(uuid);
      if (media) return cacheProjectorMedia(uuid, media.blob, media.mime);
      const image = get(imageStore).find((item) => item.uuid === uuid);
      if (image?.blob) return cacheProjectorMedia(uuid, image.blob, image.blob.type || "image/png");
      return null;
    }).filter((job): job is Promise<void> => job !== null);
    // No media work means there is nothing to wait for or re-publish. Without
    // this guard, every timer tick emitted the exact same state twice.
    // Warm the projector cache for the next few questions (pictures, answer pictures, round
    // intro pictures) so those slides are already available when they are shown.
    const preloadUpcoming = () => {
      if (mode === "paper" || !running) return;
      const upcoming: Array<string | undefined> = [];
      for (let step = 1; step <= 3; step += 1) {
        const next = questions[questionIndex + step];
        if (!next) break;
        upcoming.push(next.image?.uuid, next.reveal_image?.uuid, blockById(next.block_id ?? null)?.intro_image?.uuid);
        // The next question video is cached ahead of time, otherwise its slide would wait for a large file.
        if (step === 1) upcoming.push(next.video?.uuid);
      }
      for (const uuid of new Set(upcoming.filter((value): value is string => !!value))) {
        if (cachedProjectorMedia.has(uuid)) continue;
        const media = findMedia(uuid);
        if (media) { void cacheProjectorMedia(uuid, media.blob, media.mime); continue; }
        const image = get(imageStore).find((item) => item.uuid === uuid);
        if (image?.blob) void cacheProjectorMedia(uuid, image.blob, image.blob.type || "image/png");
      }
    };
    if (cacheJobs.length === 0) { preloadUpcoming(); return; }
    await Promise.allSettled(cacheJobs);
    // Do not let an old media-cache completion overwrite a newer question or state.
    if (stateMessage.syncSeq === projectorSyncSeq) publishState(true);
    preloadUpcoming();
  }

  function openWindowsDisplaySettings() {
    try {
      const win = window.open("ms-settings:display", "_blank");
      if (!win) window.location.href = "ms-settings:display";
    } catch {
      try { window.location.href = "ms-settings:display"; } catch {}
    }
  }

  // "Включить экран": brings the projector window to the front, or opens it again if it was closed by accident.
  // An already open projector is not opened a second time and is not reloaded.
  function showProjectorScreen() {
    if (projector) return;
    if (projectorWindow && !projectorWindow.closed) {
      try { projectorWindow.focus(); } catch {}
      channel?.postMessage({ type: "state-request" });
      return;
    }
    openProjector();
  }

  function openProjector() {
    const tauriInvoke = (window as any).__TAURI__?.core?.invoke as ((command: string, args?: Record<string, unknown>) => Promise<unknown>) | undefined;
    if (tauriInvoke) {
      // In the installed desktop app use a native Tauri WebView window instead
      // of window.open(), which WebView2 may reject as a blocked browser popup.
      void tauriInvoke("open_projector_window", { url: projectorUrl }).then(() => {
        projectorOpen = true;
        const requestState = () => channel?.postMessage({ type: "state-request" });
        requestState(); setTimeout(requestState, 250); setTimeout(requestState, 1000);
      }).catch((cause) => {
        error = `Не удалось открыть экран проектора: ${cause instanceof Error ? cause.message : String(cause)}`;
      });
      return;
    }
    const win = window.open(projectorUrl, "quizmaster-projector", "popup=yes,width=1400,height=900");
    if (!win) { error = "Браузер заблокировал новое окно. Разрешите всплывающие окна для этого приложения."; return; }
    projectorWindow = win; projectorOpen = true;
    if (projectorWindowWatch !== null) clearInterval(projectorWindowWatch);
    projectorWindowWatch = setInterval(() => { if (projectorWindow?.closed) { projectorOpen = false; projectorWindow = null; if (projectorWindowWatch !== null) clearInterval(projectorWindowWatch); projectorWindowWatch = null; } }, 1000);
    void (async () => {
      try {
        const getScreenDetails = (window as any).getScreenDetails as (() => Promise<any>) | undefined;
        if (getScreenDetails) {
          const details = await getScreenDetails();
          const current = details.currentScreen;
          const target = details.screens.find((screen: any) => screen !== current) ?? details.screens.find((screen: any) => !screen.isPrimary);
          if (target && !win.closed) {
            try { win.moveTo(Math.round(target.left), Math.round(target.top)); win.resizeTo(Math.round(target.width), Math.round(target.height)); win.focus(); } catch {}
          }
        }
      } catch (e) { console.debug("Автоматическое определение второго экрана недоступно", e); }
    })();
    try { win.focus(); } catch {}
    const requestState = () => channel?.postMessage({ type: "state-request" });
    requestState(); setTimeout(requestState, 250); setTimeout(requestState, 1000);
  }
  function closeProjector() {
    const tauriInvoke = (window as any).__TAURI__?.core?.invoke as ((command: string, args?: Record<string, unknown>) => Promise<unknown>) | undefined;
    if (tauriInvoke) void tauriInvoke("close_projector_window").catch((cause) => console.warn("Не удалось закрыть окно проектора", cause));
    try { channel?.postMessage({ type: "close" }); } catch {}
    try { localStorage.setItem("klark-quizmaster-team-game-close", String(Date.now())); } catch {}
    try { projectorWindow?.close(); } catch {}
    try { paperBlanksWindow?.close(); } catch {}
    paperBlanksWindow = null;
    projectorWindow = null;
    projectorOpen = false;
    if (projectorWindowWatch !== null) clearInterval(projectorWindowWatch);
    projectorWindowWatch = null;
  }

  function stopPaperTimer() {
    if (paperTimer !== null) clearInterval(paperTimer);
    paperTimer = null;
  }

  function paperRoundKeysFromQuestions(): string[] {
    const keys: string[] = [];
    for (const question of questions) {
      const key = question.block_id ?? "__main__";
      if (!keys.includes(key)) keys.push(key);
    }
    return keys;
  }

  function paperQuestionsFor(key: string): Question[] {
    return key === "__main__" ? questions.filter((q) => !q.block_id) : questions.filter((q) => q.block_id === key);
  }

  function roundHistoryRows() {
    return teams.map((team, teamIndex) => ({ name: team.name, scores: roundScoreSnapshots.map((snapshot) => snapshot.scores[teamIndex] ?? 0), total: team.score, teamIndex }))
      .sort((a, b) => b.total - a.total || a.teamIndex - b.teamIndex);
  }

  function finalStandings() {
    const byScore = teams.map((team, teamIndex) => ({ team, teamIndex })).sort((a, b) => b.team.score - a.team.score || a.teamIndex - b.teamIndex);
    return byScore.map((item, index) => ({ ...item, place: index + 1, leader: index < 3 }));
  }

  function buildRoundRevealItems(list: Question[], blockId: string | null): any[] {
    return list
      .filter((q) => (q.block_id ?? null) === blockId)
      .map((q, i) => ({
        questionIndex: questions.findIndex((item) => item.id === q.id),
        questionText: q.text,
        questionType: q.ty === QuestionType.TrueFalse ? "true-false" : q.ty === QuestionType.Typer ? "free-text" : "choice",
        questionImageUuid: q.image?.uuid ?? null,
        questionImageUrl: q.image ? (get(imagePreviewStore)[q.image.uuid] ?? resolveIntroImageUrl(q.image.uuid) ?? null) : null,
        answers: correctAnswerText(q),
        options: answerText(q),
        reveal_image: q.reveal_image ?? null,
        reveal_audio_uuid: q.reveal_audio?.uuid ?? null,
        reveal_video_uuid: q.reveal_video?.uuid ?? null,
        reveal_comment_enabled: q.reveal_comment_enabled ?? false,
        reveal_comment: q.reveal_comment ?? "",
        reveal_comment_duration: q.reveal_comment_duration ?? 5
      }));
  }

  function prepareRoundReveal(blockId: string | null) {
    roundRevealItems = buildRoundRevealItems(questions, blockId);
    roundRevealIndex = 0;
    roundAnswerRevealed = false;
  }

  function revealCurrentAnswer() {
    if (!roundShowAnswers || !currentRevealItem) return;
    roundAnswerRevealed = true;
  }

  function nextRoundReveal() {
    if (roundExpressRepeatActive && currentRevealItem) {
      if (roundRevealIndex < roundRevealItems.length - 1) {
        roundRevealIndex += 1;
      } else {
        roundExpressRepeatActive = false;
        roundRevealIndex = 0;
        roundAnswerRevealed = false;
      }
      void broadcast(true);
      return;
    }
    if (!roundShowAnswers || !currentRevealItem) {
      continueAfterRound();
      return;
    }
    if (!roundAnswerRevealed) {
      roundAnswerRevealed = true;
      return;
    }
    if (roundRevealIndex < roundRevealItems.length - 1) {
      roundRevealIndex += 1;
      roundAnswerRevealed = false;
      return;
    }
    if (roundShowIntermediate) {
      roundRevealItems = [];
      roundRevealIndex = 0;
      roundAnswerRevealed = false;
      broadcast(true);
      return;
    }
    // Leave a clean end-of-tour slide after the final answer reveal. The next
    // operator action continues to the next tour.
    roundShowAnswers = false;
    roundAnswerRevealed = false;
    broadcast(true);
  }

  function schedulePaperAutoReveal() {
    if (paperRevealAutoTimer) clearTimeout(paperRevealAutoTimer);
    paperRevealAutoTimer = setTimeout(() => {
      if (paperPhase !== "reveal" || paperAnswerRevealed) return;
      paperAnswerRevealed = true;
      broadcast(true);
      schedulePaperAutoNext();
    }, 3000);
  }

  // How long the answer stays on the screen before the automatic switch to the next one.
  function paperRevealHoldMs(): number {
    const item: any = roundRevealItems[paperRevealIndex];
    const comment = item?.reveal_comment_enabled && item?.reveal_comment ? 2500 + String(item.reveal_comment).length * 60 : 0;
    const media = item?.reveal_video_uuid ? 15000 : item?.reveal_audio_uuid ? 8000 : 0;
    return Math.min(40000, Math.max(6000, comment, media));
  }

  function schedulePaperAutoNext() {
    if (!revealAuto || mode !== "paper") return;
    if (paperRevealAutoTimer) clearTimeout(paperRevealAutoTimer);
    paperRevealAutoTimer = setTimeout(() => {
      if (paperPhase === "reveal" && paperAnswerRevealed && revealAuto && !gamePaused) nextPaperReveal();
    }, paperRevealHoldMs());
  }

  // After the time for handing in the sheets has run out the projector shows the "tour finished" slide; in automatic
  // mode the answers (or grading) follow after a short pause, otherwise the operator starts them.
  let paperSubmissionAutoTimer: ReturnType<typeof setTimeout> | null = null;
  function onPaperSubmissionClosed() {
    if (paperSubmissionAutoTimer) clearTimeout(paperSubmissionAutoTimer);
    paperSubmissionAutoTimer = null;
    if (!revealAuto) return;
    paperSubmissionAutoTimer = setTimeout(() => {
      paperSubmissionAutoTimer = null;
      if (paperPhase === "submitting" && paperSubmissionLocked && revealAuto && !gamePaused) continueAfterPaperSubmission();
    }, 4000);
  }

  function startPaperReveal() {
    if (paperRevealAutoTimer) clearTimeout(paperRevealAutoTimer);
    roundRevealItems = buildRoundRevealItems(questions, paperRoundKey === "__main__" ? null : paperRoundKey);
    paperRevealIndex = 0;
    paperAnswerRevealed = false;
    paperPhase = "reveal";
    const first = paperQuestionsFor(paperRoundKey)[0];
    if (first) questionIndex = questions.findIndex((q) => q.id === first.id);
    schedulePaperAutoReveal();
  }

  function revealPaperAnswer() {
    if (paperRevealAutoTimer) clearTimeout(paperRevealAutoTimer);
    paperAnswerRevealed = true;
    broadcast(true);
    schedulePaperAutoNext();
  }

  function nextPaperReveal() {
    if (!paperAnswerRevealed) {
      revealPaperAnswer();
      return;
    }
    if (paperRevealAutoTimer) clearTimeout(paperRevealAutoTimer);
    if (paperRevealIndex < roundRevealItems.length - 1) {
      paperRevealIndex += 1;
      paperAnswerRevealed = false;
      const item = roundRevealItems[paperRevealIndex];
      if (item) questionIndex = item.questionIndex;
      schedulePaperAutoReveal();
      broadcast(true);
      return;
    }
    if (shouldGradeCurrentPaperRound()) startPaperGrading();
    else if (paperIntermediateEnabled && (paperIntermediateRounds[paperRoundKey] ?? false) && paperRoundScored[paperRoundKey]) {
      paperShowIntermediateResults = true;
      paperPhase = "intermediate";
    } else if (paperRoundIndex >= paperRoundKeys.length - 1) {
      paperFinished = true;
      forceFinished = true;
      questionIndex = questions.length;
    } else advancePaperRound();
  }

  function startPaperRepeat() {
    paperPhase = "repeat";
    paperRepeatIndex = 0;
    const first = paperQuestionsFor(paperRoundKey)[0];
    if (first) questionIndex = questions.findIndex((q) => q.id === first.id);
    paperRemaining = Math.max(1, paperRoundSetting.repeatSeconds);
    stopPaperTimer();

    paperTimer = setInterval(() => {
      paperRemaining -= 1;
      if (paperRemaining <= 0) {
        const list = paperQuestionsFor(paperRoundKey);
        if (paperRepeatIndex < list.length - 1) {
          paperRepeatIndex += 1;
          questionIndex = questions.findIndex((q) => q.id === list[paperRepeatIndex].id);
          paperRemaining = Math.max(1, paperRoundSetting.repeatSeconds);
        } else {
          stopPaperTimer();
          continueAfterPaperRepeat();
        }
      }
    }, 1000);
  }

  function initPaperRound() {
    paperRoundKeys = paperRoundKeysFromQuestions();
    paperRoundIndex = 0;
    paperRoundKey = paperRoundKeys[0] ?? "__main__";
    paperPhase = "briefing";
    paperFinished = false;
    forceFinished = false;
    paperGradeTeam = 0;
    paperGradeQuestionIndex = 0;
    paperAnswers = {};
    paperScores = {};
    paperGraded = {};
    paperStoredAnswers = {};
    paperStoredScores = {};
    paperStoredGraded = {};
    paperStoredStakes = {};
    paperRoundScored = {};
    paperGradingQueue = [];
    paperGradeQueueIndex = 0;
    paperGradingRounds = Object.keys(paperGradingRounds).length ? paperGradingRounds : Object.fromEntries(paperRoundKeys.map((key) => [key, false]));
    paperGradeRoundKey = paperRoundKey;
    paperRepeatIndex = 0;
    paperRevealIndex = 0;
    paperAnswerRevealed = false;
    paperTimeExpired = false;
    paperSubmissionLocked = false;
    // With the answer slides turned on and no tour chosen, all tours are chosen (before, none was and no slide was shown).
    if (Object.keys(paperRevealRounds).length === 0) paperRevealRounds = Object.fromEntries(paperRoundKeys.map((key) => [key, !!operatorRevealResults]));
    stopPaperTimer();
    const first = paperQuestionsFor(paperRoundKey)[0];
    questionIndex = first ? questions.findIndex((q) => q.id === first.id) : 0;
  }

  function startPaperSubmission() {
    stopPaperTimer();
    paperTimeExpired = true;
    paperPhase = "submitting";
    paperSubmissionLocked = false;
    paperRemaining = Math.max(1, Math.round(paperSubmissionSeconds));
    paperTimer = setInterval(() => {
      paperRemaining -= 1;
      if (paperRemaining <= 0) {
        paperRemaining = 0;
        paperSubmissionLocked = true;
        stopPaperTimer();
        onPaperSubmissionClosed();
      }
    }, 1000);
  }

  function beginPaperSubmission() {
    if (paperPhase !== "answering") return;
    stopPaperTimer();
    paperTimeExpired = true;
    // Express repeats are shown before the teams hand in their answer sheets.
    if (paperRepeatEnabled && paperRoundSetting.repeat) startPaperRepeat();
    else startPaperSubmission();
  }

  function startPaperRound() {
    // Explicitly leave the pre-game presentation when the operator starts the paper round.
    presentationActive = false;
    presentationSlide = 1;
    paperPhase = "answering";
    paperTimeExpired = false;
    paperSubmissionLocked = false;
    const first = paperQuestionsFor(paperRoundKey)[0];
    const firstQuestion = first ? questions.find((q) => q.id === first.id) ?? null : null;
    if (first) questionIndex = questions.findIndex((q) => q.id === first.id);
    const seconds = paperTimerMode === "round" ? Math.max(1, Math.round(Number(paperAnswerTimeValue) * 60)) : configuredPaperQuestionSeconds(firstQuestion);
    paperRemaining = seconds;
    paperVideoWaiting = !!firstQuestion?.video;
    stopPaperTimer();
    if (paperVideoWaiting) { broadcast(true); return; }
    paperTimer = setInterval(() => {
      paperRemaining -= 1;
      if (paperRemaining <= 0 && paperPhase === "answering") {
        paperRemaining = 0;
        if (paperTimerMode === "question" && paperQuestionAdvanceMode === "auto") advancePaperQuestionOrSubmit();
        else if (paperTimerMode === "round") beginPaperSubmission();
        else { paperTimeExpired = true; stopPaperTimer(); }
      }
      // Keep projector state (question, phase and countdown) synchronized.
      broadcast();
    }, 1000);
    broadcast(true);
  }

  function configuredPaperQuestionSeconds(question: Question | null): number {
    if (!question) return Math.max(1, Math.round(Number(paperAnswerTimeValue)));
    const block = question.block_id ? quizBlocks.find((item) => item.id === question.block_id) : null;
    const configuredMs = questionAudioMs(question) ?? block?.answer_time ?? quizNoTourSettings.answer_time ?? question.answer_time ?? Number(paperAnswerTimeValue) * 1000;
    return Math.max(1, Math.round(Number(configuredMs) / 1000));
  }

  function resetPaperQuestionTimer(videoOverride?: Question["video"]) {
    if (paperTimerMode !== "question" || paperPhase !== "answering") return;
    paperRemaining = configuredPaperQuestionSeconds(currentQuestion);
    stopPaperTimer();
    paperVideoWaiting = !!videoOverride;
    if (paperVideoWaiting) { broadcast(true); return; }
    paperTimer = setInterval(() => {
      paperRemaining -= 1;
      if (paperRemaining <= 0 && paperPhase === "answering") {
        paperRemaining = 0;
        if (paperQuestionAdvanceMode === "auto") advancePaperQuestionOrSubmit();
        else { paperTimeExpired = true; stopPaperTimer(); broadcast(true); }
      }
    }, 1000);
  }
  function shouldGradeCurrentPaperRound(): boolean {
    if (paperRoundIndex >= paperRoundKeys.length - 1) return true;
    // v1.4: the sheets are counted after the tours the operator ticked under "Промежуточные результаты" and after the last
    // tour. There is no separate "count sheets during the game" setting any more (a second, different choice of tours
    // could leave the table and the counting out of step).
    return paperIntermediateEnabled && !!paperIntermediateRounds[paperRoundKey];
  }

  function startPaperGradingFromSubmission() {
    if (paperPhase !== "submitting") return;
    stopPaperTimer();
    if (paperSubmissionAutoTimer) { clearTimeout(paperSubmissionAutoTimer); paperSubmissionAutoTimer = null; }
    // Order: answer questions -> express repeat -> collect sheets -> reveal answers -> grade sheets.
    if (paperShouldReveal(paperRoundKey)) startPaperReveal();
    else if (shouldGradeCurrentPaperRound()) startPaperGrading();
    else advancePaperRound();
  }

  function continueAfterPaperRepeat() {
    stopPaperTimer();
    startPaperSubmission();
  }

  function continueAfterPaperSubmission() {
    startPaperGradingFromSubmission();
  }

  function nextPaperQuestion() {
    paperTimeExpired = false;
    const list = paperQuestionsFor(paperRoundKey);
    const pos = Math.max(0, list.findIndex((q) => q.id === currentQuestion?.id));
    const next = list[pos + 1];
    if (!next) return;
    questionIndex = questions.findIndex((q) => q.id === next.id);
    resetPaperQuestionTimer(next.video);
  }

  function previousPaperQuestion() {
    paperTimeExpired = false;
    const list = paperQuestionsFor(paperRoundKey);
    const pos = list.findIndex((q) => q.id === currentQuestion?.id);
    const previous = pos > 0 ? list[pos - 1] : null;
    if (!previous) return;
    questionIndex = questions.findIndex((q) => q.id === previous.id);
    resetPaperQuestionTimer(previous.video);
  }

  // ---- Grading of the paper sheets: team by team, one question at a time ------------------------------------
  // The judge picks a team; all questions of all tours checked in this session appear one after another and the
  // judge presses "Верно" or "Неверно" (buttons or keys). "Исправить" takes the last mark back. After the last
  // question the next team is opened. Marks live in the per-tour stores (paperStored*), so the existing scoring
  // rules (stakes ×2 in a blitz, the bonus of a "3+1" block) and the result tables work unchanged.
  interface PaperGradeItem { key: string; qi: number; question: Question; block: any | null; roundName: string; number: number; }

  const paperGradeItems: PaperGradeItem[] = $derived(paperGradingQueue.flatMap((key) => {
    const block = key === "__main__" ? null : blockById(key);
    const roundName = key === "__main__" ? "Основной тур" : displayBlockName(block);
    return paperQuestionsFor(key).map((question, qi) => ({ key, qi, question, block, roundName, number: qi + 1 }));
  }));
  const paperGradeRoundsLabel = $derived(paperGradingQueue.map((key) => key === "__main__" ? "Основной тур" : displayBlockName(blockById(key))).join(" · "));
  let paperGradeCursor = $state(0);

  // The tours of this grading session in order, with the position of their first question in the flat list.
  const paperGradeRounds = $derived(paperGradingQueue.map((key) => {
    const start = paperGradeItems.findIndex((item) => item.key === key);
    const items = paperGradeItems.filter((item) => item.key === key);
    return { key, name: key === "__main__" ? "Основной тур" : displayBlockName(blockById(key)), start, count: items.length };
  }));

  // checked: every question of the tour has a mark for this team; current: the question on the screen belongs to it.
  function paperRoundStatus(team: number, round: { start: number; count: number }): "done" | "current" | "pending" {
    const inRound = paperGradeItems.slice(round.start, round.start + round.count);
    if (inRound.length > 0 && inRound.every((item) => paperItemGraded(team, item))) return "done";
    if (paperGradeCursor >= round.start && paperGradeCursor < round.start + round.count) return "current";
    return "pending";
  }
  function paperRoundDoneCount(team: number, round: { start: number; count: number }): number {
    return paperGradeItems.slice(round.start, round.start + round.count).filter((item) => paperItemGraded(team, item)).length;
  }

  function paperItemGraded(team: number, item: PaperGradeItem): boolean { return !!paperStoredGraded[item.key]?.[String(team)]?.[item.qi]; }
  function paperItemScore(team: number, item: PaperGradeItem): number { return Number(paperStoredScores[item.key]?.[String(team)]?.[item.qi] ?? 0); }
  function paperItemStake(team: number, item: PaperGradeItem): boolean { return !!paperStoredStakes[item.key]?.[String(team)]?.[item.qi]; }
  function paperTeamDoneCount(team: number): number { return paperGradeItems.filter((item) => paperItemGraded(team, item)).length; }
  function paperTeamPoints(team: number): number { return paperGradeItems.reduce((sum, item) => sum + (paperItemGraded(team, item) ? paperItemScore(team, item) : 0), 0); }

  function paperTeamIsChecked(teamIndex: number): boolean {
    return paperGradeItems.length > 0 && paperTeamDoneCount(teamIndex) === paperGradeItems.length;
  }

  function nextUngradedIndex(team: number, from: number): number {
    for (let i = from; i < paperGradeItems.length; i += 1) if (!paperItemGraded(team, paperGradeItems[i])) return i;
    for (let i = 0; i < Math.min(from, paperGradeItems.length); i += 1) if (!paperItemGraded(team, paperGradeItems[i])) return i;
    return paperGradeItems.length;
  }

  function selectPaperGradeTeam(team: number) {
    paperGradeTeam = team;
    paperGradeCursor = nextUngradedIndex(team, 0);
  }

  function writePaperGrade(team: number, item: PaperGradeItem, graded: boolean, score: number) {
    const teamKey = String(team);
    const scores = [...(paperStoredScores[item.key]?.[teamKey] ?? [])];
    const flags = [...(paperStoredGraded[item.key]?.[teamKey] ?? [])];
    scores[item.qi] = score;
    flags[item.qi] = graded;
    paperStoredScores = { ...paperStoredScores, [item.key]: { ...(paperStoredScores[item.key] ?? {}), [teamKey]: scores } };
    paperStoredGraded = { ...paperStoredGraded, [item.key]: { ...(paperStoredGraded[item.key] ?? {}), [teamKey]: flags } };
  }

  function markPaperGradeItem(correct: boolean) {
    const item = paperGradeItems[paperGradeCursor];
    if (!item) return;
    const points = Number(item.block?.points ?? item.question.scoring.max_score);
    writePaperGrade(paperGradeTeam, item, true, correct && Number.isFinite(points) ? points : 0);
    paperGradeCursor = nextUngradedIndex(paperGradeTeam, paperGradeCursor + 1);
  }

  // Takes the last mark back: the previous question (or the one that was opened for review) can be answered again.
  function undoPaperGrade() {
    const atCursor = paperGradeItems[paperGradeCursor];
    const wanted = atCursor && paperItemGraded(paperGradeTeam, atCursor) ? paperGradeCursor : paperGradeCursor - 1;
    const index = Math.min(wanted, paperGradeItems.length - 1);
    const item = paperGradeItems[index];
    if (!item || index < 0) return;
    writePaperGrade(paperGradeTeam, item, false, 0);
    paperGradeCursor = index;
  }

  function togglePaperGradeStake() {
    const item = paperGradeItems[paperGradeCursor];
    if (!item?.block?.blitz) return;
    const teamKey = String(paperGradeTeam);
    const stakes = [...(paperStoredStakes[item.key]?.[teamKey] ?? [])];
    stakes[item.qi] = !stakes[item.qi];
    paperStoredStakes = { ...paperStoredStakes, [item.key]: { ...(paperStoredStakes[item.key] ?? {}), [teamKey]: stakes } };
  }

  function finishPaperTeam() {
    if (!paperTeamIsChecked(paperGradeTeam)) {
      resultMessage = `Сначала проверьте все ${paperGradeItems.length} вопросов команды «${teams[paperGradeTeam]?.name ?? ""}»`;
      return;
    }
    const nextUnchecked = teams.findIndex((_, i) => i !== paperGradeTeam && !paperTeamIsChecked(i));
    if (nextUnchecked >= 0) {
      const finishedTeam = teams[paperGradeTeam]?.name ?? "";
      selectPaperGradeTeam(nextUnchecked);
      resultMessage = `Команда «${finishedTeam}» проверена. Теперь проверьте «${teams[paperGradeTeam]?.name ?? ""}»`;
      return;
    }
    finishPaperGradingQueue();
  }

  // Makes sure every checked tour has marks for every team (an empty sheet counts as "not checked").
  function initPaperGradingBook(queue: string[]) {
    const scores: Record<string, Record<string, number[]>> = { ...paperStoredScores };
    const graded: Record<string, Record<string, boolean[]>> = { ...paperStoredGraded };
    const stakes: Record<string, Record<string, boolean[]>> = { ...paperStoredStakes };
    const fit = (list: any[] | undefined, count: number, fill: any) => [...(list ?? []), ...Array(Math.max(0, count - (list?.length ?? 0))).fill(fill)].slice(0, count);
    for (const key of queue) {
      const count = paperQuestionsFor(key).length;
      const roundScores = { ...(scores[key] ?? {}) };
      const roundGraded = { ...(graded[key] ?? {}) };
      const roundStakes = { ...(stakes[key] ?? {}) };
      for (let i = 0; i < teams.length; i += 1) {
        const teamKey = String(i);
        roundScores[teamKey] = fit(roundScores[teamKey], count, 0);
        roundGraded[teamKey] = fit(roundGraded[teamKey], count, false);
        roundStakes[teamKey] = fit(roundStakes[teamKey], count, false);
      }
      scores[key] = roundScores; graded[key] = roundGraded; stakes[key] = roundStakes;
    }
    paperStoredScores = scores; paperStoredGraded = graded; paperStoredStakes = stakes;
  }

  function startPaperGrading() {
    stopPaperTimer();
    const queue = paperRoundKeys.slice(0, paperRoundIndex + 1).filter((key) => !paperRoundScored[key]);
    if (queue.length === 0) {
      advancePaperRound();
      return;
    }
    paperGradingQueue = queue;
    paperGradeQueueIndex = 0;
    paperGradeRoundKey = queue[0];
    initPaperGradingBook(queue);
    paperPhase = "grading";
    // v1.14.2: the sheets are handed in and the judge starts counting - this is the moment for the concert number of the
    // tour (it follows the last correct answer, the express repeat or the questions). In the automatic mode it starts by itself.
    if ($concertSetup.mode === "auto" && !concertDoneIds.includes(paperRoundKey) && findConcertBreak(paperRoundKey)) {
      startConcert(paperRoundKey, () => {}, true);
    }
    paperGradeQuestionIndex = 0;
    const firstUnchecked = teams.findIndex((_, i) => !paperTeamIsChecked(i));
    selectPaperGradeTeam(firstUnchecked >= 0 ? firstUnchecked : 0);
    if (paperGradingTimerEnabled) {
      paperRemaining = Math.max(60, Math.round(Number(paperGradingMinutes) * 60));
      stopPaperTimer();
      paperTimer = setInterval(() => {
        paperRemaining -= 1;
        if (paperRemaining <= 0) {
          paperRemaining = 0;
          stopPaperTimer();
          resultMessage = "Время на подсчёт закончилось. Проверку можно завершить вручную.";
        }
      }, 1000);
    } else { paperRemaining = 0; }
    const first = paperQuestionsFor(queue[0])[0];
    if (first) questionIndex = questions.findIndex((q) => q.id === first.id);
  }

  // Adds the points of one checked tour to the teams: stakes of a blitz and the bonus of a "3+1" block.
  function applyPaperRoundScores(key: string) {
    const block = key === "__main__" ? null : blockById(key);
    const list = paperQuestionsFor(key);
    const scored: Record<string, number[]> = {};
    for (let teamIndex = 0; teamIndex < teams.length; teamIndex += 1) {
      const teamKey = String(teamIndex);
      const values = [...(paperStoredScores[key]?.[teamKey] ?? Array(list.length).fill(0))];
      const stakes = paperStoredStakes[key]?.[teamKey] ?? [];
      if (block?.blitz) {
        const base = Math.max(0, Number(block.points) || 0);
        for (let qi = 0; qi < list.length; qi += 1) {
          if (stakes[qi] && Number(values[qi] ?? 0) > 0) values[qi] = base * 2;
          else if (stakes[qi] && Number(values[qi] ?? 0) <= 0) values[qi] = -base;
        }
      }
      if (block?.three_plus_one) {
        for (let start = 0; start + 2 < list.length; start += 3) {
          const trio = values.slice(start, start + 3);
          if (trio.length === 3 && trio.every((value) => Number(value) > 0)) {
            values[start + 2] = Number(values[start + 2] || 0) + Math.max(0, Number(block.points) || 0);
          }
        }
      }
      scored[teamKey] = values;
    }
    paperStoredScores = { ...paperStoredScores, [key]: scored };
    paperRoundScored = { ...paperRoundScored, [key]: true };
    teams = teams.map((team, i) => ({ ...team, score: team.score + (scored[String(i)] ?? []).reduce((sum, value) => sum + (Number(value) || 0), 0) }));
  }

  function finishPaperGradingQueue() {
    stopPaperTimer();
    for (const key of paperGradingQueue) applyPaperRoundScores(key);
    if (endingEarly) { completeGame(); return; }
    paperGradeQueueIndex = Math.max(0, paperGradingQueue.length - 1);
    paperGradeRoundKey = paperGradingQueue[paperGradeQueueIndex] ?? paperGradeRoundKey;
    // The table is shown after all sheets of the checked tours have been graded.
    if (paperIntermediateEnabled && (paperIntermediateRounds[paperGradeRoundKey] ?? false)) {
      paperShowIntermediateResults = true;
      paperPhase = "intermediate";
      return;
    }
    paperShowIntermediateResults = false;
    if (paperRoundIndex >= paperRoundKeys.length - 1) {
      paperFinished = true;
      forceFinished = true;
      questionIndex = questions.length;
    } else advancePaperRound();
  }

  // ---- "Classic" counting of the sheets by a separate person with an Excel table ---------------------------------------
  // The game itself is not changed: the table only delivers the marks that the judge would otherwise enter on the grading
  // screen, and the usual scoring (blitz stakes, "3+1" bonus, intermediate and final tables) is applied to them.
  let paperExcelMode = $state(false);
  let paperExcelBusy = $state(false);
  let paperExcelError = $state("");
  let paperExcelPending = $state<{ marks: PaperExcelMarks; queue: string[] } | null>(null);

  function paperExcelRoundName(key: string): string { return key === "__main__" ? "Основной тур" : displayBlockName(blockById(key)); }

  function paperExcelModel(): PaperExcelModel {
    const keys = paperRoundKeys.length ? paperRoundKeys : paperRoundKeysFromQuestions();
    return {
      quizName,
      teams: teams.map((team, index) => team.name.trim() || `Команда ${index + 1}`),
      rounds: keys.map((key) => {
        const block = key === "__main__" ? null : blockById(key);
        return {
          key,
          name: paperExcelRoundName(key),
          blitz: !!block?.blitz,
          threePlusOne: !!block?.three_plus_one,
          questions: paperQuestionsFor(key).map((question) => ({
            text: question.text,
            correct: correctAnswerWithLetters(question).join(", ") || "—",
            points: Number(block?.points ?? question.scoring.max_score) || 0
          }))
        };
      })
    };
  }

  async function downloadPaperExcel() {
    try {
      const model = paperExcelModel();
      if (!model.rounds.some((round) => round.questions.length > 0)) { error = "В игре нет вопросов, для которых можно создать таблицу."; return; }
      const folder = await pickQuizFolder();
      if (!folder) return;
      const safe = (quizName || "Викторина").replace(/[<>:"/\\|?*]/g, "_");
      await saveLocalFile(new Blob([buildPaperExcel(model) as BlobPart], { type: XLSX_MIME }), folder, `${safe} — таблица подсчёта бланков.xlsx`);
      error = "";
      resultMessage = "Таблица для судьи сохранена. Заполните её по сданным бланкам и загрузите в игре кнопкой «Загрузить результаты бланков».";
    } catch (e) {
      error = e instanceof Error ? e.message : "Не удалось сохранить таблицу.";
    }
  }

  // The button is shown at the end of the tours after which the sheets are counted (the tours chosen under "Промежуточные результаты")
  // and after the last tour (see shouldGradeCurrentPaperRound).
  function paperExcelButtonVisible(): boolean {
    return paperExcelMode && mode === "paper" && !!running && shouldGradeCurrentPaperRound();
  }

  function pickPaperExcelFile(): Promise<File | null> {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      input.onchange = () => resolve(input.files?.[0] ?? null);
      input.addEventListener("cancel", () => resolve(null));
      input.click();
    });
  }

  function paperExcelQueue(): string[] {
    return paperRoundKeys.slice(0, paperRoundIndex + 1).filter((key) => !paperRoundScored[key]);
  }

  async function startPaperExcelLoad() {
    paperExcelError = "";
    paperExcelPending = null;
    const file = await pickPaperExcelFile();
    if (!file) return;
    paperExcelBusy = true;
    try {
      const result = parsePaperExcel(new Uint8Array(await file.arrayBuffer()));
      const queue = paperExcelQueue();
      if (queue.length === 0) throw new Error("Все туры до этого момента уже посчитаны.");
      const requested = queue.map((key) => ({ key, name: paperExcelRoundName(key), count: paperQuestionsFor(key).length }));
      const marks = mapPaperExcelToMarks(result, teams.map((team, index) => team.name.trim() || `Команда ${index + 1}`), requested);
      if (marks.emptyCells > 0 || marks.warnings.length > 0) paperExcelPending = { marks, queue };
      else applyPaperExcelMarks(marks, queue);
    } catch (e) {
      paperExcelError = e instanceof Error ? e.message : "Не удалось прочитать таблицу.";
    } finally {
      paperExcelBusy = false;
    }
  }

  function applyPaperExcelMarks(marks: PaperExcelMarks, queue: string[]) {
    paperGradingQueue = queue;
    paperGradeQueueIndex = 0;
    paperGradeRoundKey = queue[0];
    initPaperGradingBook(queue);
    const scores: Record<string, Record<string, number[]>> = { ...paperStoredScores };
    const graded: Record<string, Record<string, boolean[]>> = { ...paperStoredGraded };
    const stakes: Record<string, Record<string, boolean[]>> = { ...paperStoredStakes };
    for (const key of queue) {
      const block = key === "__main__" ? null : blockById(key);
      const list = paperQuestionsFor(key);
      const roundScores = { ...(scores[key] ?? {}) };
      const roundGraded = { ...(graded[key] ?? {}) };
      const roundStakes = { ...(stakes[key] ?? {}) };
      marks.teams.forEach((teamMarks, teamIndex) => {
        const source = teamMarks[key];
        const teamKey = String(teamIndex);
        roundScores[teamKey] = list.map((question, qi) => {
          const points = Number(block?.points ?? question.scoring.max_score);
          return source.correct[qi] && Number.isFinite(points) ? points : 0;
        });
        roundGraded[teamKey] = list.map(() => true);
        roundStakes[teamKey] = list.map((_, qi) => !!block?.blitz && !!source.stake[qi]);
      });
      scores[key] = roundScores; graded[key] = roundGraded; stakes[key] = roundStakes;
    }
    paperStoredScores = scores; paperStoredGraded = graded; paperStoredStakes = stakes;
    paperExcelPending = null;
    paperExcelError = "";
    resultMessage = `Результаты бланков загружены из таблицы (${queue.map(paperExcelRoundName).join(", ")}).`;
    finishPaperGradingQueue();
  }

  // Keyboard for the judge: → / 1 / +  correct · ← / 2 / -  wrong · Backspace / Z / 0  undo · X  stake ×2 · Enter  next team.
  $effect(() => {
    if (projector || mode !== "paper" || paperPhase !== "grading") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
      const done = paperGradeCursor >= paperGradeItems.length;
      const key = event.key;
      const isUndo = key === "Backspace" || key === "0" || event.code === "KeyZ";
      let handled = true;
      if (done) {
        if (key === "Enter" || key === " ") finishPaperTeam();
        else if (isUndo) undoPaperGrade();
        else handled = false;
      } else if (key === "ArrowRight" || key === "1" || key === "+" || key === "=") markPaperGradeItem(true);
      else if (key === "ArrowLeft" || key === "2" || key === "-" || key === "_") markPaperGradeItem(false);
      else if (isUndo) undoPaperGrade();
      else if (event.code === "KeyX" || key === "*") togglePaperGradeStake();
      else handled = false;
      if (handled) {
        event.preventDefault();
        // A focused button must not also react to Enter/Space.
        if (target && target.tagName === "BUTTON") target.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function advancePaperRound() {
    if (concertGate(paperRoundKey, advancePaperRound)) return;
    stopPaperTimer();
    if (paperRoundIndex >= paperRoundKeys.length - 1) {
      paperPhase = "briefing";
      paperFinished = true;
      stopPreGameMusic();
    running = true;
      questionIndex = questions.length;
      forceFinished = true;
      return;
    }
    paperRoundIndex += 1;
    paperRoundKey = paperRoundKeys[paperRoundIndex];
    paperAnswers = {}; paperScores = {}; paperGraded = {}; paperStakes = {}; paperGradeTeam = 0; paperRepeatIndex = 0; paperGradeRoundKey = paperRoundKey; paperAnswerRevealed = false;
    paperPhase = "briefing";
    const first = paperQuestionsFor(paperRoundKey)[0];
    if (first) questionIndex = questions.findIndex((q) => q.id === first.id);
  }

  function paperTeamRoundScore(key: string, teamIndex: number): number {
    if (teamIndex < 0) return 0;
    return (paperStoredScores[key]?.[String(teamIndex)] ?? []).reduce((sum, value) => sum + (Number(value) || 0), 0);
  }

  function paperQuestionRows(qs: Question[], block?: any, startNumber = 1): string {
    const isBlitz = !!block?.blitz;
    return qs.map((q, i) => {
      const number = startNumber + i;
      let choices = "";
      if (q.ty === QuestionType.Single || q.ty === QuestionType.Multiple) {
        choices = `<div class="paper-choice-list">${q.answers.map((answer, answerIndex) => `<div class="paper-choice"><span class="paper-choice-letter">${String.fromCharCode(65 + answerIndex)}</span><span>${escapeHtml(answer.value)}</span></div>`).join("")}</div>`;
      } else if (q.ty === QuestionType.TrueFalse) {
        choices = `<div class="paper-choice-list paper-true-false"><div class="paper-choice"><span>Верно</span><span class="paper-check"></span></div><div class="paper-choice"><span>Неверно</span><span class="paper-check"></span></div></div>`;
      }
      const answerInstruction = q.ty === QuestionType.Single || q.ty === QuestionType.Multiple
        ? "Впишите букву(ы) правильного ответа"
        : q.ty === QuestionType.Typer
          ? "Ответ пишется вручную игроком"
          : q.ty === QuestionType.TrueFalse ? "Отметьте правильный вариант" : "Впишите ответ";
      // «Верно / Неверно» is answered by ticking a box, so there is no field for a hand-written answer.
      const answerField = q.ty === QuestionType.TrueFalse
        ? `<div class="paper-question-instruction">${answerInstruction}</div>`
        : `<div class="paper-question-instruction">${answerInstruction}</div><div class="paper-answer-line"><span class="paper-answer-label">Ответ:</span><span class="paper-answer-box"></span></div>`;
      // Бланк предназначен для записи ответов: текст задания на нём не печатаем.
      return `<article class="paper-q"><div class="paper-q-main"><div class="paper-q-content"><div class="paper-q-head"><span class="paper-q-num">Вопрос ${number}</span>${isBlitz ? `<span class="paper-stake-column"><span class="paper-stake-label">×2</span><span class="paper-check"></span></span>` : ""}</div>${choices}${answerField}</div></div></article>`;
    }).join("");
  }

  function paperRoundUnits(qs: Question[], threePlusOne = false): number {
    // Размер бланка зависит только от вариантов ответа и полей для записи.
    // Текст вопроса не печатается, поэтому не должен влиять на разбиение по страницам.
    const optionCharsPerLine = threePlusOne ? 22 : 24;
    return qs.reduce((sum, q) => {
      const optionLines = q.ty === QuestionType.Single || q.ty === QuestionType.Multiple
        ? q.answers.reduce((n, answer) => n + Math.max(1, Math.ceil(answer.value.length / optionCharsPerLine)), 0)
        : q.ty === QuestionType.TrueFalse ? 1 : 0;
      return sum + optionLines + 2;
    }, 0);
  }

  function paperRoundSections(name: string, qs: Question[], block: any, maxUnits = 22): any[] {
    if (!qs.length) return [{ name, block, qs: [], startNumber: 1, continuation: false, units: 3 }];
    // HARD RULE: a round is never split across forms. For 3+1, keep its thematic
    // groups visually separate, but all groups remain on the same round sheet.
    if (!block?.three_plus_one) {
      return [{ name, block, qs, startNumber: 1, continuation: false,
        units: 3 + paperRoundUnits(qs, false), groupNumber: null }];
    }
    const sections: any[] = [];
    for (let start = 0; start < qs.length; start += 3) {
      const part = qs.slice(start, start + 3);
      const group = block?.three_plus_one_groups?.find((item: any) => item.id === part[0]?.three_plus_one_group_id);
      sections.push({ name, block, qs: part, startNumber: start + 1, continuation: false,
        units: 3 + paperRoundUnits(part, true), groupNumber: Math.floor(start / 3) + 1,
        groupName: group?.name ?? `Блок ${Math.floor(start / 3) + 1}` });
    }
    return sections;
  }

  function paperSectionHtml(section: any): string {
    const { name, block, qs, startNumber, continuation, groupNumber } = section;
    const isBlitz = !!block?.blitz;
    const instructions = block?.three_plus_one
      ? (String(block?.intro_text ?? '').trim() || 'В этом туре вопросы объединены в тематические блоки по 3. За каждый правильный ответ начисляются обычные баллы. Если в одном блоке все 3 ответа правильные, добавляется бонус в размере стоимости одного вопроса. Ошибка не отнимает уже заработанные баллы.')
      : isBlitz ? 'При желании отметьте ×2 в отдельной графе. Правильный ответ удваивает баллы, ошибка со ставкой снимает стоимость вопроса.' : '';
    const group = block?.three_plus_one ? block?.three_plus_one_groups?.find((item: any) => item.id === qs[0]?.three_plus_one_group_id) : null;
    const groupTitle = block?.three_plus_one ? `<span class="paper-group-label">${escapeHtml(group?.name ?? `Блок ${groupNumber}`)}</span>` : '';
    return `<section class="paper-round-section ${block?.three_plus_one ? 'paper-three-plus-one-section' : ''}"><header class="paper-round-heading"><div><span class="sheet-label">${escapeHtml(name)}</span>${groupTitle}</div>${continuation ? '<small>Продолжение</small>' : ''}</header>${instructions ? `<p class="paper-round-instructions">${escapeHtml(instructions)}</p>` : ''}<div class="paper-questions ${isBlitz ? 'paper-questions-blitz' : ''} ${block?.three_plus_one ? 'paper-questions-three-plus-one' : ''}">${paperQuestionRows(qs, block, startNumber)}</div></section>`;
  }

  function paperFormHtml(sections: any[]): string {
    const questionCount = sections.reduce((sum, section) => sum + (section.qs?.length ?? 0), 0);
    const densityClass = questionCount >= 10 ? ' paper-sheet-dense-xl' : questionCount >= 7 ? ' paper-sheet-dense' : '';
    return `<section class="sheet${densityClass}"><div class="sheet-title-box"><h1>${escapeHtml(quizName || 'Викторина')}</h1></div><div class="sheet-team-box"><span class="sheet-label">КОМАНДА</span><div class="team-line"></div></div><div class="paper-rounds">${sections.map(paperSectionHtml).join('')}</div></section>`;
  }

  function paperDocumentHtml(): string {
    const rounds = paperRoundKeys.length ? paperRoundKeys : paperRoundKeysFromQuestions();
    // HARD RULE: exactly one printed A5 form per round. Never split a round,
    // never place different rounds together. Dense rounds are compacted by CSS.
    const sheetSections: any[][] = [];
    for (const key of rounds) {
      const block = key === '__main__' ? null : (quizBlocks.find((b) => b.id === key) ?? null);
      const name = key === '__main__' ? 'Основной тур' : displayBlockName(block);
      const qs = paperQuestionsFor(key);
      sheetSections.push(paperRoundSections(name, qs, block));
    }
    if (!sheetSections.length) sheetSections.push([]);

    const forms: string[] = [];
    // Each landscape A4 page contains two identical A5 forms. Repeat each round
    // enough times to provide one form for every configured team, not just two.
    const copiesPerRound = Math.max(1, Math.ceil(teams.length / 2));
    for (const sections of sheetSections) {
      const form = paperFormHtml(sections);
      for (let copy = 0; copy < copiesPerRound; copy += 1) {
        forms.push(`<div class="a4"><div class="half">${form}</div><div class="half">${form}</div></div>`);
      }
    }
    return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Бланки — ${escapeHtml(quizName)}</title><style>
      @page{size:A4 landscape;margin:0}*{box-sizing:border-box}body{font-family:Arial,sans-serif;margin:0;color:#172033}.a4{width:297mm;height:210mm;display:flex;flex-direction:row;page-break-after:always;break-after:page}.a4:last-child{page-break-after:auto;break-after:auto}.half{width:148.5mm;height:210mm;min-width:148.5mm;padding:4mm 5mm 3mm;border-right:1px dashed #9aa4b2;overflow:hidden}.sheet{height:100%;display:flex;flex-direction:column;gap:1.6mm}.sheet-title-box{border:1.3px solid #263449;border-radius:1.5mm;padding:1.5mm 2.5mm;background:#f3f6fa}.sheet-title-box h1{font-size:12pt;line-height:1.05;margin:.6mm 0 0;font-weight:800}.sheet-label{display:block;font-size:6pt;font-weight:800;letter-spacing:.1em;color:#536174}.sheet-team-box{display:flex;align-items:center;gap:3mm;padding:1mm 2mm;border:1px solid #65748a;border-radius:1mm}.sheet-team-box .sheet-label{flex:0 0 auto}.team-line{height:5mm;flex:1;border-bottom:1px solid #a4adba}.paper-rounds{display:flex;flex-direction:column;gap:1.5mm;min-height:0}.paper-round-section{border:1px solid #8a96a7;border-radius:1.3mm;padding:1.2mm 1.5mm;break-inside:avoid}.paper-round-heading{display:flex;justify-content:space-between;align-items:center;gap:1mm;border-bottom:1px solid #d2d8e0;padding-bottom:.7mm;margin-bottom:.7mm}.paper-round-heading .sheet-label{font-size:7pt;color:#172033;letter-spacing:0;font-weight:900}.paper-round-heading small{font-size:6pt;color:#667085}.paper-group-label{display:block;font-size:6pt;font-weight:800;color:#536174;margin-top:.4mm}.paper-round-instructions{font-size:6.5pt;line-height:1.1;margin:0 0 .8mm;color:#2b3648;font-weight:600}.paper-questions{display:grid;grid-template-columns:1fr 1fr;gap:.8mm 1mm;align-content:start}.paper-questions-three-plus-one{grid-template-columns:1fr 1fr 1fr}.paper-q{min-width:0;display:flex;align-items:stretch;padding:.8mm;border:1px solid #a4adba;border-radius:1mm;break-inside:avoid;background:#fff}.paper-q-main{display:flex;align-items:stretch;gap:1mm;width:100%;min-width:0}.paper-q-head{display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:.5mm;width:100%;min-width:0}.paper-q-num{display:block;width:auto;height:auto;padding:0;background:transparent;color:#172033;font-size:7.5pt;font-weight:800;border-radius:0}.paper-q-content{flex:1;min-width:0;display:flex;flex-direction:column;gap:.5mm}.paper-question-instruction{font-size:6.5pt;line-height:1.08;color:#2b3648;font-weight:600;margin-top:.2mm}.paper-question-text{font-size:7.6pt;font-weight:700;color:#0f172a;line-height:1.12;overflow-wrap:anywhere;margin-bottom:.3mm}.paper-three-plus-one-section .paper-question-text{font-size:6.9pt}.paper-choice span:last-child{overflow-wrap:anywhere;min-width:0}.paper-choice-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.3mm 1mm;min-width:0}.paper-choice{display:flex;align-items:flex-start;gap:.7mm;font-size:7.5pt;line-height:1.12;color:#0f172a;min-width:0}.paper-choice-letter{flex:0 0 3.2mm;font-weight:900;font-size:7.6pt}.paper-true-false{display:grid;grid-template-columns:1fr 1fr;gap:.7mm}.paper-true-false .paper-choice{align-items:center;justify-content:flex-start;gap:2.2mm;padding:.6mm 1mm;font-weight:700;border:1px solid #c4ccd6;border-radius:.7mm}.paper-check{flex:0 0 3.8mm;width:3.8mm;height:3.8mm;min-width:3.8mm;border:1.2px solid #263449;border-radius:.4mm;display:inline-flex;align-items:center;justify-content:center;font-weight:900;font-size:7pt;line-height:1}.paper-answer-line{display:flex;align-items:center;gap:1mm;margin-top:.4mm}.paper-answer-label{font-size:6.5pt;font-weight:900;text-transform:uppercase}.paper-answer-box{height:4mm;flex:1;min-width:5mm;border:1px solid #526174;border-radius:.5mm}.paper-stake-column{display:flex;flex-direction:column;align-items:center;gap:.4mm;margin-top:.5mm}.paper-stake-label{font-size:6pt;font-weight:900}.paper-stake-column .paper-check{width:3.5mm;height:3.5mm}.paper-q:nth-child(4n+1),.paper-q:nth-child(4n+2){background:#fbfcfe}.paper-three-plus-one-section .paper-round-instructions{display:block}.paper-three-plus-one-section .paper-choice-list{grid-template-columns:1fr}.paper-round-section:has(.paper-q:nth-child(n+7)){padding:.6mm .8mm}.paper-round-section:has(.paper-q:nth-child(n+7)) .paper-q{padding:.45mm}.paper-round-section:has(.paper-q:nth-child(n+7)) .paper-choice{font-size:6.3pt;line-height:1.02}.paper-round-section:has(.paper-q:nth-child(n+7)) .paper-question-instruction{font-size:5.6pt}.paper-round-section:has(.paper-q:nth-child(n+7)) .paper-answer-box{height:3mm}.paper-round-section:has(.paper-q:nth-child(n+10)) .paper-q{padding:.3mm}.paper-round-section:has(.paper-q:nth-child(n+10)) .paper-choice{font-size:5.6pt}.paper-round-section:has(.paper-q:nth-child(n+10)) .paper-answer-box{height:2.5mm}.paper-sheet-dense .paper-round-section{padding:.6mm .8mm}.paper-sheet-dense .paper-q{padding:.45mm}.paper-sheet-dense .paper-choice{font-size:6.3pt;line-height:1.02}.paper-sheet-dense .paper-question-instruction{font-size:5.6pt}.paper-sheet-dense .paper-answer-box{height:3mm}.paper-sheet-dense-xl .paper-q{padding:.3mm}.paper-sheet-dense-xl .paper-choice{font-size:5.6pt}.paper-sheet-dense-xl .paper-answer-box{height:2.5mm}@media print{.a4{page-break-after:always;break-after:page}}
    
/* v1.1.5: apply role-specific line-height to actual projector captions and controls. */
.projector.theme-active .projector-content p,
.projector.theme-active .projector-content .round-label,
.projector.theme-active .projector-content .round-intro-extra,
.projector.theme-active .projector-content .finish-hint,
.projector.theme-active .projector-content .presentation-kicker,
.projector.theme-active .projector-content .presentation-meta,
.projector.theme-active .projector-content .round-info-card span,
.projector.theme-active .projector-content .paper-answer-mode {
  line-height: var(--quiz-theme-line-height-meta, var(--quiz-theme-line-height, 1.2));
}
.projector.theme-active .projector-content button,
.projector.theme-active .projector-content .instructions {
  line-height: var(--quiz-theme-line-height-ui, var(--quiz-theme-line-height, 1.2));
}
.projector.theme-active .projector-content .answer,
.projector.theme-active .projector-content .projector-answers,
.projector.theme-active .projector-content .intermediate-table {
  line-height: var(--quiz-theme-line-height-answer, var(--quiz-theme-line-height, 1.2));
}

</style></head><body>${forms.join('')}</body></html>`;
  }

  async function printPaperBlanks() {
    const html = paperDocumentHtml();
    const tauriInvoke = (window as any).__TAURI__?.core?.invoke as ((command: string, args?: Record<string, unknown>) => Promise<unknown>) | undefined;
    if (tauriInvoke) {
      try {
        await tauriInvoke("open_print_window", { html });
        error = "";
        resultMessage = "В окне печати выберите «Сохранить как PDF», чтобы сохранить бланки в PDF.";
      } catch (cause) {
        error = `Не удалось открыть окно печати: ${cause instanceof Error ? cause.message : String(cause)}`;
      }
      return;
    }
    const win = window.open("", "paper-blanks", "popup=yes,width=1000,height=900");
    if (!win) { error = "Браузер заблокировал окно бланков. Разрешите всплывающие окна для сайта и повторите попытку."; return; }
    paperBlanksWindow = win;
    win.document.open(); win.document.write(html); win.document.close(); win.focus();
    resultMessage = "В диалоге печати выберите «Сохранить как PDF», чтобы сохранить бланки в PDF.";
    setTimeout(() => win.print(), 300);
  }

  // Same text as paperSectionHtml: the Word form must carry the same instructions as the printable PDF form.
  function paperSectionInstructions(block: any): string {
    if (block?.three_plus_one) {
      return String(block?.intro_text ?? '').trim() || 'В этом туре вопросы объединены в тематические блоки по 3. За каждый правильный ответ начисляются обычные баллы. Если в одном блоке все 3 ответа правильные, добавляется бонус в размере стоимости одного вопроса. Ошибка не отнимает уже заработанные баллы.';
    }
    return block?.blitz ? 'При желании отметьте ×2 в отдельной графе. Правильный ответ удваивает баллы, ошибка со ставкой снимает стоимость вопроса.' : '';
  }

  function paperDocxForms(): PaperDocxForm[] {
    const rounds = paperRoundKeys.length ? paperRoundKeys : paperRoundKeysFromQuestions();
    const forms: PaperDocxForm[] = [];
    for (const key of rounds) {
      const block = key === '__main__' ? null : (quizBlocks.find((b) => b.id === key) ?? null);
      const name = key === '__main__' ? 'Основной тур' : displayBlockName(block);
      // One round is one form, exactly like the printable version.
      const sections = paperRoundSections(name, paperQuestionsFor(key), block).map((section: any): PaperDocxSection => {
        const group = block?.three_plus_one ? block?.three_plus_one_groups?.find((item: any) => item.id === section.qs[0]?.three_plus_one_group_id) : null;
        return {
          name: section.name,
          groupName: block?.three_plus_one ? (group?.name ?? `Блок ${section.groupNumber}`) : null,
          instructions: paperSectionInstructions(block),
          columns: block?.three_plus_one ? 3 : 2,
          questions: section.qs.map((q: Question, i: number): PaperDocxQuestion => {
            const choice = q.ty === QuestionType.Single || q.ty === QuestionType.Multiple;
            return {
              number: section.startNumber + i,
              kind: choice ? "choice" : q.ty === QuestionType.TrueFalse ? "truefalse" : q.ty === QuestionType.Typer ? "text" : "other",
              options: choice ? q.answers.map((answer) => answer.value) : [],
              instruction: choice ? "Впишите букву(ы) правильного ответа"
                : q.ty === QuestionType.Typer ? "Ответ пишется вручную игроком"
                : q.ty === QuestionType.TrueFalse ? "Отметьте правильный вариант" : "Впишите ответ",
              blitz: !!block?.blitz
            };
          })
        };
      });
      forms.push({ sections });
    }
    if (!forms.length) forms.push({ sections: [] });
    return forms;
  }

  async function savePaperBlanksWord() {
    try {
      const folder = await pickQuizFolder();
      if (!folder) return;
      const safe = (quizName || "Викторина").replace(/[<>:"/\\|?*]/g, "_");
      const { buildPaperBlanksDocx, DOCX_MIME } = await import("$lib/utils/paperDocx");
      // Every landscape page carries two identical forms, so one page serves two teams.
      const bytes = buildPaperBlanksDocx({ quizName, forms: paperDocxForms(), copiesPerForm: Math.max(1, Math.ceil(teams.length / 2)) });
      await saveLocalFile(new Blob([bytes as BlobPart], { type: DOCX_MIME }), folder, `${safe} — бланки.docx`);
      error = "";
      resultMessage = "Бланки сохранены в формате Word (.docx).";
    } catch (e) {
      error = e instanceof Error ? e.message : "Не удалось сохранить бланки.";
    }
  }

  function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (char) => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[char] ?? char));
  }

  function recordAnalytics() {
    if (analyticsRecorded || !analyticsGameId || !analyticsStartedAt || !teams.length) return;
    const finishedAt = Date.now();
    const sorted = teams.map((team, index) => ({ name: team.name, score: Number(team.score) || 0, index }))
      .sort((a, b) => b.score - a.score || a.index - b.index);
    const rounds = roundScoreSnapshots.map((snapshot, roundIndex) => {
      const previous = roundIndex > 0 ? roundScoreSnapshots[roundIndex - 1].scores : [];
      return { name: snapshot.name, scores: teams.map((_, i) => Math.max(0, (snapshot.scores?.[i] ?? 0) - (previous[i] ?? 0))) };
    });
    const analyticsMode: AnalyticsMode = mode === "paper" ? "paper" : "teams";
    saveAnalyticsGame({
      id: analyticsGameId, gameType: "quiz", quizName: quizName || "Без названия", mode: analyticsMode,
      startedAt: analyticsStartedAt, finishedAt, durationSec: Math.max(0, Math.round((finishedAt - analyticsStartedAt) / 1000)),
      questionCount: questions.length, roundCount: rounds.length, participantCount: sorted.length,
      totalPoints: sorted.reduce((sum, item) => sum + item.score, 0), winner: sorted[0]?.name ?? "",
      participants: sorted.map((item, i) => ({ name: item.name, score: item.score, place: i + 1 })), rounds
    });
    analyticsRecorded = true;
  }

  function startGame() {
    concertDoneIds = [];
    concertPayload = null;
    concertResume = null;
    lastRoundBlockId = null;
    if (questions.length === 0) {
      error = "Сначала загрузите викторину.";
      return;
    }
    if (teams.some((team) => team.name.trim().length === 0)) {
      error = "У каждой команды должно быть название.";
      return;
    }
    error = "";
    // Экран проектора должен быть открыт для любого из режимов командной игры.
    // Вызов из обработчика нажатия также сохраняет разрешение браузера на popup.
    const isTauriDesktop = !!(window as any).__TAURI__?.core?.invoke;
    // Native open command focuses an existing projector and recreates it if the user closed it.
    if (isTauriDesktop) openProjector();
    else if (!projectorWindow || projectorWindow.closed) openProjector();
    analyticsStartedAt = Date.now();
    analyticsGameId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    analyticsRecorded = false;
    clearPaperCheckpoint();
    teams = teams.map((team) => ({ ...team, score: 0 }));
    questionIndex = nextPlayableIndexForMode(0);
    selectedTeam = null;
    attemptedTeams = [];
    firstStopped = false;
    firstAnswerResult = null;
    answered = false;
    resultMessage = "";
    showCorrectAnswer = false;
    attemptedTeams = [];
    threePlusOneCorrect = {};
    timeExpired = false;
    roundBreak = false;
    roundIntroActive = false;
    roundIntroName = "";
    roundIntroText = "";
    roundName = "";
    roundAnswers = [];
    roundShowAnswers = false;
    roundExpressRepeatActive = false;
    roundNumber = 0;
    roundRevealItems = [];
    roundRevealIndex = 0;
    roundAnswerRevealed = false;
    skipped = false;
    showCorrectAnswer = false;
    running = true;
    gamePaused = false;
    pausedTimerRemaining = 0;
    firstStopped = false;
    firstAnswerResult = null;
    tourStartScores = teams.map(() => 0);
    roundScoreSnapshots = [];
    showProjectorFinalTable = false;
    standardTeamOrder = [];
    presentationActive = true;
    presentationSlide = 1;
    if (mode === "paper") paperShowIntermediateResults = false;
    setTimeout(() => broadcast(true), 0);
  }

  function toggleGamePause() {
    if (!running || projector || presentationActive) return;
    if (gamePaused) {
      gamePaused = false;
      if (mode === "paper") {
        resumePaperTimer();
      } else if (pauseHadRunningTimer && pausedTimerRemaining > 0 && !answered && !firstStopped) {
        startTimer(pausedTimerRemaining);
      }
      pauseHadRunningTimer = false;
      resultMessage = "Игра продолжена.";
      broadcast(true);
      return;
    }
    gamePaused = true;
    pauseHadRunningTimer = timer !== null;
    pausedTimerRemaining = remaining;
    stopTimer();
    if (mode === "paper") stopPaperTimer();
    resultMessage = "Игра поставлена на паузу.";
    broadcast(true);
  }

  function resumePaperTimer() {
    if (gamePaused || mode !== "paper") return;
    if (paperPhase !== "answering" && paperPhase !== "submitting" && paperPhase !== "grading") return;
    // The timer does not run while the question video is on; it starts when the video has ended (handleQuestionMediaEnded).
    if (paperPhase === "answering" && paperVideoWaiting) return;
    stopPaperTimer();
    paperTimer = setInterval(() => {
      if (gamePaused) return;
      paperRemaining -= 1;
      if (paperPhase === "answering" && paperRemaining <= 0) advancePaperQuestionOrSubmit();
      else if (paperPhase === "submitting" && paperRemaining <= 0) { paperRemaining = 0; paperSubmissionLocked = true; stopPaperTimer(); onPaperSubmissionClosed(); }
      else if (paperPhase === "grading" && paperRemaining <= 0) { paperRemaining = 0; stopPaperTimer(); }
    }, 1000);
  }

  // The game is ended early while sheets are being counted: after the count come the final results
  let endingEarly = false;
  async function finishGame() {
    if (!running) return;
    const confirmed = await confirmDialog("Завершить игру?", "Вы точно хотите закончить игру? Будут показаны итоги на текущий момент.");
    if (!confirmed) return;
    if (mode === "paper") {
      // sheets of a tour that has not started yet do not exist
      const played = paperRoundKeys.slice(0, paperRoundIndex + (paperPhase === "briefing" ? 0 : 1));
      const queue = played.filter((key) => !paperRoundScored[key]);
      if (queue.length && await confirmDialog("Посчитать очки по бланкам?", "Есть непроверенные бланки. Если отказаться, будут показаны очки по последний подсчёт.")) {
        endingEarly = true;
        if (paperPhase !== "grading") {
          stopPaperTimer();
          paperGradingQueue = queue;
          paperGradeQueueIndex = 0;
          paperGradeRoundKey = queue[0];
          initPaperGradingBook(queue);
          paperPhase = "grading";
          setTimeout(() => broadcast(true), 0);
        }
        return;
      }
    }
    completeGame();
  }
  function completeGame() {
    endingEarly = false;
    showProjectorFinalTable = true; // the early results are shown whatever the settings of the game are
    stopTimer();
    if (mode === "paper") paperFinished = true;
    stopPaperTimer();
    stopTransfer();
    if (mode !== "paper" && currentQuestion) {
      const currentRoundName = currentQuestion.block_id ? displayBlockName(quizBlocks.find((b) => b.id === currentQuestion.block_id) ?? null) : "Основной тур";
      if (!roundScoreSnapshots.some((snapshot) => snapshot.name === currentRoundName && snapshot.scores.length === teams.length)) {
        roundScoreSnapshots = [...roundScoreSnapshots, { name: currentRoundName, scores: teams.map((team) => team.score) }];
      }
    }
    selectedTeam = null;
    answered = true;
    skipped = false;
    roundBreak = false;
    forceFinished = true;
    resultMessage = "Игра завершена ведущим";
    showCorrectAnswer = false;
    questionIndex = questions.length;
    clearPaperCheckpoint();
    setTimeout(() => broadcast(true), 0);
  }

  function markTeam(teamIndex: number, correct: boolean) {
    if (mode !== "standard" || selectedTeam !== teamIndex || answered || gamePaused || questionVideoWaiting) return;
    mark(correct);
  }

  function nextStandardTeam() {
    if (mode !== "standard" || answered || selectedTeam === null || gamePaused || questionVideoWaiting) return;
    if (!attemptedTeams.includes(selectedTeam)) return;
    const next = nextStandardAvailableTeam();
    if (next !== null) {
      selectedTeam = next;
      resultMessage = `Теперь отвечает «${teams[next].name}»`;
      return;
    }
    answered = true;
    selectedTeam = null;
    skipped = false;
    const revealKey = currentQuestion?.block_id ?? "__main__";
    const revealOn = operatorRevealResults && !!operatorRevealRounds[revealKey];
    resultMessage = "Все команды ответили на этот вопрос";
    startAnswerReveal(revealOn);
  }

  function mark(correct: boolean) {
    if (selectedTeam === null || answered || !currentQuestion || questionVideoWaiting) return;
    const team = selectedTeam;
    if (attemptedTeams.includes(team)) return;

    const basePoints = Math.max(0, currentQuestionPoints);
    const blitz = isBlitzQuestion(currentQuestion);
    const wager = blitz && !!blitzWagers[`${currentQuestion.id}:${team}`];
    let bonus = 0;
    if (correct && mode === "standard" && isThreePlusOneQuestion(currentQuestion)) {
      const blockId = currentQuestion?.block_id ?? "";
      const blockQuestions = questions.filter((q) => q.block_id === blockId);
      const key = `${blockId}:${team}`;
      const previous = threePlusOneCorrect[key] ?? [];
      const updated = previous.includes(currentQuestion!.id) ? previous : [...previous, currentQuestion!.id];
      threePlusOneCorrect = { ...threePlusOneCorrect, [key]: updated };
      const position = blockQuestions.findIndex((q) => q.id === currentQuestion!.id);
      if (position >= 0 && position % 3 === 2) {
        const trio = blockQuestions.slice(position - 2, position + 1).map((q) => q.id);
        if (trio.every((id) => updated.includes(id))) bonus = basePoints;
      }
    }
    const awarded = correct
      ? (mode === "first" ? Math.round(basePoints * Math.pow(0.5, attemptedTeams.length)) : basePoints + bonus + (blitz && wager ? basePoints : 0))
      : (blitz && wager ? -basePoints : 0);
    teams = teams.map((t, i) => i === team ? { ...t, score: Math.max(0, t.score + awarded) } : t);
    attemptedTeams = [...attemptedTeams, team];
    const revealKey = currentQuestion?.block_id ?? "__main__";
    // В режиме «Кто быстрее» открываем ответ сразу после первого верного ответа,
    // если оператор включил показ правильных ответов для текущего тура.
    const revealNow = mode === "first" && (correct || attemptedTeams.length >= teams.length) && operatorRevealResults && !!operatorRevealRounds[revealKey];
    showCorrectAnswer = false;
    resultMessage = correct ? `Ответ команды «${teams[team]?.name ?? ""}» принят — +${awarded} баллов` : `Ответ команды «${teams[team]?.name ?? ""}» неверный${blitz && wager ? ` · −${basePoints} баллов` : ""}`;
    firstAnswerResult = mode === "first" ? (correct ? "correct" : "wrong") : null;
    stopTimer();

    if (mode === "first") {
      if (correct) {
        answered = true;
        skipped = false;
        selectedTeam = null;
        firstStopped = false;
        // The reveal must not be immediately replaced by the next question: startAnswerReveal waits for the
        // display time (automatic mode) or for the operator.
        startAnswerReveal(revealNow);
      } else {
        selectedTeam = null;
        firstStopped = false;
        if (attemptedTeams.length >= teams.length) {
          answered = true;
          skipped = true;
          resultMessage += " · Все команды ответили неправильно";
          startAnswerReveal(revealNow);
        } else {
          answered = false;
          skipped = false;
          resultMessage += " · Остальные команды могут поднять руку";
        }
      }
      return;
    }

    if (mode === "standard") {
      // The last team ends the question immediately; there is no extra
      // "Следующая команда" button after everyone has answered.
      if (attemptedTeams.length >= teams.length) {
        answered = true;
        skipped = false;
        selectedTeam = null;
        timeExpired = true;
        resultMessage = "Все команды ответили на этот вопрос";
        const revealKey = currentQuestion.block_id ?? "__main__";
        startAnswerReveal(operatorRevealResults && !!operatorRevealRounds[revealKey]);
      } else {
        answered = false;
        skipped = false;
        timeExpired = true;
      }
      return;
    }

    answered = true;
    skipped = false;
    selectedTeam = mode === "first" ? null : selectedTeam;
    if (timeoutAdvance === "auto") scheduleAdvance();
  }

  function previousQuestion() {
    if (!running || questionIndex <= 0 || mode === "paper") return;
    stopTimer();
    stopAdvance();
    stopTransfer();
    roundBreak = false;
    questionIndex -= 1;
    selectedTeam = null;
    attemptedTeams = [];
    answered = false;
    skipped = false;
    timeExpired = false;
    resultMessage = "";
    showCorrectAnswer = false;
    startQuestionTimerWhenReady();
  }

  function skipQuestion() {
    if (!running) return;
    if (mode === "standard" && selectedTeam !== null && !answered) {
      const team = selectedTeam;
      if (!attemptedTeams.includes(team)) attemptedTeams = [...attemptedTeams, team];
      stopTimer();
      const next = nextStandardAvailableTeam();
      if (next !== null) {
        selectedTeam = next;
        skipped = false;
        timeExpired = false;
        resultMessage = `Пропуск команды «${teams[team]?.name ?? ""}» — отвечает «${teams[next].name}»`;
        timeExpired = true;
      } else {
        selectedTeam = null;
        answered = true;
        skipped = true;
        resultMessage = "Все команды ответили или пропустили вопрос";
      }
      return;
    }
    if (answered) {
      nextQuestion();
      return;
    }
    answered = true;
    skipped = true;
    selectedTeam = null;
    resultMessage = "Вопрос пропущен ведущим";
    stopTimer();
    if (timeoutAdvance === "auto") scheduleAdvance();
  }

  function nextQuestion() {
    if (!running) return;
    stopAdvance();
    stopTransfer();
    if (!answered && selectedTeam !== null) return;

    const previousQuestion = currentQuestion;
    let nextIndex = questionIndex + 1;
    if (mode === "first") nextIndex = nextPlayableIndexForMode(nextIndex);

    if (previousQuestion) {
      const previousBlockId = previousQuestion.block_id ?? null;
      const nextBlockId = nextIndex < questions.length ? (questions[nextIndex].block_id ?? null) : null;
      if (nextIndex >= questions.length) {
        const completedRoundName = previousBlockId ? displayBlockName(quizBlocks.find((b) => b.id === previousBlockId) ?? null) : "Основной тур";
        if (!roundScoreSnapshots.some((snapshot) => snapshot.name === completedRoundName && snapshot.scores.length === teams.length)) {
          roundScoreSnapshots = [...roundScoreSnapshots, { name: completedRoundName, scores: teams.map((team) => team.score) }];
        }
      }
      const isEndOfQuiz = nextIndex >= questions.length;
      const isRoundBoundary = previousBlockId !== nextBlockId && (previousBlockId !== null || nextBlockId !== null);
      // The ungrouped main tour has null block IDs on both sides. Without this
      // explicit end-of-quiz condition it skipped the round-break flow entirely,
      // so live modes never reached their end-of-tour correct-answer review.
      if (isRoundBoundary || (isEndOfQuiz && previousBlockId === null)) {
        const block = previousBlockId ? quizBlocks.find((b) => b.id === previousBlockId) : null;
        const completedRoundName = block?.name ?? "Основной тур";
        if (!roundScoreSnapshots.some((snapshot) => snapshot.name === completedRoundName && snapshot.scores.length === teams.length)) {
          roundScoreSnapshots = [...roundScoreSnapshots, { name: completedRoundName, scores: teams.map((team) => team.score) }];
        }
        lastRoundBlockId = previousBlockId;
        roundBreak = true;
        roundName = displayBlockName(block);
        roundAnswers = correctAnswerTextForQuestions(questions, questionIndex, previousBlockId);
        const revealKey = previousBlockId ?? "__main__";
        // In the live modes, the end-of-round answer review is part of the game
        // flow and must not depend on the optional per-question reveal setting.
        // Paper mode keeps its separately configured reveal workflow.
        // Live modes show the correct answer exactly once: right after everybody has answered
        // the question (and only when the operator enabled it for this tour). The end-of-tour
        // review used to repeat every answer a second time, so it is no longer shown here.
        roundShowAnswers = false;
        roundShowIntermediate = operatorIntermediateResults && !!operatorIntermediateRounds[revealKey];
        roundExpressRepeatActive = mode !== "paper" && operatorExpressRepeatEnabled && !!operatorExpressRepeatRounds[revealKey];
        prepareRoundReveal(previousBlockId);
        // Nothing to review: go straight to the intermediate results / end-of-tour slide.
        roundRevealItems = [];
        roundNumber += 1;
        stopTimer();
        return;
      }
    }

    questionIndex = nextIndex;
    selectedTeam = null;
    firstStopped = false;
    firstAnswerResult = null;
    answered = false;
    skipped = false;
    timeExpired = false;
    resultMessage = "";
    showCorrectAnswer = false;
    attemptedTeams = [];
    if (questionIndex < questions.length) startQuestionTimerWhenReady();
    else {
      stopTimer();
      forceFinished = true;
      showProjectorFinalTable = false;
      selectedTeam = null;
      answered = true;
      broadcast(true);
    }
  }

  function continueAfterPaperIntermediate() {
    paperShowIntermediateResults = false;
    if (paperRoundIndex >= paperRoundKeys.length - 1) {
      paperFinished = true;
      forceFinished = true;
      questionIndex = questions.length;
    } else advancePaperRound();
  }

  // ---- v1.7: concert number between tours --------------------------------------------------------------------------
  // "Автоматически": the continuation to the next tour first starts the planned number and is made again when it ends.
  // "По команде оператора": the number is started by the operator's own button; the normal continuation skips it.
  function concertGate(blockId: string | null, resume: () => void): boolean {
    if (projector || concertPayload || !blockId || concertDoneIds.includes(blockId)) return false;
    if (!findConcertBreak(blockId)) return false;
    if ($concertSetup.mode === "auto") { startConcert(blockId, resume); return true; }
    // "По команде оператора": the next tour does not begin until the number has been started
    concertNeededHint = true;
    return true;
  }

  function startConcert(blockId: string, resume: () => void, compact = false) {
    const item = findConcertBreak(blockId);
    if (projector || !item || concertPayload) return;
    concertResume = resume;
    concertCompact = compact;
    concertProgress = null;
    concertNeededHint = false;
    concertPayload = openConcertPayload(item);
    concertPaused = false;
    concertEnded = false;
    concertBlocked = false;
    concertDoneIds = [...concertDoneIds, blockId];
    stopTimer();
    void broadcast();
  }

  function finishConcert() {
    if (!concertPayload) return;
    const resume = concertResume;
    concertResume = null;
    concertPayload = null;
    concertPaused = false;
    concertEnded = false;
    concertBlocked = false;
    concertCompact = false;
    closeConcertUrls();
    void broadcast();
    resume?.();
  }

  function toggleConcertPause() {
    concertPaused = !concertPaused;
    void broadcast();
  }

  /** The planned number after the tour that has just finished (when it has not been shown yet). */
  const roundConcertBreak = $derived.by(() => {
    $concertSetup;
    return lastRoundBlockId && !concertDoneIds.includes(lastRoundBlockId) ? findConcertBreak(lastRoundBlockId) : null;
  });
  const paperConcertBreak = $derived.by(() => {
    $concertSetup;
    return mode === "paper" && !concertDoneIds.includes(paperRoundKey) ? findConcertBreak(paperRoundKey) : null;
  });

  function continueAfterRound() {
    if (concertGate(lastRoundBlockId, continueAfterRound)) return;
    roundBreak = false;
    // The intermediate results (and any other end-of-tour slide) belong to the tour that has just ended. Their flags
    // used to stay set, so the table remained on the projector until the end of the game.
    roundShowIntermediate = false;
    roundShowAnswers = false;
    roundAnswerRevealed = false;
    roundExpressRepeatActive = false;
    roundRevealItems = [];
    roundRevealIndex = 0;
    tourStartScores = teams.map((team) => team.score);
    // In "Кто первый" the rest of the quiz can consist only of blocks that this mode skips: then there is no next
    // question and the game ends. Before 1.4 the index ran past the end and the operator was left with an empty screen.
    const nextPlayableIndex = questionIndex < questions.length - 1 ? nextPlayableIndexForMode(questionIndex + 1) : questions.length;
    if (nextPlayableIndex < questions.length) {
      questionIndex = nextPlayableIndex;
      selectedTeam = null;
      answered = false;
      skipped = false;
      timeExpired = false;
      resultMessage = "";
      showCorrectAnswer = false;
      attemptedTeams = [];
      if (questionIndex < questions.length && !showCurrentRoundIntro()) startQuestionTimerWhenReady();
      // Send the transition immediately so the projector cannot retain the previous round-finished slide.
      void broadcast(true);
    } else {
      questionIndex = questions.length;
      stopTimer();
      forceFinished = true;
      showProjectorFinalTable = false;
      broadcast(true);
    }
  }

  // v1.4: the operator's own button. It closes the intermediate-results window on BOTH screens and lets the game go on
  // with the next tour. It does not depend on the slide queue of the projector: the projector is told to drop the table
  // (and its queued slides) at once, then receives the new state immediately.
  function closeIntermediateResults() {
    if (projector || !running) return;
    const paper = mode === "paper";
    roundShowIntermediate = false;
    paperShowIntermediateResults = false;
    channel?.postMessage({ type: "close-intermediate-results" });
    if (paper) { if (paperPhase === "intermediate") continueAfterPaperIntermediate(); }
    else if (roundBreak) continueAfterRound();
    void broadcast(true);
  }

  function correctAnswerTextForQuestions(list: Question[], index: number, blockId: string | null): string[] {
    const answers: string[] = [];
    let start = index;
    while (start > 0 && (list[start - 1].block_id ?? null) === blockId) start -= 1;
    for (let i = start; i <= index; i += 1) {
      const values = correctAnswerText(list[i]);
      answers.push(`Вопрос ${i + 1}: ${values.length ? values.join(", ") : "ответ не задан"}`);
    }
    return answers;
  }

  async function importQuiz() {
    error = "";
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".quizler";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const data = await loadQuizBlob(file);
        questions = data.questions;
        quizName = data.name;
        quizStartImageUuid = data.start_slide_enabled === false ? null : (data.start_slide_image?.uuid ?? null);
        quizStartText = data.start_slide_enabled === false ? "" : (data.start_slide_text ?? "");
        organizerCommentsEnabled = data.organizer_comments_enabled ?? false;
        organizerComments = data.organizer_comments ?? "";
        quizDataBlocks = data.blocks ?? [];
        quizThemes = data.themes ?? [];
        quizDefaultThemeId = data.default_theme_id ?? null;
      // The author may have fixed how the answer slides are switched (automatically / by the operator).
      if (data.reveal_control === "auto" || data.reveal_control === "operator") setRevealControl(data.reveal_control); else revealControl = null;
        operatorRevealRounds = {};
        operatorIntermediateRounds = {};
        operatorRevealResults = false;
        operatorIntermediateResults = false;
        showRoundResultsAtEnd = true;
        roundScoreSnapshots = [];
        paperGradingRounds = {};
        paperRevealRounds = {};
        paperGradingEnabled = false;
        paperIntermediateEnabled = false;
        paperShowIntermediateResults = false;
        paperIntermediateRounds = {};
        quizNoTourSettings = data.no_block_settings ?? { answer_time: 15000, background_audio: null, answer_audio: null };
        quizGameAudio = data.game_audio ?? null;
        // Cache imported media in IndexedDB so a separate projector window can read the same files.
        const { get: getStore } = await import("svelte/store");
        const { mediaStore: importedMediaStore } = await import("$stores/mediaStore");
        for (const media of getStore(importedMediaStore)) await cacheProjectorMedia(media.uuid, media.blob, media.mime);
        // The music of the questions decides how long such a question lasts
        audioDurationsMs = await measureQuestionAudio(data.questions as any, getStore(importedMediaStore) as any);
        // The picture of the start slide is put where the projector window can read it BEFORE the game starts,
        // so the first slide does not appear without it.
        if (quizStartImageUuid) {
          const { imageStore: importedImageStore } = await import("$stores/imageStore");
          const startImage = getStore(importedImageStore).find((item) => item.uuid === quizStartImageUuid);
          if (startImage) await cacheProjectorMedia(startImage.uuid, startImage.blob, startImage.blob.type || "image/png");
        }
        questionIndex = 0;
        running = false;
        answered = false;
        selectedTeam = null;
        resultMessage = "";
        stopTimer();
      } catch (e) {
        console.error(e);
        // Import failures must be shown in a visible modal, not only as a small inline message.
        // This covers unsupported/newer pack versions, packs for another game type, and damaged files.
        unsupportedPackIsVersion = e instanceof CompatibilityError;
        unsupportedPackMessage = e instanceof Error
          ? e.message
          : "Не удалось открыть файл .quizler. Возможно, файл повреждён или имеет неподдерживаемый формат.";
      }
    };
    input.click();
  }

  function exportCurrentGameScript() {
    if (!quizName || questions.length === 0) {
      error = "Сначала загрузите пак викторины.";
      return;
    }
    const data = {
      name: quizName,
      text: "",
      organizer_comments_enabled: organizerCommentsEnabled,
      organizer_comments: organizerComments,
      max_players: Math.max(2, teams.length),
      phone_game_mode: "classic",
      filtering: "Low",
      show_intermediate_results_at_end: showRoundResultsAtEnd,
      start_slide_enabled: true,
      start_slide_text: "",
      start_slide_image: null,
      animation_preset: "smooth",
      themes: quizThemes,
      default_theme_id: quizDefaultThemeId,
      blocks: quizDataBlocks,
      no_block_settings: quizNoTourSettings,
      questions
    } as any;
    saveHostScriptDoc(data, $imageStore, $mediaStore, {
      mode,
      operatorIntermediateResults,
      operatorIntermediateRounds,
      operatorRevealResults,
      operatorRevealRounds,
      operatorExpressRepeatEnabled,
      operatorExpressRepeatRounds,
      showRoundResultsAtEnd,
      paperSubmissionSeconds,
      paperTimerMode,
      paperAnswerTimeValue,
      paperGradingEnabled: paperIntermediateEnabled,
      paperGradingRounds: paperIntermediateRounds,
      paperGradingTimerEnabled,
      paperGradingMinutes,
      paperShowIntermediateResults,
      paperIntermediateRounds,
      paperRevealRounds,
      paperRepeatEnabled,
      paperRepeatSeconds,
      paperRoundSettings
    });
  }

  function toggleProjectorFinalTable() {
    showProjectorFinalTable = !showProjectorFinalTable;
    void broadcast(true);
  }

  async function goToMainMenu() {
    if (paperRevealAutoTimer) clearTimeout(paperRevealAutoTimer);
    const confirmed = window.confirm("Выйти в главное меню? Текущая локальная игра будет остановлена.");
    if (!confirmed) return;
    stopTimer();
    stopPaperTimer();
    stopAdvance();
    stopTransfer();
    closeProjector();
    appState.setHome();
  }

  function back() {
    stopTimer();
    stopPaperTimer();
    stopAdvance();
    stopTransfer();
    closeProjector();
    appState.setHome();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (projector || !running) return;

    // During the game the number keys select a team (1-9, 0 = team 10).
    if (!answered && (event.key >= "1" && event.key <= "9" || event.key === "0")) {
      const index = event.key === "0" ? 9 : Number(event.key) - 1;
      if (index < teams.length && !(mode === "first" && attemptedTeams.includes(index))) {
        event.preventDefault();
        selectTeam(index);
      }
      return;
    }

    if (event.key.toLowerCase() === "c" && selectedTeam !== null && !answered) {
      event.preventDefault();
      mark(true);
    } else if (event.key.toLowerCase() === "x" && selectedTeam !== null && !answered) {
      event.preventDefault();
      mark(false);
    } else if (event.key.toLowerCase() === "s" && !answered) {
      event.preventDefault();
      answered = true;
      skipped = true;
      selectedTeam = null;
      resultMessage = "Вопрос пропущен ведущим";
      stopTimer();
    } else if (event.key.toLowerCase() === "n" && (answered || selectedTeam === null)) {
      event.preventDefault();
      nextQuestion();
    }
  }

  function correctAnswerText(question: Question | null): string[] {
    if (!question) return [];
    if (question.ty === QuestionType.Single || question.ty === QuestionType.Multiple) {
      return question.answers.filter((a) => a.correct).map((a) => a.value);
    }
    if (question.ty === QuestionType.TrueFalse) return [question.answer ? "Верно" : "Неверно"];
    return question.answers.slice(0, 1);
  }

  function correctAnswerWithLetters(question: Question | null): string[] {
    if (!question) return [];
    if (question.ty === QuestionType.Single || question.ty === QuestionType.Multiple) {
      return question.answers.map((a, i) => ({ a, i })).filter(({ a }) => a.correct).map(({ a, i }) => `${String.fromCharCode(65 + i)} — ${a.value}`);
    }
    if (question.ty === QuestionType.TrueFalse) return [question.answer ? "Верно" : "Неверно"];
    return correctAnswerText(question);
  }

  function paperShouldReveal(key: string): boolean {
    // v1.4: only the tours the operator ticked. A tour that is not ticked has no entry in paperRevealRounds; it used to
    // fall back to the "show correct answers" flag stored in the pack by its author, so the answers appeared in every tour.
    return operatorRevealResults && !!paperRevealRounds[key];
  }

  function answerText(question: Question): string[] {
    if (question.ty === QuestionType.Single || question.ty === QuestionType.Multiple) return question.answers.map((a) => a.value);
    if (question.ty === QuestionType.TrueFalse) return ["Верно", "Неверно"];
    // Do not leak accepted free-text answers onto the projector during the question.
    return [];
  }

  function answerInstruction(question: Question | null): string {
    if (!question) return "";
    if (question.ty === QuestionType.Multiple) return "Выберите несколько вариантов ответа";
    if (question.ty === QuestionType.Typer) return "Введите правильный ответ";
    if (question.ty === QuestionType.TrueFalse) return "Выберите один вариант";
    return "Выберите один правильный ответ";
  }

  const progressiveAnswerElapsed = $derived.by(() => {
    const q = currentQuestion;
    if (!q || q.answer_reveal_mode !== "progressive") return Number.POSITIVE_INFINITY;
    const configuredMs = Math.max(1, questionAudioMs(q) ?? (q.block_id ? (quizBlocks.find((b) => b.id === q.block_id)?.answer_time ?? 15000) : (quizNoTourSettings.answer_time ?? 15000)));
    const activeRemaining = mode === "paper" && paperTimerMode === "question" ? paperRemaining : remaining;
    return Math.max(0, configuredMs + 5000 - activeRemaining * 1000);
  });
  const visibleAnswerFrameCount = $derived.by(() => {
    const q = currentQuestion; const total = q ? answerText(q).length : 0;
    return !q || q.answer_reveal_mode !== "progressive" ? total : Math.min(total, Math.ceil(progressiveAnswerElapsed / 2000));
  });
  const visibleAnswerTextCount = $derived.by(() => {
    const q = currentQuestion; const total = q ? answerText(q).length : 0;
    return !q || q.answer_reveal_mode !== "progressive" ? total : Math.min(total, Math.floor(progressiveAnswerElapsed / 2000));
  });
  const visibleAnswerCount = $derived(visibleAnswerTextCount);

  function dynamicQuestionSize(text: string | null | undefined): string {
    const n = (text ?? "").trim().length;
    if (n <= 60) return "clamp(1.8rem, 3vw, 3rem)";
    if (n <= 120) return "clamp(1.55rem, 2.7vw, 2.55rem)";
    if (n <= 200) return "clamp(1.35rem, 2.35vw, 2.2rem)";
    if (n <= 300) return "clamp(1.2rem, 2vw, 1.9rem)";
    return "clamp(1.05rem, 1.7vw, 1.6rem)";
  }

  function dynamicAnswerSize(text: string | null | undefined): string {
    const n = (text ?? "").trim().length;
    if (n <= 35) return "clamp(1rem, 1.8vw, 1.35rem)";
    if (n <= 70) return "clamp(.95rem, 1.6vw, 1.2rem)";
    if (n <= 120) return "clamp(.88rem, 1.4vw, 1.08rem)";
    if (n <= 180) return "clamp(.8rem, 1.2vw, .98rem)";
    return "clamp(.74rem, 1vw, .9rem)";
  }

  function scoreDensityStyle(rows: number, columns = 1): string {
    const r = Math.max(1, rows);
    const c = Math.max(1, columns);
    // Fewer rows/columns => larger text. More information => progressively denser layout.
    const scale = Math.max(0.72, Math.min(3.2, 10 / Math.sqrt(r * c)));
    const pad = Math.max(0.22, Math.min(0.95, scale * 0.3));
    return `--score-font:${scale.toFixed(2)}rem;--score-pad:${pad.toFixed(2)}rem;--score-rows:${r};--score-cols:${c};`;
  }

  function finalTableRounds(): { name: string; scores: number[] }[] {
    if (mode === "paper" && paperRoundKeys.length > 0) {
      return paperRoundKeys.map((key, roundIndex) => ({
        name: key === "__main__" ? "Без тура" : (displayBlockName(quizBlocks.find((b) => b.id === key) ?? null) ?? `Тур ${roundIndex + 1}`),
        scores: teams.map((_, teamIndex) => paperTeamRoundScore(key, teamIndex))
      }));
    }
    if (roundScoreSnapshots.length === 0) return [{ name: "Без тура", scores: teams.map((team) => team.score) }];
    return roundScoreSnapshots.map((snapshot, roundIndex) => {
      const previous = roundIndex > 0 ? roundScoreSnapshots[roundIndex - 1].scores : [];
      return { name: snapshot.name, scores: snapshot.scores.map((score, teamIndex) => Math.max(0, score - (previous[teamIndex] ?? 0))) };
    });
  }

  function projectorFinalDensityStyle(): string {
    const teamCount = Math.max(1, projectorState?.teams?.length ?? projectorState?.finalScores?.length ?? 1);
    const historyCount = projectorState?.showRoundResultsAtEnd ? (projectorState?.roundScoreSnapshots?.length ?? 0) : 0;
    const effectiveRows = teamCount * (historyCount > 0 ? 1.65 : 1) + (historyCount > 0 ? 2 : 1);
    const columns = Math.max(3, historyCount + 3);
    return scoreDensityStyle(effectiveRows, columns);
  }

  // The music of a question on the projector (the question video is handled by <ProjectorQuestionVideo> alone).
  $effect(() => {
    const audio = projectorAudioElement;
    if (!audio || projectorState?.questionMediaKind !== "audio") return;
    const stopQuestionMedia = !!projectorState?.gamePaused || !!projectorState?.answered || !!projectorState?.timeExpired || !!projectorState?.skipped || !!projectorState?.firstStopped || (projectorState?.mode === "paper" && projectorState?.paperPhase !== "answering" && projectorState?.paperPhase !== "repeat");
    if (stopQuestionMedia) audio.pause();
    else void audio.play().catch(() => {});
  });

  function projectorSlideKey(d: any): string {
    if (d?.gamePaused) return "pause";
    if (d?.presentationActive) return `presentation:${d.presentationSlide ?? 0}`;
    if (d?.mode === "paper" && d?.running && !d?.paperFinished) {
      const phase = d.paperPhase ?? "briefing";
      const phaseDetail = phase === "reveal"
        ? `${d.paperRevealIndex ?? 0}:${!!d.paperAnswerRevealed}`
        : phase === "repeat" ? `${d.questionIndex ?? 0}:${d.questionMediaKind ?? ""}` : "";
      return `paper:${phase}:${d.paperRoundIndex ?? 0}:${phaseDetail}:${!!d.paperShowIntermediateResults}`;
    }
    if (d?.roundBreak) return `round:${d.roundName ?? ""}:${!!d.roundShowIntermediate}:${!!d.roundShowAnswers}:${d.roundRevealIndex ?? 0}:${!!d.roundAnswerRevealed}:${d.roundRevealCount ?? 0}`;
    if (d?.roundIntroActive) return `round-intro:${d.roundIntroName ?? ""}`;
    if (d?.finished || (!d?.running && Number(d?.questionIndex ?? 0) >= Number(d?.questionCount ?? 0))) return `final:${!!d?.showFinalTable}`;
    if (!d?.running) return "menu";
    if (d?.showCorrectAnswer) return `answer:${d.questionIndex ?? 0}:${d.resultMessage ?? ""}`;
    return `question:${d.questionIndex ?? 0}:${d.questionMediaKind ?? ""}:${d.imageUuid ?? ""}:${!!d.questionVideoWaiting}:${!!d.answered}:${!!d.skipped}:${!!d.firstStopped}:${d.visibleAnswerTextCount ?? ""}`;
  }

  let projectorPendingSlideStates: any[] = [];
  let projectorSlideDrainTimer: ReturnType<typeof setTimeout> | null = null;
  let projectorLastReceivedSlideKey = "";
  const PROJECTOR_MIN_SLIDE_MS = 450;

  function applyProjectorState(d: any) {
    if (!projector || !d || d.type !== "state") {
      applyProjectorStateNow(d);
      return;
    }
    lastProjectorSignalAt = Date.now();
    const incomingSeq = Number(d.syncSeq ?? 0);
    const incomingSession = d.syncSessionId ?? null;
    // A new operator session (a restarted game or a reloaded operator page) restarts syncSeq
    // from 1. Sequence numbers are comparable only inside one session; previously every packet
    // of a new game was dropped as "stale" while the projector still remembered a larger number
    // from the previous game, so slides never appeared. Forget queued slides of the old session.
    const queuedTail = projectorPendingSlideStates[projectorPendingSlideStates.length - 1];
    if (incomingSession && queuedTail && queuedTail.syncSessionId !== incomingSession) {
      projectorPendingSlideStates = [];
      projectorLastReceivedSlideKey = "";
    }
    const latestQueuedSeq = Number(projectorPendingSlideStates[projectorPendingSlideStates.length - 1]?.syncSeq ?? -1);
    const currentSeq = Number(projectorState?.syncSeq ?? -1);
    const sameSession = !!incomingSession && projectorState?.syncSessionId === incomingSession;
    const sameQueuedSession = !!incomingSession && projectorPendingSlideStates[projectorPendingSlideStates.length - 1]?.syncSessionId === incomingSession;
    // Ignore stale duplicate snapshots of the same session before they can enter the slide queue.
    // "<=": the same packet arrives through the channel and through localStorage; apply it once.
    if ((sameSession && incomingSeq > 0 && incomingSeq <= currentSeq) || (sameQueuedSession && incomingSeq > 0 && incomingSeq <= latestQueuedSeq)) return;

    const key = projectorSlideKey(d);
    const lastQueued = projectorPendingSlideStates[projectorPendingSlideStates.length - 1];
    if (key === projectorLastReceivedSlideKey) {
      // Timer/theme/media updates for the same slide should refresh that slide,
      // not create another entry in the presentation queue.
      if (lastQueued && projectorSlideKey(lastQueued) === key) {
        projectorPendingSlideStates[projectorPendingSlideStates.length - 1] = d;
      } else if (projectorPendingSlideStates.length === 0) {
        applyProjectorStateNow(d);
      }
      return;
    }

    projectorLastReceivedSlideKey = key;
    if (projectorSlideDrainTimer === null) {
      applyProjectorStateNow(d);
      projectorSlideDrainTimer = setTimeout(drainProjectorSlideQueue, PROJECTOR_MIN_SLIDE_MS);
    } else {
      projectorPendingSlideStates.push(d);
    }
  }

  function drainProjectorSlideQueue() {
    projectorSlideDrainTimer = null;
    if (!projectorPendingSlideStates.length) return;
    const next = projectorPendingSlideStates.shift();
    applyProjectorStateNow(next);
    projectorSlideDrainTimer = setTimeout(drainProjectorSlideQueue, PROJECTOR_MIN_SLIDE_MS);
  }

  function projectorImageUuidsOf(d: any): string[] {
    return [d?.imageUuid, d?.startImageUuid, d?.introImageUuid, d?.currentQuestionRevealImageUuid,
      d?.roundRevealQuestionImageUuid, d?.roundRevealImageUuid,
      d?.paperRevealQuestionImageUuid, d?.paperRevealImageUuid].filter((uuid: unknown): uuid is string => typeof uuid === "string" && uuid.length > 0);
  }

  let lastProjectorMediaRetryAt = 0;
  // Called from the projector heartbeat: an image or media file that was not in the cache yet
  // (or whose retries ran out) is requested again until it arrives, so no slide stays blank.
  function retryMissingProjectorAssets(d: any) {
    for (const uuid of projectorImageUuidsOf(d)) {
      if (!projectorImageUrls[uuid] && !projectorImageUrlsInFlight.has(uuid)) void loadProjectorImage(uuid);
    }
    if (projectorMediaUuid && projectorMediaKind && !projectorMediaUrl && Date.now() - lastProjectorMediaRetryAt > 3000) {
      lastProjectorMediaRetryAt = Date.now();
      void loadProjectorMedia(projectorMediaUuid, projectorMediaKind);
    }
  }

  function applyProjectorStateNow(d: any) {
    if (!d || d.type !== "state") return;
    // Theme payloads are deliberately omitted from frequent timer snapshots.
    // Restore them from the dedicated durable snapshot when a projector window
    // opens late and its first localStorage state packet has no `themes` field.
    const expectedThemeId = d.roundThemeId ?? d.defaultThemeId ?? null;
    const incomingThemesMissing = !Array.isArray(d.themes) || (d.themes.length === 0 && !!expectedThemeId) || (!!expectedThemeId && !d.themes.some((theme: VisualTheme) => theme.id === expectedThemeId));
    if (incomingThemesMissing) {
      let cachedThemes: unknown = Array.isArray(projectorState?.themes) ? projectorState.themes : null;
      if (!Array.isArray(cachedThemes)) {
        try {
          const rawThemes = localStorage.getItem(PROJECTOR_THEMES_KEY);
          if (rawThemes) cachedThemes = JSON.parse(rawThemes);
        } catch { cachedThemes = null; }
      }
      if (Array.isArray(cachedThemes) && cachedThemes.length) d = { ...d, themes: cachedThemes };
      else if (!Array.isArray(d.themes)) d = { ...d, themes: [] };
    } else {
      try { localStorage.setItem(PROJECTOR_THEMES_KEY, JSON.stringify(d.themes)); } catch {}
    }
    if (!Array.isArray(d.teams) || typeof d.running !== "boolean" || typeof d.quizName !== "string") {
      console.warn("Проектор пропустил неполный пакет состояния", { hasTeams: Array.isArray(d.teams), runningType: typeof d.running, quizNameType: typeof d.quizName, syncSeq: d.syncSeq });
      return;
    }
    const incomingSeq = Number(d.syncSeq ?? 0);
    const currentSeq = Number(projectorState?.syncSeq ?? -1);
    const incomingAt = Number(d.syncAt ?? 0);
    const currentAt = Number(projectorState?.syncAt ?? 0);
    const sameSession = Boolean(d.syncSessionId && projectorState?.syncSessionId === d.syncSessionId);
    // Sequence numbers restart for each new game. Compare them only inside the
    // same session; timestamps prevent an old localStorage snapshot from winning
    // after a newer session has already reached the projector.
    if (incomingAt > 0 && currentAt > incomingAt) return;
    if (sameSession && incomingSeq > 0 && currentSeq > incomingSeq) return;
    running = !!d.running;
    quizName = d.quizName ?? "";
    questionIndex = d.questionIndex ?? 0;
    teams = Array.isArray(d.teams) ? d.teams.map((team: any) => ({ name: String(team.name ?? ""), score: Number(team.score) || 0 })) : [];
    remaining = Number(d.remaining) || 0;
    mode = d.mode ?? "standard";
    timeoutAdvance = d.timeoutAdvance ?? "auto";
    timeExpired = !!d.timeExpired;
    roundBreak = !!d.roundBreak;
    roundName = d.roundName ?? "";
    roundAnswers = d.roundAnswers ?? [];
    roundShowAnswers = !!d.roundShowAnswers;
    roundExpressRepeatActive = !!d.roundExpressRepeatActive;
    roundNumber = d.roundNumber ?? 0;
    roundRevealIndex = d.roundRevealIndex ?? 0;
    roundAnswerRevealed = !!d.roundAnswerRevealed;
    roundShowIntermediate = !!d.roundShowIntermediate;
    paperPhase = d.paperPhase ?? "briefing";
    paperIntermediateEnabled = !!d.paperIntermediateEnabled;
    paperShowIntermediateResults = !!d.paperShowIntermediateResults;
    paperRemaining = d.paperRemaining ?? 0;
    paperRevealIndex = d.paperRevealIndex ?? 0;
    paperAnswerRevealed = !!d.paperAnswerRevealed;
    paperRoundIndex = d.paperRoundIndex ?? 0;
    paperFinished = !!d.paperFinished;
    selectedTeam = d.selectedTeam ?? null;
    answered = !!d.answered;
    attemptedTeams = d.attemptedTeams ?? [];
    skipped = !!d.skipped;
    resultMessage = d.resultMessage ?? "";
    showCorrectAnswer = !!d.showCorrectAnswer;
    gamePaused = !!d.gamePaused;
    pausedTimerRemaining = Number(d.pausedTimerRemaining) || 0;
    questionVideoWaiting = !!d.questionVideoWaiting;
    paperVideoWaiting = !!d.paperVideoWaiting;
    presentationActive = !!d.presentationActive;
    presentationSlide = Number(d.presentationSlide) || 1;
    firstAnswerResult = d.firstAnswerResult ?? null;
    firstStopped = !!d.firstStopped;
    showRoundResultsAtEnd = d.showRoundResultsAtEnd ?? true;
    roundScoreSnapshots = d.roundScoreSnapshots ?? [];
    showProjectorFinalTable = !!d.showFinalTable;
    projectorBackgroundAudioUuid = d.backgroundAudioUuid ?? null;
    projectorBackgroundAudioVolume = Number(d.backgroundAudioVolume ?? 1);
    projectorBackgroundAudioActive = !!d.backgroundAudioActive;
    projectorQuestionMediaActive = !!d.questionMediaActive;
    if ((d.imageUuid ?? null) !== projectorImageUuid) {
      // Image URLs are cached for the whole projector session. Revoking the old
      // URL here would leave a stale revoked entry in projectorImageUrls and
      // break when a quiz returns to an image it has already shown.
      projectorImageUuid = d.imageUuid ?? null;
      projectorImageUrl = projectorImageUuid ? (projectorImageUrls[projectorImageUuid] ?? null) : null;
    }
    // The first state packet can arrive before an image finishes caching. Keep
    // retrying from the projector window instead of leaving the slide image-less.
    const imageAssetUuids = projectorImageUuidsOf(d);
    for (const uuid of imageAssetUuids) if (!projectorImageUrls[uuid]) void loadProjectorImage(uuid);
    if (projectorImageUuid && !projectorImageUrl) void loadProjectorImage(projectorImageUuid);
    if (d.questionMediaUuid !== projectorMediaUuid || d.questionMediaKind !== projectorMediaKind) {
      // Do not revoke here: the media element still references the previous
      // URL until Svelte commits the new DOM. Cached URLs are released when
      // the projector window is destroyed.
      projectorMediaUuid = d.questionMediaUuid ?? null;
      projectorMediaUrl = null;
      projectorMediaKind = d.questionMediaKind ?? null;
      projectorMediaBlocked = false;
      projectorQuestionMediaPlaying = false;
      void loadProjectorMedia(projectorMediaUuid, projectorMediaKind);
    }
    projectorState = d;
  }

  function savePaperCheckpoint() {
    if (!paperRestoreReady || projector || mode !== "paper" || !questions.length || !running) return;
    try {
      const payload = {
        version: 1, savedAt: Date.now(), quizName, questions, quizDataBlocks, quizThemes, quizDefaultThemeId, quizNoTourSettings, teams, questionIndex, running, mode, timeoutAdvance, revealControl, paperExcelMode,
        paperPhase, paperRoundIndex, paperRoundKeys, paperRoundKey, paperSubmissionSeconds, paperTimerMode, paperQuestionAdvanceMode, paperAnswerTimeValue, paperGradingMinutes, paperGradingTimerEnabled, paperGradingEnabled, paperGradingRounds, paperIntermediateEnabled, paperShowIntermediateResults, paperIntermediateRounds, paperGradeAfterRound, paperRepeatSeconds, paperRepeatEnabled, paperRevealRounds, paperRoundSettings, paperVideoWaiting, paperRemaining, paperGradeTeam, paperGradeQuestionIndex, paperAnswers, paperScores, paperGraded, paperStoredAnswers, paperStoredScores, paperStoredGraded, paperStoredStakes, paperStakes, paperRoundScored, paperGradingQueue, paperGradeQueueIndex, paperGradeRoundKey, paperRepeatIndex, paperRevealIndex, paperAnswerRevealed, paperTimeExpired, paperSubmissionLocked, paperFinished, forceFinished
      };
      localStorage.setItem(PAPER_CHECKPOINT_KEY, JSON.stringify(payload));
      lastPaperCheckpointAt = Date.now();
    } catch (e) { console.debug("Не удалось сохранить контрольную точку бумажной игры", e); }
  }

  function clearPaperCheckpoint() {
    try { localStorage.removeItem(PAPER_CHECKPOINT_KEY); } catch {}
  }

  function restorePaperCheckpoint() {
    if (projector) return;
    try {
      const raw = localStorage.getItem(PAPER_CHECKPOINT_KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      if (d?.version !== 1 || !Array.isArray(d.questions) || !d.questions.length || d.mode !== "paper") return;
      const ageHours = (Date.now() - Number(d.savedAt ?? 0)) / 3600000;
      if (ageHours > 24 * 7) { clearPaperCheckpoint(); return; }
      if (!window.confirm(`Найдена незавершённая игра с бланками «${d.quizName ?? "Викторина"}». Продолжить с тура «${d.paperRoundKey === "__main__" ? "Основной тур" : "текущий тур"}»?`)) { clearPaperCheckpoint(); return; }
      questions = d.questions; quizName = d.quizName ?? ""; quizDataBlocks = d.quizDataBlocks ?? []; quizThemes = d.quizThemes ?? []; quizDefaultThemeId = d.quizDefaultThemeId ?? null; quizNoTourSettings = d.quizNoTourSettings ?? quizNoTourSettings; teams = d.teams ?? teams; questionIndex = d.questionIndex ?? 0; running = true; mode = "paper"; timeoutAdvance = d.timeoutAdvance ?? "auto"; revealControl = d.revealControl ?? null; paperExcelMode = !!d.paperExcelMode;
      paperPhase = d.paperPhase ?? "briefing";
    paperIntermediateEnabled = !!d.paperIntermediateEnabled; paperShowIntermediateResults = !!d.paperShowIntermediateResults; paperRoundIndex = d.paperRoundIndex ?? 0; paperRoundKeys = d.paperRoundKeys ?? paperRoundKeysFromQuestions(); paperRoundKey = d.paperRoundKey ?? paperRoundKeys[paperRoundIndex] ?? "__main__"; paperSubmissionSeconds = d.paperSubmissionSeconds ?? 30; paperTimerMode = "question"; paperQuestionAdvanceMode = d.paperQuestionAdvanceMode ?? "auto"; paperAnswerTimeValue = d.paperAnswerTimeValue ?? 10; paperGradingMinutes = d.paperGradingMinutes ?? 5; paperGradingTimerEnabled = !!d.paperGradingTimerEnabled; paperGradingEnabled = !!d.paperGradingEnabled; paperGradingRounds = d.paperGradingRounds ?? {}; paperIntermediateRounds = d.paperIntermediateRounds ?? {}; paperGradeAfterRound = d.paperGradeAfterRound ?? 0; paperRepeatSeconds = d.paperRepeatSeconds ?? 4; paperRepeatEnabled = d.paperRepeatEnabled ?? true; paperRevealRounds = d.paperRevealRounds ?? {}; paperRoundSettings = d.paperRoundSettings ?? {}; paperVideoWaiting = !!d.paperVideoWaiting; paperRemaining = d.paperRemaining ?? 0; paperGradeTeam = d.paperGradeTeam ?? 0; paperGradeQuestionIndex = d.paperGradeQuestionIndex ?? 0; paperAnswers = d.paperAnswers ?? {}; paperScores = d.paperScores ?? {}; paperGraded = d.paperGraded ?? {}; paperStoredAnswers = d.paperStoredAnswers ?? {}; paperStoredScores = d.paperStoredScores ?? {}; paperStoredGraded = d.paperStoredGraded ?? {}; paperStoredStakes = d.paperStoredStakes ?? {}; paperStakes = d.paperStakes ?? {}; paperRoundScored = d.paperRoundScored ?? {}; paperGradingQueue = d.paperGradingQueue ?? []; paperGradeQueueIndex = d.paperGradeQueueIndex ?? 0; paperGradeRoundKey = d.paperGradeRoundKey ?? paperRoundKey; paperRepeatIndex = d.paperRepeatIndex ?? 0; paperRevealIndex = d.paperRevealIndex ?? 0; paperAnswerRevealed = !!d.paperAnswerRevealed; paperTimeExpired = !!d.paperTimeExpired; paperSubmissionLocked = !!d.paperSubmissionLocked; paperFinished = !!d.paperFinished; forceFinished = !!d.forceFinished;
      if (paperPhase === "answering") {
        stopPaperTimer();
        paperTimer = setInterval(() => { paperRemaining -= 1; if (paperRemaining <= 0) beginPaperSubmission(); }, 1000);
      } else if (paperPhase === "submitting") {
        stopPaperTimer();
        paperTimer = setInterval(() => { paperRemaining -= 1; if (paperRemaining <= 0) { paperRemaining = 0; paperSubmissionLocked = true; stopPaperTimer(); } }, 1000);
      } else if (paperPhase === "grading" && paperGradingTimerEnabled && paperRemaining > 0) {
        stopPaperTimer();
        paperTimer = setInterval(() => { paperRemaining -= 1; if (paperRemaining <= 0) { paperRemaining = 0; stopPaperTimer(); } }, 1000);
      }
      resultMessage = "Игра восстановлена с сохранённого места.";
    } catch (e) { console.debug("Не удалось восстановить бумажную игру", e); clearPaperCheckpoint(); }
  }

  function unlockProjectorAudio() {
    if (!projector) return;
    // The projector is intentionally silent. Keep its media elements muted;
    // all game audio is produced by the operator window.
    projectorAudioUnlocked = true;
    const elements = [projectorBackgroundAudioElement, projectorPrepMusicElement, projectorPauseMusicElement, projectorAudioElement].filter(Boolean) as HTMLMediaElement[];
    for (const el of elements) {
      try { el.muted = true; void el.play().catch(() => {}); } catch {}
    }
  }

  onMount(() => {
    window.addEventListener("keydown", handleKeydown);
    const resumeAudio = () => { window.dispatchEvent(new CustomEvent("quiz-resume-audio")); if (!running) startPreGameMusic(); };
    const onQuestionMediaEnded = () => handleQuestionMediaEnded();
    window.addEventListener("pointerdown", resumeAudio);
    window.addEventListener("quiz-question-media-ended", onQuestionMediaEnded);
    const params = new URLSearchParams(window.location.search);
    projector = params.get("projector") === "1";
    if (!projector) restorePaperCheckpoint();
    paperRestoreReady = true;
    channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("klark-quizmaster-team-game") : null;
    if (channel && !projector) {
      operatorSyncHeartbeat = setInterval(() => {
        try { channel?.postMessage({ type: "heartbeat", syncSeq: lastPublishedSeq, syncSessionId: projectorSessionId }); } catch {}
      }, 1000);
    }
    if (channel) {
      channel.onmessage = (event) => {
        // v1.7: the projector reports the state of the concert number
        if (!projector && concertPayload) {
          if (event.data?.type === "concert-ended" && event.data.id === concertPayload.id) {
            concertEnded = true;
            if ($concertSetup.mode === "auto") finishConcert();
            return;
          }
          if (event.data?.type === "concert-progress" && event.data.id === concertPayload.id) { concertProgress = { current: Number(event.data.current) || 0, duration: Number(event.data.duration) || 0 }; return; }
          if (event.data?.type === "concert-blocked") { concertBlocked = true; return; }
          if (event.data?.type === "concert-playing") { concertBlocked = false; return; }
        }
        if (event.data?.type === "state-request") {
          // A projector may miss BroadcastChannel/storage updates when a native
          // WebView is backgrounded. Send themes only when the projector explicitly
          // reports that its theme snapshot is missing or does not contain the active ID.
          if (!projector) { forceNextPublish = true; void broadcast(false, event.data?.includeThemes === true); }
          return;
        }
        if (projector && event.data?.type === "heartbeat") {
          // The operator announces the number of its last published state. Ask for a resend only when behind.
          lastProjectorSignalAt = Date.now();
          const behind = !!projectorState && (event.data.syncSessionId !== projectorState.syncSessionId || Number(event.data.syncSeq ?? 0) > Number(projectorState.syncSeq ?? 0));
          if (behind && Date.now() - lastProjectorRequestAt > 1500) {
            lastProjectorRequestAt = Date.now();
            channel?.postMessage({ type: "state-request", includeThemes: false });
          }
          return;
        }
        if (projector && event.data?.type === "close-intermediate-results") {
          // The operator closed the results window: forget queued slides, hide the table now; the state that follows
          // (sent by the operator right away) is applied without waiting for the slide timer.
          projectorPendingSlideStates = [];
          projectorLastReceivedSlideKey = "";
          if (projectorSlideDrainTimer !== null) { clearTimeout(projectorSlideDrainTimer); projectorSlideDrainTimer = null; }
          if (projectorState) projectorState = { ...projectorState, roundShowIntermediate: false, paperShowIntermediateResults: false };
          return;
        }
        if (event.data?.type === "close") {
          if (projector) { try { window.close(); } catch {} }
          return;
        }
        if (!projector && event.data?.type === "projector-video-sound") {
          // The picture started or went on at this position: the sound of the video is played here and joins it.
          videoFallbackAudio = true;
          alignVideoSound(Number(event.data.currentTime) || 0);
          return;
        }
        if (!projector && event.data?.type === "projector-media-blocked") { projectorMediaBlocked = true; return; }
        if (!projector && event.data?.type === "projector-media-playing") { projectorMediaBlocked = false; return; }
        if (event.data?.type === "operator-game-volume") {
          const value = Number(event.data.volume);
          if (Number.isFinite(value)) {
            projectorGlobalVolume = Math.max(0, Math.min(1, value));
            const qv = Number(projectorState?.questionMediaVolume ?? 1);
            const bv = Number(projectorBackgroundAudioVolume ?? 1);
            if (projectorAudioElement) projectorAudioElement.volume = Math.max(0, Math.min(1, qv * projectorGlobalVolume));
            if (projectorBackgroundAudioElement) projectorBackgroundAudioElement.volume = Math.max(0, Math.min(1, bv * projectorGlobalVolume));
          }
          return;
        }
        if (projector && event.data?.type === "projector-audio-unlock") {
          unlockProjectorAudio();
          return;
        }
        if (projector && event.data?.type === "projector-play-media") { unlockProjectorAudio(); tryPlayProjectorMedia(); const bg = projectorBackgroundAudioElement; if (bg) void bg.play().then(()=>{ projectorMediaBlocked=false; }).catch(()=>{}); return; }
        if (!projector && event.data?.type === "question-media-started") {
          projectorVideoStarted = true;
          window.dispatchEvent(new CustomEvent("quiz-question-media-started"));
          return;
        }
        if (!projector && event.data?.type === "question-media-ended") {
          handleQuestionMediaEnded();
          return;
        }
        if (!projector || event.data?.type !== "state") return;
        applyProjectorState(event.data);
      };
    }
    if (!projector) channel?.postMessage({ type: "projector-audio-unlock" });
    const unlockProjectorAudioFromOperator = () => {
      if (!projector) channel?.postMessage({ type: "projector-audio-unlock" });
    };
    window.addEventListener("pointerdown", unlockProjectorAudioFromOperator, { passive: true });
    const onStorage = (event: StorageEvent) => {
      if (!projector) return;
      if (event.key === "klark-quizmaster-team-game-close" && event.newValue) {
        try { window.close(); } catch {}
        setTimeout(() => { try { if (!window.closed) window.location.replace("about:blank"); } catch {} }, 250);
        return;
      }
      if (event.key !== "klark-quizmaster-team-game" || !event.newValue) return;
      lastProjectorStorageSnapshot = event.newValue;
      try { applyProjectorState(JSON.parse(event.newValue)); } catch {}
    };
    window.addEventListener("storage", onStorage);
    let projectorHeartbeat: ReturnType<typeof setInterval> | null = null;
    let projectorStateRequestHeartbeat: ReturnType<typeof setInterval> | null = null;
    let projectorRequestTicks = 0;
    if (projector) {
      const storedVolumeRaw = localStorage.getItem("klark-quizmaster-game-volume");
      const storedVolume = storedVolumeRaw === null || storedVolumeRaw === "" ? NaN : Number(storedVolumeRaw);
      if (Number.isFinite(storedVolume)) projectorGlobalVolume = Math.max(0, Math.min(1, storedVolume));
      // The volume slider lives in the operator window: follow its changes while the game is running.
      window.addEventListener("storage", (event) => {
        if (event.key !== "klark-quizmaster-game-volume" || event.newValue == null) return;
        const next = Number(event.newValue);
        if (!Number.isFinite(next)) return;
        projectorGlobalVolume = Math.max(0, Math.min(1, next));
        const qv = Number(projectorState?.questionMediaVolume ?? 1);
        if (projectorAudioElement) projectorAudioElement.volume = Math.max(0, Math.min(1, (Number.isFinite(qv) ? qv : 1) * projectorGlobalVolume));
      });
      const stored = localStorage.getItem("klark-quizmaster-team-game");
      if (stored) {
        lastProjectorStorageSnapshot = stored;
        try { applyProjectorState(JSON.parse(stored)); } catch (e) { console.warn("Не удалось восстановить состояние проектора", e); }
      }
      // Some Tauri/WebView configurations delay or miss the first BroadcastChannel
      // event. Poll the shared snapshot as a fallback; sequence numbers prevent stale
      // cached packets from rolling the projector back to the title screen.
      projectorHeartbeat = setInterval(() => {
        try {
          if (projectorState) retryMissingProjectorAssets(projectorState);
          const latest = localStorage.getItem("klark-quizmaster-team-game");
          if (latest && latest !== lastProjectorStorageSnapshot) {
            lastProjectorStorageSnapshot = latest;
            applyProjectorState(JSON.parse(latest));
          }
          // Request a fresh packet only while no valid state has arrived. Once
          // synchronized, polling the snapshot is enough and avoids a request
          // -> rebroadcast -> media-cache feedback loop every half second.
          if (!projectorState && ++projectorRequestTicks % 3 === 0) channel?.postMessage({ type: "state-request", includeThemes: true });
        } catch (e) { console.debug("Ожидаем синхронизацию проектора", e); }
      }, 750);
      channel?.postMessage({ type: "state-request", includeThemes: true });
      setTimeout(() => channel?.postMessage({ type: "state-request", includeThemes: true }), 250);
      setTimeout(() => channel?.postMessage({ type: "state-request", includeThemes: true }), 1000);
      // Keep asking for an authoritative snapshot even after the first state
      // arrived. A dropped transition (pause/next question/round result) must
      // not leave the projector frozen until the next timer tick.
      projectorStateRequestHeartbeat = setInterval(() => {
        try {
          const themes = Array.isArray(projectorState?.themes) ? projectorState.themes : [];
          const globalId = projectorState?.defaultThemeId ?? null;
          const roundId = projectorState?.roundThemeId ?? null;
          const activeId = ["question", "question-image", "question-video", "question-music", "answer-commentary", "intro", "phone", "results", "finish"].includes(projectorScreenKind) ? (roundId ?? globalId) : globalId;
          const themeMissing = !!activeId && !themes.some((theme: VisualTheme) => theme.id === activeId);
          const silent = Date.now() - lastProjectorSignalAt > 6000;
          // Do not ask the operator for the whole state while it keeps the projector up to date (heartbeat):
          // every answer is a full serialisation on the operator side and a full re-render here.
          if (themeMissing && Date.now() - lastThemeRequestAt > 4000) {
            lastThemeRequestAt = Date.now();
            channel?.postMessage({ type: "state-request", includeThemes: true });
          } else if (silent && Date.now() - lastProjectorRequestAt > 4000) {
            lastProjectorRequestAt = Date.now();
            channel?.postMessage({ type: "state-request", includeThemes: false });
          }
        } catch {}
      }, 2000);
    }
    return () => {
      try { paperBlanksWindow?.close(); } catch {}
      paperBlanksWindow = null;
      window.removeEventListener("keydown", handleKeydown);
      window.removeEventListener("pointerdown", resumeAudio);
      window.removeEventListener("quiz-question-media-ended", onQuestionMediaEnded);
      stopTimer();
      stopPaperTimer();
      stopAdvance();
      stopTransfer();
      if (projectorHeartbeat !== null) clearInterval(projectorHeartbeat);
      if (projectorStateRequestHeartbeat !== null) clearInterval(projectorStateRequestHeartbeat);
      if (operatorSyncHeartbeat !== null) clearInterval(operatorSyncHeartbeat);
      if (projectorFinishTimer !== null) clearTimeout(projectorFinishTimer);
      if (projectorWindowWatch !== null) clearInterval(projectorWindowWatch);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pointerdown", unlockProjectorAudioFromOperator);

      if (!projector) {
        for (const objectUrl of projectorMediaObjectUrls.values()) URL.revokeObjectURL(objectUrl);
        projectorMediaObjectUrls.clear();
      }
      if (projector) {
        for (const objectUrl of Object.values(projectorRevealMediaUrls)) URL.revokeObjectURL(objectUrl);
        projectorRevealMediaUrls = {};
        projectorRevealMediaLoading.clear();
      }
      for (const objectUrl of Object.values(projectorImageUrls)) { try { URL.revokeObjectURL(objectUrl); } catch {} }
      projectorImageUrls = {};
      try { channel?.close(); } catch {}
    };
  });

  let lastProjectorStorageSnapshot = "";
  let projectorMediaUrl = $state<string | null>(null);
  let projectorImageUuid = $state<string | null>(null);
  let projectorImageUrl = $state<string | null>(null);
  let projectorImageUrls = $state<Record<string, string>>({});
  const projectorImageUrlsInFlight = new Set<string>();
  let projectorMediaKind = $state<"audio" | "video" | null>(null);
  let projectorAudioElement = $state<HTMLAudioElement | null>(null);
  let projectorMediaUuid = $state<string | null | undefined>(undefined);
  let projectorMediaBlocked = $state(false);
  let projectorBackgroundAudioUuid = $state<string | null>(null);
  let projectorBackgroundAudioVolume = $state(1);
  let projectorBackgroundAudioActive = $state(false);
  let projectorQuestionMediaActive = $state(false);
  let projectorQuestionMediaPlaying = $state(false);
  let projectorQuestionFadeTimer: ReturnType<typeof setInterval> | null = null;
  let projectorQuestionFadeKey = $state<string | null>(null);
  let projectorBackgroundAudioUrl = $state<string | null>(null);
  let projectorBackgroundAudioElement = $state<HTMLAudioElement | null>(null);
  let projectorFinishTimer: ReturnType<typeof setTimeout> | null = null;
  $effect(() => {
    if (!projector || !projectorBackgroundAudioUuid) { projectorBackgroundAudioUrl = null; return; }
    let cancelled = false;
    void getCachedProjectorMedia(projectorBackgroundAudioUuid).then((blob) => {
      if (cancelled) return;
      if (projectorBackgroundAudioUrl) { try { URL.revokeObjectURL(projectorBackgroundAudioUrl); } catch {} }
      projectorBackgroundAudioUrl = blob ? URL.createObjectURL(blob) : null;
    });
    return () => { cancelled = true; };
  });
  $effect(() => {
    const el = projectorBackgroundAudioElement;
    if (!el) return;
    el.volume = Math.max(0, Math.min(1, projectorBackgroundAudioVolume * projectorGlobalVolume));
    if (projectorState?.gamePaused || projectorQuestionMediaPlaying || !projectorBackgroundAudioActive) el.pause();
    else if (!projectorAudioUnlocked) { el.muted = true; void el.play().catch(() => {}); }
    else { el.muted = true; void el.play().catch(() => { projectorMediaBlocked = true; try { channel?.postMessage({ type: "projector-media-blocked" }); } catch {} }); }
  });

  $effect(() => {
    const el = projectorPrepMusicElement;
    if (!el) return;
    el.volume = 0.55 * projectorGlobalVolume;
    el.muted = true;
    if (!projectorState?.running && !projectorState?.finished) void el.play().catch(() => {}); else el.pause();
  });

  // Музыка паузы: отдельная мелодия, всегда 50% громкости.
  // Она звучит только на проекторе, когда оператор ставит игру на паузу.
  // loop=true означает, что при длинной паузе после окончания трека он
  // автоматически начинается заново. При продолжении игры воспроизведение
  // немедленно останавливается и позиция сбрасывается.
  let projectorPauseMusicElement = $state<HTMLAudioElement | null>(null);
  let pauseMusicWasActive = false;
  $effect(() => {
    const el = projectorPauseMusicElement;
    const active = !!projector && !!projectorState?.gamePaused;
    if (!el) return;
    el.volume = 0.5;
    if (active) {
      if (!pauseMusicWasActive) el.currentTime = 0;
      pauseMusicWasActive = true;
      void el.play().catch(() => {});
    } else {
      pauseMusicWasActive = false;
      el.pause();
      try { el.currentTime = 0; } catch {}
    }
  });

  $effect(() => {
    if (projector) return;
    const snapshot = [
      running, finished, forceFinished, presentationActive, presentationSlide,
      questionIndex, questions.length, currentQuestion?.id, currentQuestion?.text,
      currentQuestion?.image?.uuid, currentQuestion?.audio?.uuid, currentQuestion?.video?.uuid,
      currentQuestion?.reveal_image?.uuid, quizName, remaining, mode, timeoutAdvance,
      timeExpired, roundBreak, roundIntroActive, roundIntroName, roundIntroText,
      roundName, roundAnswers, roundShowAnswers, roundNumber, roundRevealIndex,
      roundRevealItems.length, currentRevealItem?.questionText, currentRevealItem?.answers,
      roundAnswerRevealed, roundShowIntermediate, roundExpressRepeatActive,
      revealImageUrl, currentRoundIntroImageUrl, currentQuestionPoints, selectedTeam,
      answered, attemptedTeams, skipped, firstStopped, firstAnswerResult, imageUrl,
      resultMessage, showCorrectAnswer, teams, gamePaused, pausedTimerRemaining,
      questionVideoWaiting, paperVideoWaiting, paperPhase, paperRoundName, paperRemaining,
      paperRoundIndex, paperRoundKeys.length, paperRevealIndex, paperAnswerRevealed,
      paperFinished, paperShowIntermediateResults, showProjectorFinalTable,
      showRoundResultsAtEnd, roundScoreSnapshots, currentRoundAudioBlock?.theme_id,
      visibleAnswerFrameCount, visibleAnswerTextCount
    ];
    void snapshot;
    broadcast();
  });

  $effect(() => {
    const pausedNow = projectorState?.gamePaused;
    const a = projectorAudioElement;
    if (pausedNow) a?.pause();
    else if (projector && projectorMediaUrl && projectorState?.questionMediaKind === "audio") void a?.play().catch(() => {});
  });

  // Some Chromium builds block autoplay for a media element created after the
  // projector window has opened. Retry playback while the current question
  // explicitly requires media, regardless of the game mode. This makes
  // «По очереди», «Кто первый?» and «По бланкам» use the same media path.
  $effect(() => {
    if (!projector || !projectorMediaUrl || projectorState?.questionMediaKind !== "audio" || projectorState?.gamePaused) return;
    const shouldPlay = projectorState?.mode === "paper"
      ? (projectorState?.paperPhase === "answering" || projectorState?.paperPhase === "repeat")
      : (!projectorState?.answered && !projectorState?.skipped && (Number(projectorState?.remaining ?? 0) > 0 || projectorState?.questionVideoWaiting));
    if (!shouldPlay) return;
    let cancelled = false;
    const retry = () => {
      if (cancelled) return;
      const el = projectorAudioElement;
      if (el && el.paused) {
        void el.play().then(() => notifyProjectorQuestionMediaStarted()).catch(() => { projectorMediaBlocked = true; });
      }
    };
    retry();
    const timer = setInterval(retry, 700);
    return () => { cancelled = true; clearInterval(timer); };
  });

  $effect(() => {
    if (!projector || !projectorMediaUrl || projectorState?.questionMediaKind !== "audio") return;
    if (projectorState?.remaining <= 0 || projectorState?.timeExpired || projectorState?.answered || projectorState?.skipped) {
      projectorAudioElement?.pause();
      projectorQuestionMediaPlaying = false;
    }
  });

  $effect(() => {
    const el = projectorAudioElement;
    const key = projectorMediaUuid ?? null;
    if (!el) return;
    if (key !== projectorQuestionFadeKey) { projectorQuestionFadeKey = key; if (projectorQuestionFadeTimer) clearInterval(projectorQuestionFadeTimer); projectorQuestionFadeTimer = null; }
    const remainingNow = projectorState?.mode === "paper" ? Number(projectorState?.paperRemaining ?? 0) : Number(projectorState?.remaining ?? 0);
    const mediaShouldEnd = (remainingNow <= 0 && projectorState?.paperPhase !== "repeat") || !!projectorState?.answered || !!projectorState?.timeExpired || !!projectorState?.skipped;
    if (mediaShouldEnd && !el.paused) {
      if (projectorQuestionFadeTimer) clearInterval(projectorQuestionFadeTimer);
      const start = el.volume; const started = performance.now();
      projectorQuestionFadeTimer = setInterval(() => {
        const progress = Math.min(1, (performance.now() - started) / 1400);
        el.volume = start * (1 - progress);
        if (progress >= 1) { clearInterval(projectorQuestionFadeTimer!); projectorQuestionFadeTimer = null; el.pause(); el.volume = Number(projectorState?.questionMediaVolume ?? 1) * projectorGlobalVolume; }
      }, 40);
    }
  });

  // A paper-game checkpoint contains the full quiz, themes and answer history.
  // `paperRemaining` changes every second, but persisting that entire payload on
  // every tick blocks the main thread (especially with large quizzes). Save on
  // meaningful game/data changes instead; the saved timer is refreshed at each
  // phase/question transition, while the timer display itself remains live.
  $effect(() => {
    const checkpointDependencies = [
      questions, quizDataBlocks, quizThemes, quizDefaultThemeId, quizNoTourSettings,
      teams, questionIndex, running, mode, timeoutAdvance, revealControl, paperExcelMode, paperPhase, paperRoundIndex,
      paperRoundKeys, paperRoundKey, paperSubmissionSeconds, paperTimerMode,
      paperAnswerTimeValue, paperGradingMinutes, paperGradingTimerEnabled,
      paperGradingEnabled, paperGradingRounds, paperIntermediateEnabled,
      paperShowIntermediateResults, paperIntermediateRounds, paperGradeAfterRound,
      paperRepeatSeconds, paperRepeatEnabled, paperRevealRounds, paperRoundSettings,
      paperGradeTeam, paperGradeQuestionIndex, paperAnswers, paperScores, paperGraded,
      paperStoredAnswers, paperStoredScores, paperStoredGraded, paperStoredStakes,
      paperStakes, paperRoundScored, paperGradingQueue, paperGradeQueueIndex,
      paperGradeRoundKey, paperRepeatIndex, paperRevealIndex, paperAnswerRevealed,
      paperTimeExpired, paperSubmissionLocked, paperFinished, paperVideoWaiting,
      forceFinished
    ];
    void checkpointDependencies;
    untrack(savePaperCheckpoint);
  });

  // Preserve useful timer recovery without rewriting the full quiz checkpoint
  // every second. A small number of timer-only updates are enough for recovery.
  $effect(() => {
    const remainingAtThisTick = paperRemaining;
    if (remainingAtThisTick > 0 && Date.now() - lastPaperCheckpointAt >= 5000) {
      untrack(savePaperCheckpoint);
    }
  });
</script>

{#snippet paperExcelLoader()}
  {#if paperExcelButtonVisible()}
    <section class="paper-excel-load" aria-label="Результаты бланков из таблицы Excel">
      <div class="paper-excel-load-main">
        <button class="btn start" type="button" onclick={startPaperExcelLoad} disabled={paperExcelBusy}>{paperExcelBusy ? "Чтение таблицы…" : "📥 Загрузить результаты бланков"}</button>
        <p class="paper-excel-load-hint"><b>Что это:</b> выберите заполненную судьёй таблицу Excel (.xlsx), скачанную для этой игры. Игра прочитает результаты всех туров до этого момента и покажет результаты. Таблицу можно загрузить и позже, к следующему выбранному туру.</p>
      </div>
      {#if paperExcelError}<p class="paper-excel-error" role="alert">⚠ {paperExcelError}</p>{/if}
      {#if paperExcelPending}
        <div class="paper-excel-confirm" role="alertdialog" aria-label="Подтверждение загрузки таблицы">
          {#if paperExcelPending.marks.emptyCells > 0}<p><b>В таблице {paperExcelPending.marks.emptyCells} пустых ячеек</b> в проверяемых турах — они будут считаться неверными ответами.</p>{/if}
          {#each paperExcelPending.marks.warnings as warning}<p>ℹ {warning}</p>{/each}
          <div class="paper-excel-confirm-buttons">
            <button class="btn" type="button" onclick={() => { paperExcelPending = null; }}>Отмена — вернуться к таблице</button>
            <button class="btn start" type="button" onclick={() => paperExcelPending && applyPaperExcelMarks(paperExcelPending.marks, paperExcelPending.queue)}>Загрузить как есть</button>
          </div>
        </div>
      {/if}
    </section>
  {/if}
{/snippet}

{#if !projector && running && !forceFinished}
  
{/if}

{#if !projector}
  <audio bind:this={operatorBackgroundMusic} class="operator-audio-engine" loop preload="auto"></audio>
  <audio bind:this={operatorGameAudio} class="operator-audio-engine" preload="auto" loop></audio>
  <audio bind:this={operatorQuestionAudio} class="operator-audio-engine" preload="auto" oncanplay={resumeQuestionAudioWhenReady}></audio>
  <video bind:this={operatorQuestionVideo} class="operator-audio-engine" preload="auto" playsinline onloadedmetadata={applyVideoSoundTarget} onended={() => { if (!projectorVideoStarted) handleQuestionMediaEnded(); }}><track kind="captions" /></video>
  <audio bind:this={operatorRevealMedia} class="operator-audio-engine" preload="auto"></audio>
  <audio bind:this={operatorPauseMusic} class="operator-audio-engine" loop preload="auto" src="/media/shagi-v-neizvedannoe-2-8224a9.mp3"></audio>
  <audio bind:this={operatorAlarm} class="operator-audio-engine" preload="auto" src="/media/time.mp3"></audio>
{/if}

{#if projector}
  <audio bind:this={projectorPauseMusicElement} class="projector-pause-music" muted preload="auto" loop src="/media/shagi-v-neizvedannoe-2-8224a9.mp3"></audio>
  {#if projectorBackgroundAudioUrl}
    <audio bind:this={projectorBackgroundAudioElement} class="projector-background-audio" autoplay muted loop src={projectorBackgroundAudioUrl}></audio>
  {/if}
  {#if !projectorState?.running && !projectorState?.finished}<audio bind:this={projectorPrepMusicElement} class="projector-prep-music" autoplay muted loop preload="auto" src="/media/Colorful-Flowers(chosic.com).mp3"></audio>{/if}
{/if}


{#if !projector}<div class="team-version-badge">Klark.QuizMaster <b>v{APP_VERSION}</b></div>{/if}
{#if !projector && running && !concertPayload}
  <div class="teams-screen-btn"><button class="btn" type="button" onclick={showProjectorScreen} title="Если окно экрана проектора закрыто, оно откроется снова. Если уже открыто — просто выйдет на передний план.">🖥 Включить экран</button><ProjectorFullscreenButton /></div>
{/if}

{#if !projector && concertPayload}
  <ConcertOperatorPanel payload={concertPayload} paused={concertPaused} mode={$concertSetup.mode} blocked={concertBlocked} ended={concertEnded} progress={concertProgress} onSeek={(time) => channel?.postMessage({ type: "concert-seek", id: concertPayload?.id, time })} compact={concertCompact} finishLabel={concertCompact ? "⏹ Завершить номер" : undefined} onTogglePause={toggleConcertPause} onFinish={finishConcert} />
{/if}
{#if !projector && !concertPayload && $concertSetup.mode === "manual" && mode === "paper" && (paperPhase === "reveal" || paperPhase === "grading" || paperPhase === "intermediate") && paperConcertBreak}
  <ConcertStartButton floating title={paperConcertBreak.title} onclick={() => startConcert(paperRoundKey, () => {}, true)} />
{/if}
{#if concertNeededHint && !projector && !concertPayload}
  <div class="concert-needed" role="status">🎤 Сначала запустите концертный номер — следующий тур не начнётся без него.<button type="button" onclick={() => (concertNeededHint = false)} aria-label="Закрыть">✕</button></div>
{/if}

{#if projector}
  <main class="projector" class:paused={!!projectorState?.gamePaused} class:theme-active={!!projectorActiveTheme} style={themeCss(projectorActiveTheme, projectorThemeScreenKind)}>
    <ProjectorQuestionVideo src={projectorMediaKind === "video" ? projectorMediaUrl : null} show={!!projectorState?.running && projectorVideoPrerollActive} paused={!!projectorState?.gamePaused} onplaying={handleProjectorVideoPlaying} onended={notifyProjectorQuestionMediaEnded} onfailed={handleProjectorVideoFailed} question={projectorState?.questionText ?? ""} answers={projectorState?.answers ?? []} showLetters={projectorState?.questionType !== "true-false"} questionSize={dynamicQuestionSize(projectorState?.questionText ?? "")} answerSizes={(projectorState?.answers ?? []).map((answer: string) => dynamicAnswerSize(answer))} />
    {#if projectorActiveScreen?.background_image?.startsWith("data:video/") && (projectorState?.gamePaused || (!projectorOwnImageSlide && !projectorVideoPrerollActive))}<video class="projector-theme-background-video" autoplay muted loop playsinline src={projectorActiveScreen?.background_image ?? ""}><track kind="captions" /></video>{/if}
    {#if projectorActiveScreen?.decorations?.length && (projectorState?.gamePaused || (!projectorOwnImageSlide && !projectorVideoPrerollActive))}<div class="theme-decorations" aria-hidden="true">{#each projectorActiveScreen.decorations as decoration}<img class:float={decoration.animation === "float"} class:drift={decoration.animation === "drift"} class:spin={decoration.animation === "spin"} class:pulse={decoration.animation === "pulse"} class:glow={decoration.animation === "glow"} class:breathe={decoration.animation === "breathe"} class="theme-decoration" use:decorationMotion={{ decoration, timelineMs: screenTimelineMs(projectorActiveScreen) }} src={decoration.src} alt="" style={`left:${decoration.x}%;top:${decoration.y}%;width:${decoration.width}%;height:${decoration.height}%;opacity:${decoration.opacity};transform:translate(-50%,-50%) scaleX(${decoration.flipX ? -1 : 1}) rotate(${decoration.rotation}deg);z-index:${decoration.zIndex};--deco-duration:${decoration.duration_ms ?? 5000}ms;--deco-delay:${decoration.delay_ms ?? 0}ms;--deco-amplitude:${decoration.amplitude ?? 10};--deco-iteration:${decoration.loop === false ? "1" : "infinite"}`} />{/each}</div>{/if}
    {#if projectorState?.concert}
      <ConcertScreen
        payload={projectorState.concert}
        paused={!!projectorState.concert.paused}
        volume={projectorGlobalVolume}
        onended={() => channel?.postMessage({ type: "concert-ended", id: projectorState?.concert?.id })}
        onblocked={() => channel?.postMessage({ type: "concert-blocked" })}
        onplaying={() => channel?.postMessage({ type: "concert-playing" })}
        {channel}
      />
    {/if}
    {#if projectorState?.gamePaused}
      <div class="projector-pause-overlay"><p class="pause-kicker">ИГРА ПРИОСТАНОВЛЕНА</p><h1>ПАУЗА</h1><p>Ожидайте продолжения игры</p></div>
  {/if}
  {#if projectorState?.presentationActive}
      <div class="projector-presentation">
        {#if projectorState.presentationSlide === 1}
          {#if projectorState.startImageUuid && projectorImageUrls[projectorState.startImageUuid]}<div class="presentation-start-bg" style={`background-image:url("${projectorImageUrls[projectorState.startImageUuid]}")`}></div>{/if}
          <p class="presentation-kicker">KLARK.QUIZMASTER</p><h1>{projectorState.quizName}</h1>
          {#if projectorState.startSlideText}<p class="presentation-start-text">{projectorState.startSlideText}</p>{/if}
        {:else}
          <p class="presentation-kicker">ПРАВИЛА ИГРЫ</p><h1>{projectorState.mode === "first" ? "Кто первый?" : projectorState.mode === "standard" ? "По очереди" : "По бланкам"}</h1><ol class="presentation-rules">{#each projectorState.modeRules ?? [] as rule}<li>{rule}</li>{/each}</ol>
        {/if}
      </div>
    {:else if projectorState?.roundIntroActive}
      <div class="projector-content round-intro-screen" style={getProjectorImageUrl(projectorState.introImageUuid, projectorState.introImageUrl) ? `background-image:linear-gradient(rgba(0,0,0,.56),rgba(0,0,0,.42)),url("${getProjectorImageUrl(projectorState.introImageUuid, projectorState.introImageUrl)}");background-size:cover;background-position:center;color:#fff` : ""}><p class="round-label">Новый тур</p><h1>{projectorState.roundIntroName}</h1><div class="round-info-grid round-info-grid-adaptive round-info-grid-3"><div class="round-info-card"><span>Вопросов в туре</span><strong>{projectorState.roundIntroQuestionCount}</strong></div><div class="round-info-card"><span>Время на вопрос</span><strong>{projectorState.roundIntroAnswerTime}</strong></div><div class="round-info-card"><span>За правильный ответ</span><strong>{projectorState.roundIntroPoints} <small>баллов</small></strong></div></div>{#if projectorState.roundIntroThreePlusOne}<div class="round-intro-rules"><p>Особенность «3 + 1»: три вопроса образуют блок. Если все три решены правильно, добавляется бонус +1 стоимости вопроса.</p><div class="three-plus-one-example"><span>1 ✓</span><span>2 ✓</span><span>3 ✓</span><b>→ бонус +1 стоимости вопроса</b></div></div>{/if}{#if projectorState.roundIntroBlitz}<div class="round-intro-rules blitz-intro-rules"><p><b>Особенность «×2»:</b> обычный правильный ответ приносит стандартные баллы. Перед ответом можно выбрать <b>×2</b>.</p><p>✓ Верно с ×2 → двойная стоимость вопроса<br>✕ Ошибка с ×2 → −стоимость вопроса<br>Без ×2 ошибка не отнимает баллы.</p></div>{/if}{#if projectorState.roundIntroText.split("\n").filter((x) => !x.startsWith("Количество вопросов:") && !x.startsWith("Время на обдумывание") && !x.startsWith("За правильный ответ:") && !x.startsWith("Экспресс-повторы")).length}<p class="round-intro-extra">{projectorState.roundIntroText.split("\n").filter((x) => !x.startsWith("Количество вопросов:") && !x.startsWith("Время на обдумывание") && !x.startsWith("За правильный ответ:") && !x.startsWith("Экспресс-повторы")).join(" ")}</p>{/if}</div>
    {:else if projectorState?.roundBreak}
      {#if projectorState.roundExpressRepeatActive}
        <div class:question-image-screen={!!getProjectorImageUrl(projectorState.roundRevealQuestionImageUuid, projectorState.roundRevealQuestionImageUrl)} class="projector-content projector-express-repeat"><p>Экспресс-повтор · {projectorState.roundName}</p><h1>{projectorState.roundRevealIndex + 1} / {projectorState.roundRevealCount}</h1>{#if getProjectorImageUrl(projectorState.roundRevealQuestionImageUuid, projectorState.roundRevealQuestionImageUrl)}<img class="projector-reveal-question-image" src={getProjectorImageUrl(projectorState.roundRevealQuestionImageUuid, projectorState.roundRevealQuestionImageUrl)} alt="Иллюстрация вопроса" />{/if}<h2 class="projector-question-text" class:projector-question-bottom={!!getProjectorImageUrl(projectorState.roundRevealQuestionImageUuid, projectorState.roundRevealQuestionImageUrl)}>{projectorState.roundRevealQuestionText}</h2>{#if projectorState.roundRevealOptions?.length}<div class="projector-answers">{#each projectorState.roundRevealOptions as answer, i}<div class="projector-answer"><span class="projector-answer-letter">{String.fromCharCode(65 + i)}</span><span class="projector-answer-text">{answer}</span></div>{/each}</div>{/if}</div>
      {:else if projectorState.roundBreak && projectorState.roundShowIntermediate && projectorState.roundRevealCount === 0}
        <div class="projector-content">
          <IntermediateResultsTable
            participants={(projectorState.teams ?? []).map((team: any, index: number) => ({ id: String(index), name: team.name, score: Number(team.score) || 0 }))}
            rounds={projectorState.finalTableRounds ?? []}
            participantLabel="Название команды"
            title="Промежуточные результаты"
            subtitle={`После тура «${projectorState.roundName ?? ""}»`}
          />
        </div>
      {:else if !projectorState.roundShowAnswers}
        <div class="round-finished-projector" style={getProjectorImageUrl(projectorState.introImageUuid, projectorState.introImageUrl) ? `background-image:linear-gradient(rgba(0,0,0,.24),rgba(0,0,0,.30)),url("${getProjectorImageUrl(projectorState.introImageUuid, projectorState.introImageUrl)}");background-size:cover;background-position:center;color:#fff` : "background-color:var(--quiz-theme-background);background-image:var(--quiz-theme-background-image,none);background-size:var(--quiz-theme-background-fit,cover);background-position:center;background-repeat:no-repeat;color:var(--quiz-theme-text)"}><div class="round-finished-layout"><p class="round-finished-kicker">ИТОГИ ЭТАПА</p><p class="round-finished-number">ТУР {projectorState.roundNumber}</p><h1 class="round-finished-name">{projectorState.roundName || "Основной тур"}</h1><p class="round-finished-label">ЗАВЕРШЁН</p></div></div>
      {:else}
      <div class:reveal-fullscreen={!!getProjectorImageUrl(projectorState.roundRevealImageUuid, projectorState.roundRevealImageUrl) && projectorState.roundShowAnswers && projectorState.roundAnswerRevealed} class="projector-content"><p>Правильные ответы · {projectorState.roundName}</p><h1>{projectorState.roundRevealIndex + 1} / {projectorState.roundRevealCount}</h1>{#if getProjectorImageUrl(projectorState.roundRevealQuestionImageUuid, projectorState.roundRevealQuestionImageUrl)}<img class="projector-reveal-question-image" src={getProjectorImageUrl(projectorState.roundRevealQuestionImageUuid, projectorState.roundRevealQuestionImageUrl)} alt="Иллюстрация вопроса" />{/if}<h2>{projectorState.roundRevealQuestionText}</h2>{#if projectorState.roundRevealHasOptions}<div class="projector-paper-reveal-options">{#each projectorState.roundRevealOptions ?? [] as answer, i}<div class:correct-answer={projectorState.roundShowAnswers && projectorState.roundAnswerRevealed && (projectorState.roundRevealAnswers ?? []).includes(answer)} class="projector-answer"><span class="projector-answer-letter">{String.fromCharCode(65 + i)}</span><span class="projector-answer-text">{answer}</span></div>{/each}</div>{/if}{#if projectorState.roundShowAnswers && projectorState.roundAnswerRevealed}<div class="projector-revealed">{#if !projectorState.roundRevealHasOptions}<div class="revealed-label">Правильный ответ</div>{#each projectorState.roundRevealAnswers ?? [] as answer}<strong class="reveal-answer-flash">{answer}</strong>{/each}{/if}{#if getProjectorImageUrl(projectorState.roundRevealImageUuid, projectorState.roundRevealImageUrl)}<img class="projector-reveal-full-image" src={getProjectorImageUrl(projectorState.roundRevealImageUuid, projectorState.roundRevealImageUrl)} alt="Изображение правильного ответа" />{/if}{#if projectorState.roundRevealCommentEnabled && projectorState.roundRevealComment}<div class="projector-reveal-comment">{projectorState.roundRevealComment}</div>{/if}{#if projectorState.roundRevealVideoUuid}<video class="projector-reveal-media" autoplay muted volume={projectorGlobalVolume} src={getProjectorRevealMediaUrl(projectorState.roundRevealVideoUuid, "video") ?? ""}><track kind="captions" /></video>{:else if projectorState.roundRevealAudioUuid}<audio class="projector-reveal-media" autoplay muted volume={projectorGlobalVolume} src={getProjectorRevealMediaUrl(projectorState.roundRevealAudioUuid, "audio") ?? ""}></audio>{/if}</div>{:else}<p>Ведущий готовит правильный ответ…</p>{/if}</div>
    {/if}
    {:else if projectorState?.running && projectorState.mode === "paper" && !projectorState.paperFinished}
      {#if projectorState.paperPhase === "briefing"}
        <div class="projector-content"><p>Тур {projectorState.paperRoundIndex + 1} из {projectorState.paperRoundCount}</p><h1>{projectorState.paperRoundName}</h1><div class="round-info-grid round-info-grid-adaptive"><div class="round-info-card"><span>Вопросов в туре</span><strong>{projectorState.paperRoundQuestionCount}</strong></div><div class="round-info-card"><span>Время на вопрос</span><strong>{projectorState.paperRoundAnswerTime}</strong></div><div class="round-info-card"><span>За правильный ответ</span><strong>{projectorState.paperRoundPoints} <small>баллов</small></strong></div><div class="round-info-card"><span>Экспресс-повторы</span><strong class:positive={projectorState.paperRoundExpressRepeat}>{projectorState.paperRoundExpressRepeat ? "Есть" : "Нет"}</strong></div></div>{#if projectorState.paperRoundThreePlusOne}<div class="round-intro-rules"><p>Три вопроса образуют блок. За каждый правильный ответ начисляются обычные баллы. Три правильных ответа в блоке дают бонус +1 стоимости вопроса. Ошибка не отнимает уже заработанные баллы.</p><div class="three-plus-one-example"><span>1 ✓</span><span>2 ✓</span><span>3 ✓</span><b>→ бонус</b></div></div>{:else if projectorState.paperRoundBlitz}<div class="round-intro-rules blitz-intro-rules"><p><b>×2:</b> обычный правильный ответ — стандартные баллы.</p><p>Можно отметить ×2: ✓ верно → двойная стоимость; ✕ ошибка → −стоимость вопроса. Без ×2 ошибка ничего не отнимает.</p></div>{:else}<p>Подготовьте бланки. После начала тура вопросы будут показаны по очереди.</p>{/if}</div>
      {:else if projectorState.paperPhase === "intermediate" && projectorState.paperShowIntermediateResults}
        <div class="projector-content">
          <IntermediateResultsTable
            participants={(projectorState.teams ?? []).map((team: any, index: number) => ({ id: String(index), name: team.name, score: Number(team.score) || 0 }))}
            rounds={(projectorState.finalTableRounds ?? []).slice(0, (projectorState.paperRoundIndex ?? 0) + 1)}
            participantLabel="Название команды"
            title="Промежуточные результаты"
            subtitle={`После тура «${projectorState.paperRoundName ?? ""}»`}
          />
        </div>
      {:else if projectorState.paperPhase === "grading"}
        <div class="projector-content"><p>Тур завершён</p><h1>Идёт подсчёт баллов</h1></div>
      {:else if projectorState.paperPhase === "reveal"}
        <div class:reveal-fullscreen={!!getProjectorImageUrl(projectorState.paperRevealImageUuid, projectorState.paperRevealImageUrl) && projectorState.paperAnswerRevealed} class:question-image-screen={!!getProjectorImageUrl(projectorState.paperRevealQuestionImageUuid, projectorState.paperRevealQuestionImageUrl)} class="projector-content"><p>Правильные ответы · {projectorState.paperRoundName}</p><h1>{projectorState.paperRevealIndex + 1} / {projectorState.roundRevealCount}</h1>{#if getProjectorImageUrl(projectorState.paperRevealQuestionImageUuid, projectorState.paperRevealQuestionImageUrl)}<img class="projector-reveal-question-image" src={getProjectorImageUrl(projectorState.paperRevealQuestionImageUuid, projectorState.paperRevealQuestionImageUrl)} alt="Иллюстрация вопроса" />{/if}<h2 class="projector-question-text" class:projector-question-bottom={!!getProjectorImageUrl(projectorState.paperRevealQuestionImageUuid, projectorState.paperRevealQuestionImageUrl)}>{projectorState.paperRevealQuestionText}</h2><div class="projector-revealed">{#if !(projectorState.paperRevealQuestionType === "true-false" && projectorState.paperAnswerRevealed)}<div class="projector-paper-reveal-options">{#each projectorState.paperRevealOptions ?? [] as answer, i}<div class:correct-answer={projectorState.paperAnswerRevealed && (projectorState.paperRevealAnswers ?? []).includes(answer)} class="projector-answer">{#if projectorState.paperRevealQuestionType !== "true-false"}<span class="projector-answer-letter">{String.fromCharCode(65 + i)}</span>{/if}<span class="projector-answer-text">{answer}</span></div>{/each}</div>{/if}{#if projectorState.paperAnswerRevealed}{#if projectorState.paperRevealQuestionType === "true-false"}<div class="projector-correct tf-answer-only"><strong>{(projectorState.paperRevealAnswers ?? []).join(", ")}</strong></div>{:else if !(projectorState.paperRevealOptions?.length)}<div class="projector-correct">Правильный ответ: <strong>{(projectorState.paperRevealAnswers ?? []).join(", ")}</strong></div>{/if}{#if getProjectorImageUrl(projectorState.paperRevealImageUuid, projectorState.paperRevealImageUrl)}<img class="projector-reveal-full-image" src={getProjectorImageUrl(projectorState.paperRevealImageUuid, projectorState.paperRevealImageUrl)} alt="Изображение правильного ответа" />{#if !(projectorState.paperRevealOptions?.length && projectorState.paperRevealQuestionType !== "true-false")}<strong class="reveal-answer-flash">{(projectorState.paperRevealAnswers ?? []).join(", ")}</strong>{/if}{/if}{#if projectorState.paperRevealCommentEnabled && projectorState.paperRevealComment}<div class="projector-reveal-comment">{projectorState.paperRevealComment}</div>{/if}{#if projectorState.paperRevealVideoUuid}<video class="projector-reveal-media" autoplay muted volume={projectorGlobalVolume} src={getProjectorRevealMediaUrl(projectorState.paperRevealVideoUuid, "video") ?? ""}><track kind="captions" /></video>{:else if projectorState.paperRevealAudioUuid}<audio class="projector-reveal-media" autoplay muted volume={projectorGlobalVolume} src={getProjectorRevealMediaUrl(projectorState.paperRevealAudioUuid, "audio") ?? ""}></audio>{/if}{/if}</div></div>
      {:else if projectorState.paperPhase === "repeat"}
        <div class:question-image-screen={!!projectorImageUrl} class="projector-content"><p>Экспресс-повтор · {projectorState.paperRoundName}</p>{#if projectorImageUrl}<div class="projector-question-bg" style={`background-image:linear-gradient(90deg,rgba(0,0,0,.58),rgba(0,0,0,.24),rgba(0,0,0,.58)),url("${projectorImageUrl}")`}></div>{/if}<h1 class="projector-question-text" class:projector-question-bottom={!!projectorImageUrl} style={`font-size:${dynamicQuestionSize(projectorState.questionText)};--image-question-size:${imageQuestionSize(projectorState.questionText)}`}>{projectorState.questionText}</h1>{#if projectorState.answers?.length}<div class:progressive-answer-grid={projectorState.answerRevealMode === "progressive"} class="projector-answers">{#each projectorState.answers as answer, i}<div class:frame-visible={i < (projectorState.visibleAnswerFrameCount ?? projectorState.answers.length)} class:text-visible={i < (projectorState.visibleAnswerTextCount ?? projectorState.answers.length)} class:answer-placeholder={i >= (projectorState.visibleAnswerTextCount ?? projectorState.answers.length)} class="projector-answer" style={`font-size:${dynamicAnswerSize(answer)}`}>{#if projectorState.questionType !== "true-false"}<span class="projector-answer-letter">{String.fromCharCode(65 + i)}</span>{/if}<span class="projector-answer-text">{i < (projectorState.visibleAnswerTextCount ?? projectorState.answers.length) ? answer : ""}</span></div>{/each}</div>{/if}<p>Вопрос {projectorState.questionDisplayNumber ?? (projectorState.questionIndex + 1)} / {projectorState.questionCount}</p></div>
      {:else}
        {#if projectorState.paperPhase === "submitting" && projectorState.paperSubmissionLocked}
<div class="round-finished-projector" style={getProjectorImageUrl(projectorState.introImageUuid, projectorState.introImageUrl) ? `background-image:linear-gradient(rgba(0,0,0,.24),rgba(0,0,0,.30)),url("${getProjectorImageUrl(projectorState.introImageUuid, projectorState.introImageUrl)}");background-size:cover;background-position:center;color:#fff` : "background-color:var(--quiz-theme-background);background-image:var(--quiz-theme-background-image,none);background-size:var(--quiz-theme-background-fit,cover);background-position:center;background-repeat:no-repeat;color:var(--quiz-theme-text)"}><div class="round-finished-layout"><p class="round-finished-kicker">ИТОГИ ЭТАПА</p><p class="round-finished-number">ТУР {(projectorState.paperRoundIndex ?? 0) + 1}</p><h1 class="round-finished-name">{projectorState.paperRoundName || "Основной тур"}</h1><p class="round-finished-label">ЗАВЕРШЁН</p></div></div>
{:else if projectorState.paperPhase === "submitting"}
<div class="paper-submission-projector" style={getProjectorImageUrl(projectorState.introImageUuid, projectorState.introImageUrl) ? `background-image:linear-gradient(rgba(0,0,0,.48),rgba(0,0,0,.48)),url("${getProjectorImageUrl(projectorState.introImageUuid, projectorState.introImageUrl)}")` : ""}>
            <h1>Сдача бланков</h1>
            <p>Сдайте бланки ведущему или его помощнику</p>
          </div>
        {:else if projectorState.paperVideoWaiting && projectorState.questionMediaKind === "video"}
          <div class="projector-video-stage">{#if !projectorMediaUrl}<div class="projector-video-loading">Загрузка видео…</div>{/if}</div>
        {:else}
          <div class="projector-header" style={`font-size:calc(${projectorImageUrl && projectorMediaKind !== "video" ? imageQuestionSize(projectorState.questionText) : dynamicQuestionSize(projectorState.questionText)} * .5)`}><span>{projectorState.questionRoundName ?? projectorState.roundName ?? "Основной тур"}</span><strong>Вопрос {projectorState.questionRoundPosition ?? 1} / {projectorState.questionRoundTotal ?? projectorState.questionCount}</strong><span>⏱ {Math.floor((projectorState.paperRemaining ?? 0) / 60)}:{String((projectorState.paperRemaining ?? 0) % 60).padStart(2,"0")}</span></div>
          <div class:question-image-screen={!!projectorImageUrl} class="projector-content">
            {#if projectorImageUrl}<div class="projector-question-bg" style={`background-image:linear-gradient(90deg,rgba(0,0,0,.58),rgba(0,0,0,.24),rgba(0,0,0,.58)),url("${projectorImageUrl}")`}></div>{/if}
            {#if projectorMediaUrl && projectorMediaKind === "audio"}<audio bind:this={projectorAudioElement} class="projector-audio" autoplay muted preload="metadata" src={projectorMediaUrl} onloadedmetadata={tryPlayProjectorMedia} oncanplay={tryPlayProjectorMedia} onplay={notifyProjectorQuestionMediaStarted} onpause={() => projectorQuestionMediaPlaying = false} onended={notifyProjectorQuestionMediaEnded} onerror={() => { projectorMediaBlocked = true; channel?.postMessage({ type: "projector-media-blocked" }); }}></audio>{/if}
            <p class="answer-mode-hint projector-hint">{projectorState.answerInstruction ?? ""}</p><h1 class="projector-question-text" class:projector-question-bottom={!!projectorImageUrl} style={`font-size:${dynamicQuestionSize(projectorState.questionText)};--image-question-size:${imageQuestionSize(projectorState.questionText)}`}>{projectorState.questionText}</h1>
            {#if projectorState.answers?.length}<div class:progressive-answer-grid={projectorState.answerRevealMode === "progressive"} class="projector-answers">{#each projectorState.answers as answer, i}<div class:frame-visible={i < (projectorState.visibleAnswerFrameCount ?? projectorState.answers.length)} class:text-visible={i < (projectorState.visibleAnswerTextCount ?? projectorState.answers.length)} class:answer-placeholder={i >= (projectorState.visibleAnswerTextCount ?? projectorState.answers.length)} class="projector-answer" style={`font-size:${dynamicAnswerSize(answer)}`}>{#if projectorState.questionType !== "true-false"}<span class="projector-answer-letter">{String.fromCharCode(65 + i)}</span>{/if}<span class="projector-answer-text">{i < (projectorState.visibleAnswerTextCount ?? projectorState.answers.length) ? answer : ""}</span></div>{/each}</div>{/if}
            {#if projectorState.paperPhase === "submitting"}<p>{projectorState.paperRemaining > 0 ? "Сдайте бланки ведущему" : "Приём бланков закрыт"}</p>{/if}
          </div>
        {/if}
      {/if}
    {:else if projectorState?.running && projectorState.mode !== "paper" && projectorState.questionText}
      {#if projectorState.questionMediaKind === "video" && projectorState.questionVideoWaiting}
        <div class="projector-video-stage">{#if !projectorMediaUrl}<div class="projector-video-loading">Загрузка видео…</div>{/if}</div>
      {:else}
        <div class="projector-header" style={`font-size:calc(${projectorImageUrl && projectorMediaKind !== "video" ? imageQuestionSize(projectorState.questionText) : dynamicQuestionSize(projectorState.questionText)} * .5)`}><span>{projectorState.questionRoundName ?? projectorState.roundName ?? "Основной тур"}</span><strong>Вопрос {projectorState.questionRoundPosition ?? 1} / {projectorState.questionRoundTotal ?? projectorState.questionCount}</strong><span>{projectorState.skipped ? "Пропуск" : "⏱ " + projectorState.remaining}</span></div>
        <div class:answer-revealing={!!projectorState.showCorrectAnswer} class:answer-reveal-image-mode={!!projectorState.showCorrectAnswer && (!!getProjectorImageUrl(projectorState.currentQuestionRevealImageUuid, projectorState.currentQuestionRevealImageUrl) || !!projectorState.currentQuestionRevealAudioUuid || !!projectorState.currentQuestionRevealVideoUuid || (!!projectorState.currentQuestionRevealCommentEnabled && !!projectorState.currentQuestionRevealComment)) && (projectorState.mode === "standard" || projectorState.mode === "first")} class:question-image-screen={!!projectorImageUrl} class="projector-content">
          {#if projectorState.skipped}<div class="projector-status">Вопрос пропущен</div>{/if}
          {#if projectorImageUrl}<div class="projector-question-bg" style={`background-image:linear-gradient(90deg,rgba(0,0,0,.58),rgba(0,0,0,.24),rgba(0,0,0,.58)),url("${projectorImageUrl}")`}></div>{/if}
          {#if projectorMediaUrl && projectorMediaKind === "audio"}<audio bind:this={projectorAudioElement} class="projector-audio" autoplay muted preload="metadata" src={projectorMediaUrl} onloadedmetadata={tryPlayProjectorMedia} oncanplay={tryPlayProjectorMedia} onplay={notifyProjectorQuestionMediaStarted} onpause={() => projectorQuestionMediaPlaying = false} onended={notifyProjectorQuestionMediaEnded} onerror={() => { projectorMediaBlocked = true; channel?.postMessage({ type: "projector-media-blocked" }); }}></audio>{/if}
          <h1 class="projector-question-text" class:projector-question-bottom={!!projectorImageUrl} style={`font-size:${dynamicQuestionSize(projectorState.questionText)};--image-question-size:${imageQuestionSize(projectorState.questionText)}`}>{projectorState.questionText}</h1>
          {#if !projectorTfAnswerOnly}<div class:progressive-answer-grid={projectorState.answerRevealMode === "progressive"} class="projector-answers">
            {#each projectorState.answers ?? [] as answer, i}
              <div class:correct-answer={projectorState.showCorrectAnswer && (projectorState.correctAnswers ?? []).includes(answer)} class:frame-visible={i < (projectorState.visibleAnswerFrameCount ?? (projectorState.answers ?? []).length)} class:text-visible={i < (projectorState.visibleAnswerTextCount ?? (projectorState.answers ?? []).length)} class:answer-placeholder={i >= (projectorState.visibleAnswerTextCount ?? (projectorState.answers ?? []).length)} class="projector-answer" style={`font-size:${dynamicAnswerSize(answer)}`}>{#if projectorState.questionType !== "true-false"}<span class="projector-answer-letter">{String.fromCharCode(65 + i)}</span>{/if}<span class="projector-answer-text">{i < (projectorState.visibleAnswerTextCount ?? (projectorState.answers ?? []).length) ? answer : ""}</span></div>
            {/each}
          </div>{/if}
          {#if projectorState.showCorrectAnswer}
            {#if projectorTfAnswerOnly}<div class="projector-correct tf-answer-only"><strong>{(projectorState.correctAnswers ?? []).join(", ")}</strong></div>
            {:else if !projectorState.answers?.length}<div class="projector-correct">Правильный ответ: <strong>{(projectorState.correctAnswers ?? []).join(", ")}</strong></div>{/if}
          {/if}
          {#if !projectorState.answered && projectorState.selectedTeam !== null && projectorState.selectedTeam !== undefined}
            <div class="projector-answering-team" style={`font-size:calc(${dynamicQuestionSize(projectorState.questionText)} * .75)`}>Отвечает: <strong>{projectorState.teams?.[projectorState.selectedTeam]?.name ?? ""}</strong></div>
          {:else if projectorState.mode === "first" && projectorState.firstAnswerResult === "correct"}
            <div class="projector-first-result projector-first-correct">✓ ВЕРНО!</div>
          {:else if projectorState.mode === "first" && projectorState.firstAnswerResult === "wrong"}
            <div class="projector-first-result projector-first-wrong">✕ НЕВЕРНО</div>
          {:else if projectorState.mode === "first" && !projectorState.answered && projectorState.attemptedTeams?.length > 0 && projectorState.teams?.length > projectorState.attemptedTeams.length}
            <div class="projector-next">Поднимайте руки — ведущий выберет следующую команду</div>
          {/if}
        </div>
        {#if projectorState.showCorrectAnswer && (getProjectorImageUrl(projectorState.currentQuestionRevealImageUuid, projectorState.currentQuestionRevealImageUrl) || projectorState.currentQuestionRevealAudioUuid || projectorState.currentQuestionRevealVideoUuid || (projectorState.currentQuestionRevealCommentEnabled && projectorState.currentQuestionRevealComment))}<div class="projector-correct-answer-fullscreen" style={getProjectorImageUrl(projectorState.currentQuestionRevealImageUuid, projectorState.currentQuestionRevealImageUrl) ? `background-image:linear-gradient(rgba(0,0,0,.28),rgba(0,0,0,.48)),url("${getProjectorImageUrl(projectorState.currentQuestionRevealImageUuid, projectorState.currentQuestionRevealImageUrl)}")` : "background:rgba(0,0,0,.88)"}><div class="projector-correct-answer-content">{#if projectorState.questionType !== "choice"}<h1>{(projectorState.correctAnswers ?? []).join(", ")}</h1>{/if}{#if projectorState.currentQuestionRevealCommentEnabled && projectorState.currentQuestionRevealComment}<p>{projectorState.currentQuestionRevealComment}</p>{/if}{#if projectorState.currentQuestionRevealVideoUuid}<video class="projector-answer-reveal-media" autoplay playsinline src={getProjectorRevealMediaUrl(projectorState.currentQuestionRevealVideoUuid, "video") ?? ""}><track kind="captions" /></video>{:else if projectorState.currentQuestionRevealAudioUuid}<audio class="projector-answer-reveal-media" autoplay src={getProjectorRevealMediaUrl(projectorState.currentQuestionRevealAudioUuid, "audio") ?? ""}></audio>{/if}</div></div>{/if}
      {/if}

    {:else if projectorState?.finished}
      {#if projectorState.showFinalTable}
        <FinalResultsTable
          participants={(projectorState.teams ?? []).map((team: any, index: number) => ({ id: String(index), name: team.name, score: Number(team.score) || 0 }))}
          rounds={projectorState.finalTableRounds ?? []}
          participantLabel="Команда"
          title={projectorState.quizName || "Итоги игры"}
          progressiveReveal={true}
        />
      {:else}
        <PrizeWinnersScreen rounds={projectorState.finalTableRounds ?? []}
          participants={(projectorState.teams ?? []).map((team: any, index: number) => ({ id: String(index), name: team.name, score: Number(team.score) || 0 }))}
        />
      {/if}
    {:else}
      <div class="projector-presentation projector-idle"><p class="presentation-kicker">KLARK.QUIZMASTER</p><h1>{projectorState?.quizName || "Klark.QuizMaster"}</h1><div class="presentation-meta">Готово к началу игры</div></div>
    {/if}
  </main>
{:else if presentationActive}
  <main class="presentation-operator"><section class="presentation-operator-card"><p class="round-label">Стартовая презентация</p><h1>{presentationSlide === 1 ? quizName : `Правила: ${mode === "first" ? "Кто первый?" : mode === "standard" ? "По очереди" : "По бланкам"}`}</h1>{#if presentationSlide === 1}{:else}<ol>{#each modeRules() as rule}<li>{rule}</li>{/each}</ol>{/if}<div class="paper-actions"><button class="btn" onclick={goToMainMenu}>☰ Выйти</button><button class="btn start" onclick={nextPresentationSlide}>{presentationSlide === 1 ? "Далее: правила →" : "▶ Начать игру"}</button></div></section></main>
{:else if !running}
  <main class="setup">
    <header class="header">
      <button class="btn btn--icon" onclick={back}><Back /> Назад</button>
    </header>

    <section class="panel">
      <h1>Командная игра</h1>
      <p class="hint">Викторина запускается полностью локально. Телефоны и Интернет не нужны.</p>
      {#if quizNoTourSettings.background_audio}<p class="setup-music-hint">🎵 Фоновая музыка подготовки уже включена. Она играет до запуска игры, а после запуска передаёт управление музыке текущего тура.</p>{/if}
      {#if quizName}<p class="quiz-name">Викторина: <strong>{quizName}</strong> · {questions.length} вопросов</p>{/if}

      <div class="wizard-step"><span class="wizard-number">1</span><div><h2>Выберите стиль игры</h2><p>Определите, как будут отвечать участники.</p></div><HelpTooltip id="team-mode" text="По очереди: ведущий выбирает команды по одной. «Кто первый?»: право ответа получает первая команда. «По бланкам»: команды отвечают письменно, а оператор проверяет весь тур команду за командой." /></div>
      <div class="mode-card-grid" data-tour="teams-modes">
        <button class:active={mode === "standard"} class="mode-card" onclick={() => mode = "standard"}>
          <span class="mode-icon">↻</span><span class="mode-card-title">По очереди</span><span class="mode-card-desc">Каждая команда отвечает на каждый вопрос. Следующий вопрос — после всех команд.</span>
        </button>
        <button class:active={mode === "first"} class="mode-card" onclick={() => mode = "first"}>
          <span class="mode-icon">⚡</span><span class="mode-card-title">Кто первый?</span><span class="mode-card-desc">Команды соревнуются за право ответа. После ошибки ход можно передать.</span>
        </button>
        <button class:active={mode === "paper"} class="mode-card" onclick={() => mode = "paper"}>
          <span class="mode-icon">☑</span><span class="mode-card-title">По бланкам</span><span class="mode-card-desc">Команды пишут ответы на бумаге, затем оператор проверяет команды целиком.</span>
        </button>
      </div>

      <div class="mode-rules-panel" data-tour="teams-rules">
        <div class="mode-rules-title">📖 Как проходит игра «{mode === "standard" ? "По очереди" : mode === "first" ? "Кто первый?" : "По бланкам"}»</div>
        <p class="mode-rules-intro">Основные правила, порядок ответов и начисления баллов. Эти же правила будут показаны участникам на стартовом экране проектора.</p>
        <ol>{#each modeRules() as rule}<li>{rule}</li>{/each}</ol>
      </div>

      <div class="wizard-step"><span class="wizard-number">2</span><div><h2>Загрузите пак игры</h2><p>Сначала выберите режим выше, затем загрузите готовый файл викторины.</p></div></div>
      <button class="btn wizard-load" data-tour="teams-load" onclick={importQuiz}><Import /> 📂 Открыть пак викторины (.quizler)</button>
      {#if quizName}<div class="quiz-name loaded-pack" data-tour="teams-pack-loaded">✓ Пак загружен: <strong>{quizName}</strong> · {questions.length} вопросов</div>{#if organizerCommentsEnabled && organizerComments.trim()}<div class="organizer-comments-card"><div class="organizer-comments-title">📌 Комментарии для организаторов</div><div class="organizer-comments-text">{organizerComments}</div></div>{/if}{:else}<div class="wizard-warning">Пак игры ещё не выбран. К настройкам можно перейти после загрузки пака.</div>{/if}

      {#if quizName}
      <div class="operator-plan-card" data-tour="teams-operator-plan">
        <div><b>Настройки показа во время игры</b><p>Эти параметры выбирает оператор перед запуском. Редактор пака их не задаёт.</p></div>
        <button type="button" class="btn concert-open" onclick={() => (concertVisible = true)}>🎤 Режим концерта{$concertSetup.enabled ? " · включён" : ""}</button>
        {#if quizBlocks.length > 0}
          {#if mode !== "paper"}<label class="switch-line"><input type="checkbox" bind:checked={operatorIntermediateResults} /> Показывать промежуточные результаты</label>
          {#if operatorIntermediateResults}
            <div class="reveal-rounds operator-reveal"><h3>После каких туров показывать промежуточные результаты?</h3><p class="mode-hint">Можно выбрать несколько туров.</p>{#each quizBlocks as block}<label class="paper-round-option"><input type="checkbox" checked={!!operatorIntermediateRounds[block.id]} onchange={(event) => operatorIntermediateRounds = { ...operatorIntermediateRounds, [block.id]: (event.currentTarget as HTMLInputElement).checked }}/> {block.name}</label>{/each}</div>
          {/if}{/if}
          {#if quizBlocks.length > 0}<label class="switch-line"><input type="checkbox" bind:checked={showRoundResultsAtEnd} /> Показывать итоги туров в конце игры</label>{/if}
          <label class="switch-line"><input type="checkbox" bind:checked={operatorRevealResults} onchange={(event) => { if (!event.currentTarget.checked) return; if (mode === "paper") { if (!Object.values(paperRevealRounds).some(Boolean)) paperRevealRounds = Object.fromEntries(paperRoundKeysFromQuestions().map((key) => [key, true])); } else if (!Object.values(operatorRevealRounds).some(Boolean)) operatorRevealRounds = defaultRevealRounds(); }} /> {mode === "paper" ? "Показывать правильные ответы в конце выбранных туров" : "Показывать правильный ответ после завершения ответа на вопрос"}</label>
          {#if operatorRevealResults && mode === "paper"}
            <div class="reveal-rounds operator-reveal"><h3>После каких туров показывать правильные ответы?</h3><p class="mode-hint">Можно выбрать несколько туров.</p>{#each paperRoundKeysFromQuestions() as key, i}<label class="paper-round-option"><input type="checkbox" checked={!!paperRevealRounds[key]} onchange={(event) => paperRevealRounds = { ...paperRevealRounds, [key]: (event.currentTarget as HTMLInputElement).checked }}/> {key === "__main__" ? "Без тура" : (displayBlockName(quizBlocks.find((b) => b.id === key) ?? null) ?? `Тур ${i + 1}`)}</label>{/each}{#if !Object.values(paperRevealRounds).some(Boolean)}<p class="mode-hint">⚠ Ни один тур не выбран, правильные ответы показываться не будут.</p>{/if}</div>
          {/if}
          {#if operatorRevealResults && mode !== "paper"}
            <div class="reveal-rounds operator-reveal"><h3>В каких турах показывать правильный ответ сразу после завершения вопроса?</h3><p class="mode-hint">Можно выбрать несколько туров. Правильный ответ показывается один раз — после того как на вопрос ответили все, и больше нигде не повторяется.</p>{#each quizBlocks as block}<label class="paper-round-option"><input type="checkbox" checked={!!operatorRevealRounds[block.id]} onchange={(event) => operatorRevealRounds = { ...operatorRevealRounds, [block.id]: (event.currentTarget as HTMLInputElement).checked }}/> {block.name}</label>{/each}{#if questions.some((question) => !question.block_id)}<label class="paper-round-option"><input type="checkbox" checked={!!operatorRevealRounds["__main__"]} onchange={(event) => operatorRevealRounds = { ...operatorRevealRounds, __main__: (event.currentTarget as HTMLInputElement).checked }}/> Вопросы вне туров</label>{/if}{#if !Object.values(operatorRevealRounds).some(Boolean)}<p class="mode-hint">⚠ Ни один тур не выбран, правильные ответы показываться не будут.</p>{/if}</div>
          {/if}
        {:else}<p class="mode-hint">Промежуточные результаты и выбор туров недоступны: в паке нет туров.</p>{#if mode !== "paper"}<label class="switch-line"><input type="checkbox" bind:checked={operatorRevealResults} onchange={(event) => { if (event.currentTarget.checked && !Object.values(operatorRevealRounds).some(Boolean)) operatorRevealRounds = defaultRevealRounds(); }} /> Показывать правильный ответ после завершения ответа на вопрос</label>{/if}{/if}
      </div>
      {#if mode === "paper"}
        <div class="paper-settings paper-settings-modern">
          <div class="settings-hero"><div><span class="settings-kicker">ПИСЬМЕННЫЙ РЕЖИМ</span><h3>Настройка «По бланкам»</h3><p>Сначала команды отвечают, затем оператор последовательно проверяет бланки каждой команды за весь тур.</p></div><div class="settings-badge">☑</div></div>
          <div class="paper-setting-grid modern-grid">
            <div class="setting-card setting-card-wide">
              <div class="setting-icon">↪</div><div class="setting-main"><strong>Переключение вопросов</strong><span>Выберите, кто переводит игру к следующему вопросу после окончания таймера.</span><div class="mode-card-grid mode-card-grid-small"><button class:active={paperQuestionAdvanceMode === "auto"} class="mode-card compact-card" onclick={() => paperQuestionAdvanceMode = "auto"}><span class="mode-icon">▶</span><span class="mode-card-title">Автоматически</span><span class="mode-card-desc">После таймера следующий вопрос включается сам.</span></button><button class:active={paperQuestionAdvanceMode === "operator"} class="mode-card compact-card" onclick={() => paperQuestionAdvanceMode = "operator"}><span class="mode-icon">☝</span><span class="mode-card-title">По команде оператора</span><span class="mode-card-desc">После таймера экран ждёт нажатия «Следующий».</span></button></div></div>
            </div>
            <div class="setting-card">
              <div class="setting-icon">✋</div><div class="setting-main"><strong>Сдача бланков</strong><span>секунд после окончания ответа</span><input class="setting-number" type="number" min="5" max="300" bind:value={paperSubmissionSeconds} /><div class="preset-row">{#each [15,30,45,60] as value}<button class:active={Number(paperSubmissionSeconds) === value} onclick={() => paperSubmissionSeconds = value}>{value}</button>{/each}</div></div>
            </div>

            <div class="setting-card">
              <div class="setting-icon">↺</div><div class="setting-main"><strong>Экспресс-повторы после вопросов</strong><span>Можно полностью отключить или выбрать туры, в которых повторять вопросы.</span><label class="switch-line"><input type="checkbox" bind:checked={paperRepeatEnabled} /> Включить экспресс-повторы после всех вопросов тура</label>{#if paperRepeatEnabled}<div class="round-check-grid"><strong>После каких туров запускать экспресс-повтор?</strong>{#each paperRoundKeysFromQuestions() as key, i}<label class="paper-round-option"><input type="checkbox" checked={paperRoundSettings[key]?.repeat ?? true} onchange={(event) => paperRoundSettings = { ...paperRoundSettings, [key]: { repeat: (event.currentTarget as HTMLInputElement).checked, repeatSeconds: paperRoundSettings[key]?.repeatSeconds ?? paperRepeatSeconds } }} /> {key === "__main__" ? "Без тура" : (displayBlockName(quizBlocks.find((b) => b.id === key) ?? null) ?? `Тур ${i + 1}`)}</label>{/each}</div><input class="setting-number" type="number" min="1" max="30" bind:value={paperRepeatSeconds} /><div class="preset-row">{#each [2,4,6,8,10] as value}<button class:active={Number(paperRepeatSeconds) === value} onclick={() => paperRepeatSeconds = value}>{value} сек</button>{/each}</div>{/if}</div>
            </div>
          </div>
          <div class="paper-grading-plan">
            <div class="setting-card setting-card-wide"><div class="setting-icon">📊</div><div class="setting-main"><strong>Промежуточные результаты</strong><span>В режиме «По бланкам» результаты показываются только после полного завершения выбранного тура — после проверки всех бланков этого тура. Бланки считаются именно в отмеченных турах.</span><label class="switch-line"><input type="checkbox" bind:checked={paperIntermediateEnabled} /> Показывать промежуточную итоговую таблицу в конце тура</label>{#if paperIntermediateEnabled}<div class="round-check-grid"><strong>После каких туров показывать таблицу?</strong>{#each paperRoundKeysFromQuestions() as key, i}<label class="paper-round-option"><input type="checkbox" checked={!!paperIntermediateRounds[key]} onchange={(event) => paperIntermediateRounds = { ...paperIntermediateRounds, [key]: (event.currentTarget as HTMLInputElement).checked }}/> {key === "__main__" ? "Без тура" : (displayBlockName(quizBlocks.find((b) => b.id === key) ?? null) ?? `Тур ${i + 1}`)}</label>{/each}</div>{/if}</div></div>
            <div class="setting-card"><div class="setting-icon">⏱</div><div class="setting-main"><strong>Время на подсчёт</strong><span>Отдельный таймер для оператора</span><label class="switch-line"><input type="checkbox" bind:checked={paperGradingTimerEnabled} /> Ограничить время</label>{#if paperGradingTimerEnabled}<input class="setting-number" type="number" min="1" max="120" bind:value={paperGradingMinutes} /><div class="preset-row">{#each [2,5,10,15] as value}<button class:active={Number(paperGradingMinutes) === value} onclick={() => paperGradingMinutes = value}>{value} мин</button>{/each}</div>{/if}</div></div>
            <p class="mode-hint">Бланки проверяются после туров, отмеченных в «Промежуточные результаты», и после последнего тура.</p>
          </div>
          <div class="paper-actions"><button class="btn" onclick={printPaperBlanks}>🖨 Печать бланков</button><button class="btn" onclick={printPaperBlanks}>💾 Сохранить бланки (PDF)</button><button class="btn" onclick={savePaperBlanksWord}>📄 Сохранить бланки (Word)</button></div>
        </div>
      {/if}

      <div data-tour="teams-reveal"><div class="section-heading compact"><div><h2>Показ правильных ответов</h2><p>Как переключаются слайды с ответами в этой игре. Выбор действует для всех режимов.</p></div></div>
  <div class="mode-card-grid mode-card-grid-small">
    <button class:active={revealAuto} class="mode-card compact-card" onclick={() => setRevealControl("auto")}><span class="mode-icon">▶</span><span class="mode-card-title">Автоматически</span><span class="mode-card-desc">Слайды с правильными ответами сменяют друг друга сами, после показа ответа игра идёт дальше без команды.</span></button>
    <button class:active={!revealAuto} class="mode-card compact-card" onclick={() => setRevealControl("operator")}><span class="mode-icon">⏸</span><span class="mode-card-title">По команде оператора</span><span class="mode-card-desc">Каждый следующий слайд с ответами (и следующий вопрос) включается кнопкой оператора.</span></button>
  </div></div>

  {#if mode === "standard"}
        <div class="section-heading compact"><div><h2>Настройки режима «По очереди»</h2><p>Сначала идёт общее время на обдумывание вопроса, затем команды отвечают по одной без отдельного таймера.</p></div></div>
        <div class="section-heading compact"><div><h3>Порядок команд</h3><p>Случайный порядок определяется заново для каждого вопроса.</p></div></div>
        <div class="mode-card-grid mode-card-grid-small">
          <button class:active={standardOrder === "sequential"} class="mode-card compact-card" onclick={() => standardOrder = "sequential"}><span class="mode-icon">1→</span><span class="mode-card-title">По порядку</span><span class="mode-card-desc">Команды отвечают в порядке списка.</span></button>
          <button class:active={standardOrder === "random"} class="mode-card compact-card" onclick={() => standardOrder = "random"}><span class="mode-icon">🔀</span><span class="mode-card-title">В случайном порядке</span><span class="mode-card-desc">Порядок заново перемешивается для каждого вопроса.</span></button>
        </div>
        <p class="mode-hint">Экспресс-повтор для «По очереди» не используется.</p>
      {:else if mode === "first"}
        <div class="section-heading compact"><div><h2>Настройки режима «Кто первый?»</h2><p>После ошибки дополнительного таймера нет. Ведущий снова наблюдает за поднятыми руками и нажимает «Стоп!», когда выбирает следующую команду.</p></div></div>
        <p class="mode-hint">Правильный ответ: 100% → 50% → 25% → 12,5% и далее. Баллы округляются до целого числа.</p>
      {:else}
        <div class="mode-hint">В режиме «По бланкам» можно выбрать таймер на весь тур или отдельный таймер для каждого вопроса.</div>
      {/if}

      <div class="projector-help setup-projector-help"><h3>🖥 Экран для проектора</h3><p>Для комфортной игры на втором экране включите в Windows <b>Расширение этих экранов</b>: <b>Параметры → Система → Дисплей → Несколько дисплеев → Расширить эти экраны</b>. Используйте единственную кнопку «Включить экран» в блоке «Команды» ниже, затем при необходимости перенесите окно на проектор/второй монитор и нажмите <b>F11</b> для полноэкранного режима.</p></div>

      {#if mode === "paper"}
  <section class="paper-excel-card">
    <div class="paper-excel-head"><span aria-hidden="true">📊</span>
      <div><h3>Классический подсчёт бланков отдельным человеком</h3>
        <p>Для игр, где бланки проверяет отдельный судья вне программы: он заполняет таблицу Excel, а игра читает её и показывает результаты. Сама игра при этом не меняется.</p></div></div>
    <label class="switch-line"><input type="checkbox" bind:checked={paperExcelMode} /> Использовать таблицу Excel для подсчёта бланков</label>
    <div class="paper-excel-actions">
      <button class="btn" type="button" onclick={downloadPaperExcel} disabled={teams.length === 0 || questions.length === 0}>⬇ Скачать таблицу для судьи (Excel)</button>
      <span class="paper-excel-note">Скачивайте таблицу после того, как выбраны все настройки и добавлены все команды.</span>
    </div>
    <details class="paper-excel-help">
      <summary>Как это работает — короткая инструкция</summary>
      <ol>
        <li>Выберите настройки игры и добавьте все команды (с названиями).</li>
        <li>Нажмите «Скачать таблицу для судьи» — получится файл Excel: команды по строкам, вопросы по турам в колонках, правильные ответы указаны.</li>
        <li>Во время игры судья вносит результаты сданных бланков: <b>1</b> — верно, <b>0</b> или пусто — неверно; в блице отмечает ставку <b>x</b> в колонке «×2». Файл сохраняется как .xlsx.</li>
        <li>В конце туров, выбранных в «Промежуточные результаты», и после последнего тура на экране оператора появится кнопка <b>«Загрузить результаты бланков»</b>. Выберите сохранённую таблицу — игра покажет промежуточные или итоговые результаты.</li>
        <li>Не добавляйте и не удаляйте команды после скачивания и не удаляйте скрытый лист «_meta» в таблице.</li>
      </ol>
    </details>
  </section>
  {/if}
  <div class="wizard-step"><span class="wizard-number">3</span><div><h2>Подготовьте участников и экран</h2><p>Проверьте команды, при необходимости включите проектор, затем нажмите единственную кнопку запуска.</p></div></div>

      <div class="control-head" data-tour="teams-projector"><h2>Команды <HelpTooltip id="team-projector" text="Откройте окно проектора, затем вручную перенесите его на второй экран и нажмите F11." /></h2><div class="control-head-actions"><button class="btn" onclick={openWindowsDisplaySettings}>⚙ Настройки Windows</button><button class="btn" onclick={() => openProjector()}>🖥 Включить экран</button><ProjectorFullscreenButton /></div></div><p class="projector-manual-help"><strong>Как вывести проектор вручную:</strong> подключите второй монитор или проектор, откройте <strong>«Настройки Windows»</strong> → «Система» → «Дисплей» и выберите режим <strong>«Расширить эти дисплеи»</strong>. Нажмите «Включить экран», перетащите открывшееся окно проектора на второй экран и нажмите <strong>F11</strong> для полноэкранного режима. Чтобы выйти из него, нажмите <strong>F11</strong> ещё раз.</p>
      {#each teams as team, index}
        <div class="team-row" data-tour="teams-row">
          <input class="input" bind:value={team.name} aria-label={`Название команды ${index + 1}`} />
          <button class="btn" onclick={() => removeTeam(index)} disabled={teams.length <= 2}>Удалить</button>
        </div>
      {/each}
      <button class="btn" data-tour="teams-add" onclick={addTeam} disabled={teams.length >= 10}>+ Добавить команду</button>

      {#if error}<div class="error">{error}</div>{/if}
      {#if unsupportedPackMessage}
        <div class="pack-compat-backdrop">
          <section class="pack-compat-modal" role="alertdialog" aria-modal="true" aria-labelledby="pack-compat-title" aria-describedby="pack-compat-description">
            <div class="pack-compat-icon" aria-hidden="true">!</div>
            <h2 id="pack-compat-title">{unsupportedPackIsVersion ? INCOMPATIBLE_TITLE : "Пак не поддерживается этой версией игры"}</h2>
            <p id="pack-compat-description">{unsupportedPackIsVersion ? `Эта версия программы — ${APP_VERSION}. Файл создан в более новой версии, поэтому игра не запущена.` : "Не удалось загрузить выбранный пак. Возможно, он создан в более новой версии Klark.QuizMaster, предназначен для другого типа игры или повреждён."}</p>
            <div class="pack-compat-details">{unsupportedPackMessage}</div>
            <button class="btn start pack-compat-close" onclick={() => unsupportedPackMessage = ""}>Понятно</button>
          </section>
        </div>
      {/if}
      <div class="game-time-estimate" role="status" data-tour="teams-estimate" title={describeParts(gameEstimate)}><div class="game-time-estimate__icon">⏱</div><div><strong>Примерное время игры: {estimatedGameTime}</strong><span>Расчёт учитывает вопросы и таймеры, длину аудио и видео, проверку ответов, показ правильных ответов, подводки к турам, промежуточные таблицы, экспресс-повторы, концерт и итоги. Наведите курсор, чтобы увидеть, из чего складывается время. Фактическое время может немного отличаться.</span></div></div>
      <div class="start-actions" data-tour="teams-start"><button class="btn host-script-btn" onclick={exportCurrentGameScript} disabled={questions.length === 0}>📄 Сценарий игры</button><button class="start btn" onclick={startGame} disabled={questions.length === 0}><Play /> ▶ Запустить игру</button></div>
      {/if}
    </section>
  </main>
{:else if mode === "paper" && !paperFinished && (paperPhase === "briefing" || paperPhase === "answering" || paperPhase === "submitting" || paperPhase === "grading" || paperPhase === "reveal" || paperPhase === "repeat" || paperPhase === "intermediate")}
  {#if paperPhase === "briefing"}
    <main class="paper-break"><div class="paper-card"><p class="round-label">Тур {paperRoundIndex + 1} из {paperRoundKeys.length}</p><h1>{paperRoundName}</h1>{#if blockById(paperRoundKey)?.blitz}<p class="round-intro-text"><b>×2:</b> в каждом вопросе можно отметить ×2. Правильный ответ со ставкой даёт вдвое больше баллов, ошибка снимает стоимость одного вопроса.</p>{/if}<p>Раздайте каждой команде бланк. Название команды можно вписать вручную. Вопросы будут показываться на экране по очереди, а команды записывают ответы на бумаге.</p><div class="paper-actions"><button class="btn" onclick={finishGame}>🏁 Завершить игру</button><button class="btn start" onclick={startPaperRound}>▶ Начать тур</button></div></div></main>
  {:else if paperPhase === "answering" || paperPhase === "submitting"}
    <main class="game"><section class="question"><div class="topline"><span>Тур: {paperRoundName}{currentThreePlusOneGroupName(currentQuestion) ? ` · Блок: ${currentThreePlusOneGroupName(currentQuestion)}` : ""} · Вопрос {paperQuestions.findIndex((q) => q.id === currentQuestion?.id) + 1} / {paperQuestions.length}</span><strong>{paperPhase === "submitting" ? (paperSubmissionLocked ? "ПРИЁМ ЗАКРЫТ" : `СДАЧА ${Math.floor(paperRemaining / 60)}:${String(paperRemaining % 60).padStart(2,"0")}`) : `${Math.floor(paperRemaining / 60)}:${String(paperRemaining % 60).padStart(2,"0")}`}</strong></div>{#if running}<button class:paused={gamePaused} class="paper-pause-btn btn" onclick={toggleGamePause}>⏸ {gamePaused ? "Продолжить" : "Пауза"}</button>{/if}<div class="corner-timer">⏱ {paperPhase === "submitting" ? (paperSubmissionLocked ? "—" : `${Math.floor(paperRemaining / 60)}:${String(paperRemaining % 60).padStart(2,"0")}`) : `${Math.floor(paperRemaining / 60)}:${String(paperRemaining % 60).padStart(2,"0")}`}</div>{#if currentQuestion?.image}{#if imageUrl}<img class="question-image" src={imageUrl} alt="Иллюстрация к вопросу" />{/if}{/if}<h1 style={`font-size:${dynamicQuestionSize(currentQuestion?.text)}`}>{currentQuestion?.text}</h1>{#if currentQuestion && (currentQuestion.ty === QuestionType.Single || currentQuestion.ty === QuestionType.Multiple)}<div class="paper-options">{#each currentQuestion.answers as answer, i}<div class="paper-option" style={`font-size:${dynamicAnswerSize(answer.value)}`}><span class="paper-option-letter">{String.fromCharCode(65 + i)}</span><span class="paper-option-text">{answer.value}</span></div>{/each}</div>{:else if currentQuestion && currentQuestion.ty === QuestionType.TrueFalse}<div class="paper-options"><div class="paper-option paper-option-boolean"><span class="paper-option-text">Верно</span></div><div class="paper-option paper-option-boolean"><span class="paper-option-text">Неверно</span></div></div>{/if}<div class="paper-nav"><button class="btn" onclick={previousPaperQuestion} disabled={paperQuestions.findIndex((q) => q.id === currentQuestion?.id) <= 0}>← Предыдущий</button><button class="btn" onclick={nextPaperQuestion} disabled={paperQuestions.findIndex((q) => q.id === currentQuestion?.id) >= paperQuestions.length - 1}>Следующий →</button></div></section><aside class="control"><div class="control-title-row"><h2>{paperPhase === "submitting" ? "Сдача бланков" : "Ответы команд"}</h2><button class="btn menu-btn" onclick={finishGame}>🏁 Завершить игру</button></div><p class="mode-hint">{paperPhase === "submitting" ? (paperSubmissionLocked ? "Приём бланков закрыт. Теперь можно начинать подсчёт." : "Команды сдают бланки ведущему. После окончания таймера новые бланки не принимаются.") : "Команды записывают ответы на бумаге. Ведущий может переходить между вопросами."}</p><div class="paper-status">{paperPhase === "submitting" ? "До закрытия приёма:" : (paperTimerMode === "question" ? "До окончания вопроса:" : "До окончания тура:")} <strong>{Math.floor(paperRemaining / 60)}:{String(paperRemaining % 60).padStart(2,"0")}</strong></div>{#if paperPhase === "answering"}
          <button class="btn" onclick={beginPaperSubmission}>⏹ {paperRepeatEnabled && paperRoundSetting.repeat ? "Завершить ответы → экспресс-повтор" : "Завершить ответы и начать сдачу бланков"}</button>
        {:else}
          <button class="btn start" onclick={startPaperGradingFromSubmission}>{paperShouldReveal(paperRoundKey) ? "✓ Бланки сданы — показать правильные ответы" : (shouldGradeCurrentPaperRound() ? "📝 Все бланки сданы — начать подсчёт" : "Бланки сданы — продолжить тур")}</button>
        {/if}{#if paperPhase === "submitting" && !paperShouldReveal(paperRoundKey)}{@render paperExcelLoader()}{/if}</aside></main>
  {:else if paperPhase === "grading"}
    <main class="paper-grading">
  {#if running}<button class:paused={gamePaused} class="paper-pause-btn btn" onclick={toggleGamePause}>⏸ {gamePaused ? "Продолжить" : "Пауза"}</button>{/if}
  <header>
    <div>
      <p class="round-label">Проверка бланков · {paperGradeRoundsLabel}</p>
      <h1>Проверка по командам</h1>
      <p class="grading-hint">Выберите команду — вопросы <b>всех туров</b> появятся по одному. Сверьте бланк и нажмите <b>«Верно»</b> или <b>«Неверно»</b>. После последнего вопроса откроется следующая команда.</p>
    </div>
    <strong class="grading-timer">{paperGradingTimerEnabled ? `⏱ ${Math.floor(paperRemaining / 60)}:${String(paperRemaining % 60).padStart(2,"0")}` : "Без ограничения"}</strong>
  </header>

  {@render paperExcelLoader()}

  <section class="paper-team-checker">
    <div class="paper-team-title"><h2>Команды</h2><span>{teams.filter((_, i) => paperTeamIsChecked(i)).length} / {teams.length} проверено</span></div>
    <div class="paper-team-tabs">
      {#each teams as team, i}
        <button class:active={paperGradeTeam === i} class:checked={paperTeamIsChecked(i)} class="paper-team-tab" onclick={() => selectPaperGradeTeam(i)}>
          <span>{paperTeamIsChecked(i) ? "✓" : "○"}</span><b>{team.name}</b><small>{paperTeamDoneCount(i)} / {paperGradeItems.length}</small>
        </button>
      {/each}
    </div>
  </section>

  <section class="paper-grade-stage" aria-live="polite">
    {#if paperGradeItems.length === 0}
      <p class="grade-empty">В проверяемых турах нет вопросов.</p>
    {:else if paperGradeCursor >= paperGradeItems.length}
      <div class="grade-team-done">
        <div class="grade-done-icon">✓</div>
        <h2>Команда «{teams[paperGradeTeam]?.name}» проверена</h2>
        <p>Отмечено вопросов: {paperGradeItems.length} · верных: {paperGradeItems.filter((item) => paperItemGraded(paperGradeTeam, item) && paperItemScore(paperGradeTeam, item) > 0).length}</p>
        <div class="grade-buttons">
          <button class="btn" onclick={undoPaperGrade}>↶ Исправить последний ответ <kbd>Backspace</kbd></button>
          <button class="btn start" onclick={finishPaperTeam}>{teams.some((_, i) => !paperTeamIsChecked(i)) ? "Следующая команда →" : "Все команды проверены → завершить подсчёт"} <kbd>Enter</kbd></button>
        </div>
      </div>
    {:else}
      {@const item = paperGradeItems[paperGradeCursor]}
      <article class="grade-card">
        <div class="grade-card-meta"><span>{item.roundName}</span><b>Вопрос {item.number} из {paperGradeRounds.find((round) => round.key === item.key)?.count ?? item.number}</b></div>
        <div class="grade-progress" role="progressbar" aria-valuemin="0" aria-valuemax={paperGradeItems.length} aria-valuenow={paperTeamDoneCount(paperGradeTeam)}><div style={`width:${Math.round((paperTeamDoneCount(paperGradeTeam) / paperGradeItems.length) * 100)}%`}></div></div>
        <h2 class="grade-question">{item.question.text}</h2>
        <div class="grade-expected">Правильный ответ: <strong>{correctAnswerWithLetters(item.question).join(", ")}</strong></div>
        {#if item.block?.blitz}
          <label class="blitz-stake-check grade-stake"><input type="checkbox" checked={paperItemStake(paperGradeTeam, item)} onchange={togglePaperGradeStake} /> ×2 — команда сделала ставку <kbd>X</kbd></label>
        {/if}
        {#if paperItemGraded(paperGradeTeam, item)}
          <p class="grade-already">Уже отмечено: <b>{paperItemScore(paperGradeTeam, item) > 0 ? "✓ Верно" : "✕ Неверно"}</b>. Нажмите кнопку, чтобы изменить.</p>
        {/if}
        <div class="grade-buttons">
          <button class="btn grade-wrong" onclick={() => markPaperGradeItem(false)}>✕ Неверно <kbd>←</kbd></button>
          <button class="btn grade-correct" onclick={() => markPaperGradeItem(true)}>✓ Верно <kbd>→</kbd></button>
        </div>
        <div class="grade-secondary"><button class="btn" onclick={undoPaperGrade} disabled={paperGradeCursor === 0 && !paperItemGraded(paperGradeTeam, item)}>↶ Исправить предыдущий <kbd>Backspace</kbd></button></div>
      </article>
    {/if}

    {#if paperGradeItems.length > 0}
      <div class="grade-rounds" role="list" aria-label="Туры проверки">
        {#each paperGradeRounds as round}
          {@const status = paperRoundStatus(paperGradeTeam, round)}
          <div class={`grade-round ${status}`} role="listitem">
            <div class="grade-round-head">
              <span class="grade-round-badge" aria-hidden="true">{status === "done" ? "✓" : status === "current" ? "▶" : "○"}</span>
              <b>{round.name}</b>
              <small>{paperRoundDoneCount(paperGradeTeam, round)} / {round.count} · {status === "done" ? "проверен" : status === "current" ? "проверяется сейчас" : "осталось проверить"}</small>
            </div>
            <div class="grade-strip">
              {#each paperGradeItems.slice(round.start, round.start + round.count) as item, offset}
                {@const idx = round.start + offset}
                <button type="button" class="grade-dot" class:current={idx === paperGradeCursor}
                  class:ok={paperItemGraded(paperGradeTeam, item) && paperItemScore(paperGradeTeam, item) > 0}
                  class:no={paperItemGraded(paperGradeTeam, item) && paperItemScore(paperGradeTeam, item) <= 0}
                  title={`${item.roundName} · вопрос ${item.number}`} onclick={() => { paperGradeCursor = idx; }}>{item.number}</button>
              {/each}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </section>

  <footer class="grading-footer">
    <button class="btn menu-btn" onclick={finishGame}>🏁 Завершить игру</button>
    <div class="grading-footer-info">Проверяется: <b>{teams[paperGradeTeam]?.name}</b> · {paperTeamDoneCount(paperGradeTeam)} / {paperGradeItems.length}</div>
    <div class="grading-keys" aria-label="Клавиши"><kbd>→</kbd>/<kbd>1</kbd> верно · <kbd>←</kbd>/<kbd>2</kbd> неверно · <kbd>Backspace</kbd>/<kbd>Z</kbd> исправить · <kbd>Enter</kbd> дальше</div>
  </footer>
  </main>
  {:else if paperPhase === "intermediate"}
    <main class="results-screen">
      <section class="results-main"><div class="operator-results-stage operator-results-stage-inline" style={themeCss(operatorResultsTheme, operatorResultsKind)}><div class="operator-results-viewport"><div class="operator-results-fit" use:fitContent><IntermediateResultsTable participants={teams.map((team, index) => ({ id: String(index), name: team.name, score: team.score }))} rounds={finalTableRounds().slice(0, paperRoundIndex + 1)} participantLabel="Название команды" subtitle={`После тура «${paperRoundName}»`} /></div></div></div></section>
      <aside class="results-side">
        <button class="btn menu-btn" onclick={finishGame}>🏁 Завершить игру</button>
        <button class="btn results-continue-btn" onclick={closeIntermediateResults}>▶ Продолжить игру</button>
      </aside>
    </main>
  {:else if paperPhase === "reveal"}
    <main class="round-break">
      <div class="round-break-card">
        <p class="round-label">Правильные ответы · {paperRoundName}</p>
        <h1>Вопрос {paperRevealIndex + 1} / {roundRevealItems.length}</h1>
        {#if currentPaperRevealItem?.questionImageUrl}<img class="reveal-question-image" src={currentPaperRevealItem.questionImageUrl} alt="Иллюстрация вопроса" />{/if}
        <h2>{currentPaperRevealItem?.questionText}</h2>
        <div class="revealed-answer reveal-options">{#each currentPaperRevealItem?.options ?? [] as answer, i}<div class:reveal-correct={paperAnswerRevealed && (currentPaperRevealItem?.answers ?? []).includes(answer)} class="reveal-option">{#if currentPaperRevealItem?.questionType !== "true-false"}<span class="answer-letter">{String.fromCharCode(65 + i)}</span>{/if}<span>{answer}</span></div>{/each}</div>
        {#if paperAnswerRevealed}<div class="revealed-answer"><div class="revealed-label">Правильный ответ</div>{#each currentPaperRevealItem?.answers ?? [] as answer}<strong class="reveal-answer-flash">{answer}</strong>{/each}{#if paperRevealImageUrl}<img class="reveal-answer-image" src={paperRevealImageUrl} alt="Изображение правильного ответа" />{/if}{#if paperRevealCommentVisible && currentPaperRevealItem?.reveal_comment_enabled && currentPaperRevealItem?.reveal_comment?.trim()}<div class="reveal-comment-display">{currentPaperRevealItem.reveal_comment}</div>{/if}</div>{/if}
        <div class="paper-actions reveal-actions-overlay"><button class="btn" onclick={finishGame}>🏁 Завершить игру</button><button class="btn start" onclick={nextPaperReveal}>{paperAnswerRevealed ? (paperRevealIndex < roundRevealItems.length - 1 ? "Следующий вопрос →" : "Продолжить") : "Показать правильный ответ"}</button></div>
      </div>
    </main>
  {:else if paperPhase === "repeat"}
    <main class="paper-break"><div class="paper-card"><p class="round-label">Экспресс-повтор · {paperRoundName}</p><h1>Вопрос {paperRepeatIndex + 1} / {paperQuestions.length}</h1><h2>{currentQuestion?.text}</h2>{#if currentQuestion && (currentQuestion.ty === QuestionType.Single || currentQuestion.ty === QuestionType.Multiple)}<div class="paper-options">{#each currentQuestion.answers as answer, i}<div class="paper-option"><span class="paper-option-letter">{String.fromCharCode(65 + i)}</span><span class="paper-option-text">{answer.value}</span></div>{/each}</div>{:else if currentQuestion?.ty === QuestionType.TrueFalse}<div class="paper-options"><div class="paper-option paper-option-boolean"><span class="paper-option-text">Верно</span></div><div class="paper-option paper-option-boolean"><span class="paper-option-text">Неверно</span></div></div>{/if}<p>Следующий вопрос через {paperRemaining} сек.</p></div></main>
  {/if}
{:else if forceFinished}
  <main class="finish">
    <h1>Игра окончена</h1>
    <p>{quizName}</p>
    {#if mode === "paper" && paperRoundKeys.length > 0}<div class="final-round-table" style={scoreDensityStyle(finalStandings().length, paperRoundKeys.length + 3)}><table><thead><tr><th>Место</th><th>Команда</th>{#each paperRoundKeys as key, i}<th>{`Тур ${i + 1}`}</th>{/each}<th>Итого</th></tr></thead><tbody>{#each finalStandings() as item}<tr class:final-leader={item.leader}><td>{item.place}{#if item.place <= 3}<span class={`final-award c${item.place}`}>{#if item.place === 1}<Crown />{:else}<Medal />{/if}</span>{/if}</td><td><b>{item.team.name}</b></td>{#each paperRoundKeys as key}<td>{paperTeamRoundScore(key, item.teamIndex)}</td>{/each}<td><b>{item.team.score}</b></td></tr>{/each}</tbody></table></div>{:else}<div class="final-results-wrap">{#if showRoundResultsAtEnd && roundScoreSnapshots.length > 0}<div class="final-round-table" style={scoreDensityStyle(roundHistoryRows().length, roundScoreSnapshots.length + 2)}><h2>Итоги туров</h2><table><thead><tr><th>Команда</th>{#each roundScoreSnapshots as snapshot, i}<th>{`Тур ${i + 1}`}</th>{/each}<th>Итого</th></tr></thead><tbody>{#each roundHistoryRows() as row}<tr><td><b>{row.name}</b></td>{#each row.scores as score}<td>{score}</td>{/each}<td><b>{row.total}</b></td></tr>{/each}</tbody></table></div>{/if}<div class="scores" style={scoreDensityStyle(finalStandings().length, 1)}>{#each finalStandings() as item}<div class:leader={item.leader} class="score-row"><span>{item.place}. {#if item.place <= 3}<span class={`final-award c${item.place}`}>{#if item.place === 1}<Crown />{:else}<Medal />{/if}</span>{/if}{item.team.name}</span><strong>{item.team.score}</strong></div>{/each}</div></div>{/if}
    <div class="paper-actions"><button class="btn start" onclick={toggleProjectorFinalTable}>{showProjectorFinalTable ? "Скрыть таблицу результатов" : "Показать таблицу результатов"}</button><button class="btn" onclick={finishGame}>🏁 Завершить игру</button><button class="btn" onclick={() => { closeProjector(); running = false; forceFinished = false; questionIndex = 0; showProjectorFinalTable = false; }}>Новая игра</button></div>
  </main>
{:else if roundIntroActive}
  <main class="round-break round-intro-screen">
    <div class="round-break-card">
      <p class="round-label">Новый тур</p>
      <h1>{roundIntroName}</h1>
      <div class="round-info-grid round-info-grid-adaptive round-info-grid-3"><div class="round-info-card"><span>Вопросов в туре</span><strong>{roundIntroDetails(blockById(currentQuestion?.block_id ?? null), currentQuestion?.block_id ?? null).count}</strong></div><div class="round-info-card"><span>Время на вопрос</span><strong>{roundIntroDetails(blockById(currentQuestion?.block_id ?? null), currentQuestion?.block_id ?? null).answerTime}</strong></div><div class="round-info-card"><span>За правильный ответ</span><strong>{roundIntroDetails(blockById(currentQuestion?.block_id ?? null), currentQuestion?.block_id ?? null).points} <small>баллов</small></strong></div></div>
      {#if isThreePlusOneQuestion(currentQuestion)}<p class="round-intro-text">Особенность «3 + 1»: три вопроса образуют блок. Если все три решены правильно, добавляется бонус +1 стоимости вопроса.</p>{/if}
      {#if String(blockById(currentQuestion?.block_id ?? null)?.intro_text ?? "").trim()}<p class="round-intro-text">{blockById(currentQuestion?.block_id ?? null)?.intro_text}</p>{/if}
      <div class="paper-actions"><button class="btn start" onclick={continueAfterRoundIntro}>▶ Начать тур</button></div>
    </div>
  </main>
{:else if roundBreak}
  <main class="round-break" style={currentRoundIntroImageUrl ? `--intro-image:url("${currentRoundIntroImageUrl}")` : ""}>
    <div class="round-break-bg" aria-hidden="true"></div>
    <div class="round-break-card">
      <p class="round-label">Тур завершён · {roundNumber}</p>
      <h1>{roundName}</h1>
      {#if roundConcertBreak && !concertPayload && $concertSetup.mode === "manual" && lastRoundBlockId}
        <div class="concert-start"><ConcertStartButton title={roundConcertBreak.title} onclick={() => startConcert(lastRoundBlockId!, continueAfterRound)} /></div>
      {/if}
      {#if roundExpressRepeatActive && currentRevealItem}
        <p class="round-label">Экспресс-повтор · {roundName}</p>
        <h2>Вопрос {roundRevealIndex + 1} / {roundRevealItems.length}</h2>
        {#if currentRevealItem.questionImageUrl}<img class="reveal-question-image" src={currentRevealItem.questionImageUrl} alt="Иллюстрация вопроса" />{/if}
        <div class="reveal-question-text">{currentRevealItem.questionText}</div>
        {#if currentRevealItem.options?.length}<div class="revealed-answer reveal-options">{#each currentRevealItem.options as answer, i}<div class="reveal-option"><span class="answer-letter">{String.fromCharCode(65 + i)}</span><span>{answer}</span></div>{/each}</div>{/if}
        <div class="round-reveal-actions"><button class="btn menu-btn" onclick={finishGame}>🏁 Завершить игру</button><button class="btn start round-next-overlay" onclick={nextRoundReveal}>{roundRevealIndex < roundRevealItems.length - 1 ? "Следующий вопрос повтора →" : "Завершить повтор →"}</button></div>
      {:else if currentRevealItem}
        <h2>Вопрос {roundRevealIndex + 1} / {roundRevealItems.length}</h2>
        {#if currentRevealItem.questionImageUrl}<img class="reveal-question-image" src={currentRevealItem.questionImageUrl} alt="Иллюстрация вопроса" />{/if}
        <div class="reveal-question-text">{currentRevealItem.questionText}</div>
        {#if currentRevealItem.options?.length}
          <div class="revealed-answer reveal-options">{#each currentRevealItem.options as answer, i}<div class:reveal-correct={roundShowAnswers && roundAnswerRevealed && currentRevealItem.answers.includes(answer)} class="reveal-option">{#if currentRevealItem.questionType !== "true-false"}<span class="answer-letter">{String.fromCharCode(65 + i)}</span>{/if}<span>{answer}</span></div>{/each}</div>
        {/if}
        {#if roundShowAnswers && roundAnswerRevealed}
          <div class="revealed-answer"><div class="revealed-label">Правильный ответ</div>{#each currentRevealItem.answers as answer}<strong class="reveal-answer-flash">{answer}</strong>{/each}{#if revealImageUrl}<img class="reveal-answer-image" src={revealImageUrl} alt="Изображение правильного ответа" />{/if}{#if roundRevealCommentVisible && currentRevealItem?.reveal_comment_enabled && currentRevealItem?.reveal_comment?.trim()}<div class="reveal-comment-display">{currentRevealItem.reveal_comment}</div>{/if}</div>
        {:else if roundShowAnswers}
          <p>Через несколько секунд правильный вариант будет выделен.</p>
        {/if}
        <div class="round-reveal-actions"><button class="btn menu-btn" onclick={finishGame}>🏁 Завершить игру</button><button class="btn start round-next-overlay" onclick={nextRoundReveal}>{roundShowAnswers ? (roundAnswerRevealed ? (roundRevealIndex < roundRevealItems.length - 1 ? "Следующий вопрос →" : "Продолжить следующий тур →") : "Показать правильный ответ") : "Продолжить следующий тур →"}</button></div>
      {:else if roundShowIntermediate}
        <div class="operator-results-stage operator-results-stage-live" style={themeCss(operatorResultsTheme, operatorResultsKind)}>
    <div class="operator-results-viewport"><div class="operator-results-fit" use:fitContent>
      <IntermediateResultsTable
        participants={teams.map((team, index) => ({ id: String(index), name: team.name, score: team.score }))}
        rounds={finalTableRounds()}
        participantLabel="Название команды"
        title="Промежуточные результаты"
        subtitle={`После тура «${roundName}»`}
      />
    </div></div>
  </div>
        <div class="round-reveal-actions"><button class="btn menu-btn" onclick={finishGame}>🏁 Завершить игру</button><button class="btn start round-next-overlay results-continue-btn" onclick={closeIntermediateResults}>▶ Продолжить игру</button></div>
      {:else}
        <p>Тур завершён.</p><div class="paper-actions"><button class="btn" onclick={finishGame}>🏁 Завершить игру</button><button class="btn start round-next-overlay" onclick={continueAfterRound}>Продолжить следующий тур →</button></div>
      {/if}
    </div>
  </main>
{:else if finished}
  <main class="finish">
    <h1>Игра окончена</h1>
    <p>{quizName}</p>
    <div class="scores" style={scoreDensityStyle(finalStandings().length, 1)}>
      {#each finalStandings() as item}
        <div class:leader={item.leader} class="score-row"><span>{item.place}. {#if item.place <= 3}<span class={`final-award c${item.place}`}>{#if item.place === 1}<Crown />{:else}<Medal />{/if}</span>{/if}{item.team.name}</span><strong>{item.team.score}</strong></div>
      {/each}
    </div>
    <div class="paper-actions"><button class="btn start" onclick={toggleProjectorFinalTable}>{showProjectorFinalTable ? "Скрыть таблицу результатов" : "Показать итоговую таблицу игры"}</button><button class="btn" onclick={finishGame}>🏁 Завершить игру</button><button class="btn start" onclick={() => { closeProjector(); running = false; questionIndex = 0; showProjectorFinalTable = false; }}>Новая игра</button></div>
  </main>
{:else if currentQuestion}
  <main class="game">
    <section class="question">
      <div class="topline"><span>{currentBlock ? `Тур: ${displayBlockName(currentBlock)} · ` : ""}Вопрос {questionDisplayNumber()} / {mode === "first" ? questions.filter((q) => !isThreePlusOneQuestion(q) && !isBlitzQuestion(q)).length : questions.length}</span><strong>{skipped ? "Пропуск" : (timeExpired ? "00:00" : remaining)}</strong></div><div class="corner-timer">⏱ {skipped ? "—" : (timeExpired ? "00:00" : remaining)}</div>
      {#if imageUrl}<img class="question-image" src={imageUrl} alt="Иллюстрация к вопросу" />{/if}
      {#if projectorMediaBlocked}<div class="operator-media-error">Не удалось воспроизвести медиа на проекторе. Проверьте, что файл доступен и не повреждён; если проблема повторяется, попробуйте MP4 (H.264/AAC) и перезапустите воспроизведение кнопкой «Воспроизвести медиа».</div>{/if}
      <p class="answer-mode-hint">{answerInstruction(currentQuestion)}</p>
      <h1 style={`font-size:${dynamicQuestionSize(currentQuestion.text)}`}>{currentQuestion.text}</h1>
      <div class="answers progressive-answer-grid">{#each answerText(currentQuestion) as answer, i}<div class:frame-visible={i < visibleAnswerFrameCount} class:text-visible={i < visibleAnswerTextCount} class:answer-placeholder={i >= visibleAnswerTextCount} class="answer" style={`font-size:${dynamicAnswerSize(answer)}`}>{#if currentQuestion?.ty !== QuestionType.TrueFalse}<span class="answer-letter">{String.fromCharCode(65 + i)}</span>{/if}<span class="answer-text">{i < visibleAnswerTextCount ? answer : ""}</span></div>{/each}</div>
      <div class="operator-correct-answer"><span>Правильный ответ:</span> <strong>{correctAnswerWithLetters(currentQuestion).join("; ") || "не задан"}</strong></div>
    </section>

    <aside class="control">
      <div class="control-title-row"><h2>Управление игрой</h2><div class="control-head-actions">
        {#if running && !presentationActive}<button class:paused={gamePaused} class="btn pause-btn" onclick={toggleGamePause}>⏸ {gamePaused ? "Продолжить игру" : "Пауза"}</button>{/if}
        {#if running && !presentationActive && !gamePaused && (currentQuestion?.video || currentQuestion?.audio)}<button class="btn media-play-operator" onclick={() => { projectorMediaBlocked = false; channel?.postMessage({ type: "projector-play-media" }); }}>▶ Воспроизвести медиа</button>{/if}
        <button class="btn menu-btn" onclick={goToMainMenu}>🏁 Завершить игру</button>
      </div></div>
      <div class="team-selector-head"><h2>Команды</h2><span>{selectedTeam !== null ? `Сейчас: ${teams[selectedTeam]?.name ?? ""}` : mode === "first" ? (firstStopped ? "Выберите команду, которая подняла руку первой" : "Нажмите «Стоп!», когда увидите поднятую руку") : "Выберите отвечающую команду"}</span></div>
      {#if mode === "first" && !answered}<button class="first-stop-btn btn" onclick={() => { if (!firstStopped && !questionVideoWaiting) { firstStopped = true; stopTimer(); resultMessage = "Стоп! Выберите команду, которая первой подняла руку."; } }} disabled={firstStopped || gamePaused}>⏹ СТОП!</button>{/if}
      <div class="team-button-grid">
        {#each teams as team, index}
          {#if mode === "standard"}
            <div class:selected={selectedTeam === index} class:attempted={attemptedTeams.includes(index)} class="team-action-row">
              <div class="team-button"><span>{selectedTeam === index ? "▶ " : ""}{team.name}</span><strong>{team.score}</strong></div>
              {#if selectedTeam === index && !attemptedTeams.includes(index) && !answered}
                <div class="standard-team-actions">
                  <div class="standard-grade-buttons">
                    {#if isBlitzQuestion(currentQuestion)}<button class:active={!!blitzWagers[`${currentQuestion?.id}:${index}`]} class="btn blitz-operator-toggle" disabled={gamePaused} onclick={() => { const key = `${currentQuestion?.id}:${index}`; blitzWagers = { ...blitzWagers, [key]: !blitzWagers[key] }; }}>×2 ставка</button>{/if}
                    <button class="btn inline-correct" disabled={gamePaused} onclick={() => markTeam(index, true)}>✓ Верно</button>
                    <button class="btn inline-wrong" disabled={gamePaused} onclick={() => markTeam(index, false)}>✕ Неверно</button>
                  </div>
                </div>
              {:else if attemptedTeams.includes(index)}
                <span class="team-attempted-badge">✓ Ответ оценён</span>
              {/if}
            </div>
          {:else if mode === "first"}
            <div class:selected={selectedTeam === index} class:attempted={attemptedTeams.includes(index)} class="first-team-row">
              <button class="team-button" onclick={() => selectTeam(index)} disabled={!firstStopped || attemptedTeams.includes(index) || answered || gamePaused}><span>{selectedTeam === index ? "▶ " : ""}{team.name}</span><strong>{currentTourScore(index)}</strong></button>
              {#if selectedTeam === index}<div class="first-team-actions"><button class="btn correct" onclick={() => mark(true)} disabled={answered || gamePaused}>✓ Верно</button><button class="btn wrong" onclick={() => mark(false)} disabled={answered || gamePaused}>✕ Неверно</button></div>{/if}
            </div>
          {:else}
            <button class:selected={selectedTeam === index} class:attempted={attemptedTeams.includes(index)} class="team-button" onclick={() => selectTeam(index)} disabled={false}><span>{team.name}</span><strong>{team.score}</strong></button>
          {/if}
        {/each}
      </div>
      {#if mode === "standard" && selectedTeam !== null && attemptedTeams.includes(selectedTeam) && !answered && attemptedTeams.length < teams.length}
        <button class="btn standard-next-team" onclick={nextStandardTeam} disabled={gamePaused}>Следующая команда →</button>
      {/if}
      <div class="compact-game-actions">
        <button class="btn" onclick={previousQuestion} disabled={questionIndex <= 0}>← Предыдущий</button>
        <button class="btn" onclick={skipQuestion} disabled={answered}>⏭ Пропустить</button>
        <button class="btn next" onclick={nextQuestion} disabled={!answered}>Следующий вопрос →</button>
      </div>
    </aside>
  </main>
{/if}

<ConcertSetupModal bind:visible={concertVisible} blocks={quizBlocks.map((block) => ({ id: block.id, name: block.name }))} />

<style>
  .operator-correct-answer{margin:.75rem 0 0;padding:.7rem .9rem;border:1px solid color-mix(in srgb,var(--primary) 30%,var(--surface-light));border-radius:.7rem;background:color-mix(in srgb,var(--primary) 8%,var(--surface));font-size:clamp(.95rem,1.2vw,1.15rem);line-height:1.4}.operator-correct-answer span{opacity:.75}.operator-correct-answer strong{font-weight:900}
  .projector.theme-active{isolation:isolate;background:var(--quiz-theme-background);background-image:var(--quiz-theme-background-image,none);background-size:var(--quiz-theme-background-fit,cover);background-position:center;background-repeat:no-repeat;color:var(--quiz-theme-text);font-family:var(--quiz-theme-font-ui,inherit)}.projector.theme-active h1,.projector.theme-active h2{font-family:var(--quiz-theme-font-title,inherit)}.projector.theme-active> :not(.theme-decorations):not(.projector-theme-background-video){position:relative;z-index:2}.projector-theme-background-video{position:absolute;inset:0;display:block;width:100%;height:100%;max-width:none;max-height:none;object-fit:var(--quiz-theme-background-fit,cover);object-position:center;pointer-events:none;z-index:-1}.theme-decorations{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1}.theme-decoration{position:absolute;object-fit:contain;transform-origin:center;contain:layout paint;will-change:transform,opacity;backface-visibility:hidden}.theme-decoration.float{animation:theme-deco-float var(--deco-duration,5s) ease-in-out var(--deco-delay,0ms) var(--deco-iteration,infinite)}.theme-decoration.drift{animation:theme-deco-drift var(--deco-duration,6s) ease-in-out var(--deco-delay,0ms) var(--deco-iteration,infinite)}.theme-decoration.spin{animation:theme-deco-spin var(--deco-duration,9s) linear var(--deco-delay,0ms) var(--deco-iteration,infinite)}.theme-decoration.pulse{animation:theme-deco-pulse var(--deco-duration,4s) ease-in-out var(--deco-delay,0ms) var(--deco-iteration,infinite)}.theme-decoration.glow{animation:theme-deco-glow var(--deco-duration,4s) ease-in-out var(--deco-delay,0ms) var(--deco-iteration,infinite)}.theme-decoration.breathe{animation:theme-deco-breathe var(--deco-duration,5s) ease-in-out var(--deco-delay,0ms) var(--deco-iteration,infinite)}@keyframes theme-deco-float{50%{translate:0 calc(var(--deco-amplitude,10) * -1px)}}@keyframes theme-deco-drift{50%{translate:calc(var(--deco-amplitude,10) * 1px) 0}}@keyframes theme-deco-spin{to{transform:translate(-50%,-50%) rotate(360deg)}}@keyframes theme-deco-pulse{50%{opacity:.45;transform:translate(-50%,-50%) scale(calc(1 + var(--deco-amplitude,10) / 200))}}@keyframes theme-deco-glow{50%{filter:drop-shadow(0 0 calc(var(--deco-amplitude,10) * .5px) var(--quiz-theme-accent))}}@keyframes theme-deco-breathe{50%{transform:translate(-50%,-50%) scale(calc(1 + var(--deco-amplitude,10) / 300))}}
  .setup,.game,.finish{height:100%;overflow:auto;background:var(--app-background);background-image:var(--app-background-pattern);color:var(--text-primary)}
  .header{display:flex;gap:1rem;padding:1rem;flex-wrap:wrap}
  .panel{max-width:52rem;margin:1rem auto;padding:2rem;background:var(--surface);border-radius:1rem}
  h1{margin-top:0}.hint{opacity:.8}.quiz-name{padding:1rem;background:var(--surface-light);border-radius:.5rem}
  .team-row{display:flex;gap:.75rem;margin:.75rem 0}.team-row .input{flex:1}
  .start{margin-top:1.5rem;width:100%;font-size:1.2rem;padding:1rem}
  .error{margin-top:1rem;padding:1rem;border-radius:.5rem;background:#7d2525;color:white}
  .game{display:grid;grid-template-columns:minmax(0,1fr) 22rem;gap:1rem;padding:1rem}
  .question{background:var(--surface);border-radius:1rem;padding:1.5rem;display:flex;flex-direction:column;min-height:calc(100vh - 2rem)}
  .topline{display:flex;justify-content:space-between;font-size:1.25rem}.topline strong{font-size:2rem;color:var(--primary)}
  .question h1{font-size:clamp(1.6rem,3vw,3rem);margin:1rem 0}.question-image{max-height:40vh;max-width:100%;object-fit:contain;margin:1rem auto}
  .answers{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem;margin-top:auto}.answer{padding:1.05rem;background:var(--surface-light);border-radius:.75rem;font-size:1.2rem;display:grid;grid-template-columns:2.35rem 1fr;gap:.7rem;align-items:center}.answer-letter,.projector-answer-letter{display:grid;place-items:center;min-width:2.2rem;min-height:2.2rem;border-radius:50%;background:linear-gradient(145deg,#ff9a3c,#f45a1c);color:white;font-weight:900;box-shadow:0 3px 10px rgba(0,0,0,.2);border:2px solid rgba(255,255,255,.25)}.answer-text,.projector-answer-text{min-width:0}
  .control{position:sticky;top:1rem;align-self:start;max-height:calc(100vh - 2rem);overflow:auto;z-index:5;pointer-events:auto;background:var(--surface);border-radius:1rem;padding:1rem;display:flex;flex-direction:column;gap:.75rem}.control h2{margin-top:0}
  .team-button{padding:1rem;border:2px solid transparent;border-radius:.75rem;background:var(--surface-light);color:var(--text-primary);display:flex;justify-content:space-between;font-size:1rem;cursor:pointer}.team-button.selected{border-color:var(--primary);background:var(--primary);color:white}
  
  .control-title-row{display:flex;align-items:center;justify-content:space-between;gap:.5rem}.control-title-row h2{margin:0}.menu-btn{font-size:.78rem}.grading-hint{opacity:.75;margin:.25rem 0}.grading-question{max-width:1000px;margin:.45rem auto;padding:.8rem;background:var(--surface);border-radius:.8rem}.grade-team-grid{max-width:1100px;margin:1rem auto 7rem;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}.grade-team-card{background:var(--surface);border-radius:.7rem;padding:.7rem;font-size:.9rem}.grade-team-head{display:flex;justify-content:space-between;gap:1rem;margin-bottom:.8rem}.grade-actions{display:flex;gap:.6rem}.grade-actions .btn{flex:1;padding:.65rem}.grade-ok,.grade-no{padding:1rem;border-radius:.6rem;text-align:center;font-weight:700}.grading-footer{align-items:center}.operator-nav{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem;margin:.25rem 0 .5rem}.operator-nav .btn{padding:.8rem}.actions{margin-top:auto;display:flex;flex-direction:column;gap:.75rem}.nav-buttons{display:grid;grid-template-columns:1fr 1fr;gap:.5rem}.actions .btn{padding:1rem}.flow-status{padding:.75rem;border-radius:.6rem;background:var(--surface-light);text-align:center;font-size:.9rem}.auto-advance{font-size:.8rem;opacity:.75;text-align:center}.auto-advance input{margin-right:.4rem}.result-message{padding:.8rem;border-radius:.6rem;background:var(--surface-light);text-align:center;font-weight:600}.attempts{font-size:.85rem;opacity:.75;text-align:center}.shortcut-hint{font-size:.72rem;opacity:.55;text-align:center;margin:0}.correct{background:#2e7d32;color:white}.wrong{background:#8b3030;color:white}.next{margin-top:.5rem}.finish-game{opacity:.8}.transfer{background:var(--primary);color:white;font-weight:700}.projector-next{margin-top:1rem;font-size:1.4rem;font-weight:700}.operator-media-status{padding:.65rem 1rem;border-radius:.6rem;background:var(--surface-light);opacity:.8;text-align:center}
  .finish{padding:3rem 1rem}.finish h1{text-align:center}.scores{max-width:40rem;margin:2rem auto;background:var(--surface);border-radius:1rem;overflow:hidden}.score-row{display:flex;justify-content:space-between;gap:.8rem;padding:var(--score-pad,1rem) calc(var(--score-pad,1rem) * 1.5);border-bottom:1px solid var(--surface-light);font-size:var(--score-font,1.2rem);line-height:1.12}.score-row span{min-width:0;overflow-wrap:anywhere}.score-row strong{font-size:calc(var(--score-font,1.2rem) * 1.16);flex:0 0 auto}.final-award{display:inline-flex;width:1.6rem;height:1.6rem;vertical-align:middle;margin-right:.3rem}.final-award svg{width:100%;height:100%;fill:currentColor}.final-award.c1{color:#f6c344}.final-award.c2{color:#c7cbd3}.final-award.c3{color:#b8784a}.score-row.leader{font-weight:800;background:color-mix(in srgb,var(--primary) 10%,var(--surface))}.score-row.leader strong{font-size:calc(var(--score-font,1.2rem) * 1.2)}.score-row{animation:final-score-reveal .55s ease both}.score-row:nth-child(1){animation-delay:.15s}.score-row:nth-child(2){animation-delay:.45s}.score-row:nth-child(3){animation-delay:.75s}.score-row:nth-child(4){animation-delay:1.05s}.score-row:nth-child(5){animation-delay:1.35s}@keyframes final-score-reveal{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
  @media(max-height:800px){.game .control{gap:.35rem;padding:.65rem}.game .control .btn{padding:.42rem .5rem;font-size:.78rem}.game .team-button{padding:.55rem}.game .question{padding:.8rem}.game .question h1{font-size:clamp(1.15rem,2.4vw,2rem)}.game .answer{padding:.55rem;font-size:.9rem}}
  @media(max-height:650px){.game .control{gap:.22rem;padding:.4rem}.game .control h2{font-size:.95rem}.game .control p,.game .control label,.game .control small{font-size:.7rem}.game .control .btn{padding:.34rem .42rem;font-size:.7rem}.game .question h1{font-size:clamp(1rem,2vw,1.65rem)!important}.game .team-button{padding:.4rem}.game .compact-game-actions .btn{padding:.4rem}.game .question{padding:.55rem}}
  @media(max-width:55rem){.game{grid-template-columns:1fr}.question{min-height:auto}.control{position:relative;top:auto;max-height:none;min-height:20rem}.answers{margin-top:1rem}}
  @media(max-width:55rem){.grade-team-grid{grid-template-columns:1fr}}
  @media(max-width:35rem){.answers{grid-template-columns:1fr}.panel{margin:.5rem;padding:1rem}.paper-setting-grid{grid-template-columns:1fr}}

  .mode-row{display:flex;gap:.75rem;margin:.75rem 0 1.5rem}.mode-button{flex:1;padding:.9rem;border:2px solid transparent;border-radius:.7rem;background:var(--surface-light);color:var(--text-primary);cursor:pointer}.mode-button.active{border-color:var(--primary);background:var(--primary);color:white}.control-head{display:flex;align-items:center;justify-content:space-between}.control-head h2{margin:0}.mode-hint{font-size:.85rem;opacity:.75;margin:.25rem 0}.team-button:disabled{opacity:.45;cursor:not-allowed}
  .blocks-summary{margin:1rem 0;padding:1rem;background:var(--surface-light);border-radius:.75rem;display:flex;flex-direction:column;gap:.4rem}.blocks-summary div{font-size:.9rem}
  .paper-settings{margin:1rem 0;padding:1rem;background:var(--surface-light);border-radius:.75rem}.paper-setting-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.75rem;margin:1rem 0}.paper-setting-grid label{display:flex;flex-direction:column;gap:.35rem;font-size:.85rem}/* v1.3.10: the check box and the name of a tour always sit in ONE row (box on the left, name next to it) */
  .paper-round-option{display:flex!important;flex-direction:row!important;align-items:center;gap:.65rem;margin:.5rem 0;line-height:1.3;cursor:pointer}
  .paper-round-option > input[type="checkbox"]{flex:none;display:inline-block!important;width:1.2rem!important;height:1.2rem!important;margin:0!important}.paper-break{height:100%;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:2rem;background:var(--app-background);color:var(--text-primary)}.paper-card{width:min(60rem,95%);background:var(--surface);border-radius:1rem;padding:2rem;text-align:center}.paper-actions{display:flex;gap:.75rem;justify-content:center;flex-wrap:wrap}.paper-options{width:min(55rem,100%);display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem;margin:.5rem auto}.paper-options>div{padding:.6rem;text-align:left;background:var(--surface-light);border-radius:.5rem}.paper-option-letter{display:inline-grid;place-items:center;min-width:2rem;height:2rem;margin-right:.45rem;border-radius:50%;background:linear-gradient(145deg,#ff9a3c,#f45a1c);color:#fff;font-weight:900;vertical-align:middle;box-shadow:0 2px 8px rgba(0,0,0,.18)}.paper-answer-mode{opacity:.7}.paper-nav{display:flex;justify-content:center;gap:.75rem;margin-top:1rem}.paper-status{font-size:2rem;text-align:center;padding:1rem;background:var(--surface-light);border-radius:.75rem}.paper-grading{min-height:100vh;padding:1rem;background:var(--app-background);color:var(--text-primary);box-sizing:border-box}.paper-grading>header{display:flex;justify-content:space-between;align-items:center;gap:1rem;max-width:1100px;margin:auto}.grading-timer{font-size:2rem}.grade-list{max-width:1000px;margin:.65rem auto 6rem;display:flex;flex-direction:column;gap:.55rem}.grade-row{background:var(--surface);border-radius:.65rem;padding:.65rem;font-size:.9rem}.grade-row h3{font-size:1rem;margin:.2rem 0}.grade-row .expected{font-size:.78rem}.grade-actions .btn{padding:.5rem .65rem}.expected{opacity:.75;font-size:.9rem}.grade-actions{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center}.grade-actions .points-input{width:6rem}.grading-footer{position:fixed;bottom:0;left:15rem;right:0;background:var(--surface);padding:.75rem 1rem;display:flex;justify-content:center;gap:1rem;flex-wrap:wrap;box-shadow:0 -5px 20px rgba(0,0,0,.2)}.team-tabs{display:flex;gap:.4rem;flex-wrap:wrap}.team-tabs .active{outline:2px solid var(--primary)}
  .round-break{position:relative;isolation:isolate;height:100%;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:2rem;background:var(--app-background);background-image:var(--app-background-pattern);color:var(--text-primary)}.round-break-bg{position:absolute;inset:0;z-index:-1;background-image:linear-gradient(90deg,rgba(0,0,0,.5),rgba(0,0,0,.2),rgba(0,0,0,.42)),var(--intro-image);background-size:cover;background-position:center}.round-break-card{width:min(52rem,95%);background:var(--surface);border-radius:1rem;padding:2rem;text-align:center;box-shadow:0 12px 40px rgba(0,0,0,.25)}.round-label{opacity:.7;text-transform:uppercase;letter-spacing:.08em}.round-break-card h1{font-size:clamp(2rem,5vw,4rem)}.round-answers{max-width:42rem;margin:1rem auto 2rem;text-align:left;display:flex;flex-direction:column;gap:.6rem}.round-answers li{padding:.8rem 1rem;background:var(--surface-light);border-radius:.5rem}

  .paper-grading-plan{margin:1rem 0;padding:1rem;background:var(--surface);border-radius:.75rem}.paper-grading-plan label{display:flex;flex-direction:column;gap:.4rem;font-weight:600}
  .paper-team-checker{max-width:1100px;margin:1rem auto;padding:1rem;background:var(--surface);border-radius:1rem;border:1px solid color-mix(in srgb,var(--primary) 12%,transparent);box-shadow:0 8px 24px rgba(0,0,0,.08)}.paper-team-title{display:flex;justify-content:space-between;align-items:center;gap:1rem;margin-bottom:.8rem}.paper-team-title span{opacity:.7;font-weight:650}.paper-team-tabs{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:.65rem}.paper-team-tab{min-height:4.4rem;border:1px solid color-mix(in srgb,var(--primary) 12%,var(--surface-light));background:var(--surface-light);color:inherit;border-radius:.8rem;padding:.7rem;text-align:left;cursor:pointer;display:grid;grid-template-columns:auto 1fr;column-gap:.55rem;align-items:center;transition:transform .15s ease,box-shadow .15s ease,border-color .15s ease}.paper-team-tab:hover{transform:translateY(-2px);box-shadow:0 7px 18px rgba(0,0,0,.1)}.paper-team-tab span{font-size:1.35rem;color:var(--primary);grid-row:span 2}.paper-team-tab small{opacity:.62}.paper-team-tab.active{border-color:var(--primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--primary) 18%,transparent)}.paper-team-tab.checked{background:color-mix(in srgb,var(--primary) 11%,var(--surface-light))}.paper-team-tab.checked span{color:var(--primary)}
  .paper-question-check-list{max-width:1100px;margin:1rem auto 7rem;display:flex;flex-direction:column;gap:.7rem}.paper-question-check{display:grid;grid-template-columns:3rem minmax(0,1fr) auto;align-items:center;gap:1rem;background:var(--surface);border:1px solid var(--surface-light);border-radius:.9rem;padding:1rem;box-shadow:0 4px 14px rgba(0,0,0,.05)}.paper-question-check.checked{border-color:color-mix(in srgb,var(--primary) 38%,var(--surface-light));background:color-mix(in srgb,var(--primary) 5%,var(--surface))}.paper-q-number{width:2.5rem;height:2.5rem;border-radius:50%;display:grid;place-items:center;background:var(--surface-light);font-weight:800}.paper-q-body h3{margin:0 0 .35rem;line-height:1.3}.paper-q-actions{display:flex;gap:.45rem;justify-content:flex-end;flex-wrap:wrap}.grading-footer-info{display:flex;align-items:center;padding:.65rem 1rem;background:var(--surface-light);border-radius:.7rem}.paper-q-actions .grade-result{min-width:10rem;text-align:center}.blitz-stake-check{display:inline-flex;align-items:center;gap:.25rem;padding:.4rem .55rem;border:1px dashed var(--primary);border-radius:.55rem;font-size:.72rem;font-weight:800;white-space:nowrap}
  .reveal-question-image{max-width:min(900px,90%);max-height:32vh;object-fit:contain;margin:1rem auto;border-radius:.75rem}.reveal-question-text{font-size:clamp(1.4rem,3vw,2.4rem);margin:1rem auto;max-width:52rem}.revealed-answer{margin:1.25rem auto;padding:1rem;max-width:58rem;background:var(--surface-light);border-radius:1rem}.revealed-label{font-size:.85rem;text-transform:uppercase;letter-spacing:.08em;opacity:.7;margin-bottom:.6rem}.reveal-option{padding:.75rem 1rem;margin:.4rem 0;border-radius:.6rem;background:var(--surface)}.reveal-correct{background:var(--primary);color:white;box-shadow:0 0 0 2px var(--primary)}.reveal-answer-image{display:block;max-width:100%;max-height:40vh;object-fit:contain;margin:1rem auto;border-radius:.75rem}.projector-express-repeat.question-image-screen{position:relative;min-height:100vh;justify-content:flex-end;padding-bottom:4vh}.projector-express-repeat.question-image-screen>.projector-reveal-question-image{position:fixed;inset:0;z-index:0}.projector-express-repeat.question-image-screen>p,.projector-express-repeat.question-image-screen>h1{position:relative;z-index:2}.projector-express-repeat.question-image-screen>h2.projector-question-bottom{position:relative;z-index:3;width:min(94vw,1400px);box-sizing:border-box;margin:auto auto 0;padding:clamp(.8rem,1.7vw,1.5rem) clamp(1rem,2.2vw,2rem);border:1px solid rgba(255,255,255,.26);border-radius:1rem;background:rgba(12,16,24,.38);backdrop-filter:blur(9px) saturate(.9);-webkit-backdrop-filter:blur(9px) saturate(.9);box-shadow:0 10px 35px rgba(0,0,0,.22);text-align:center;text-shadow:0 2px 9px rgba(0,0,0,.85);max-width:94vw}.projector-reveal-question-image{position:fixed;inset:0;z-index:0;display:block;width:100vw;height:100vh;max-width:none;max-height:none;object-fit:cover;object-position:center;filter:brightness(.58);border-radius:0}.projector-revealed{width:min(1100px,95%);display:flex;flex-direction:column;gap:.7rem;align-items:stretch}.projector-revealed>div:first-child{text-transform:uppercase;letter-spacing:.08em;opacity:.7}.projector-revealed img{position:fixed;inset:0;z-index:0;display:block;width:100vw;height:100vh;max-width:none;max-height:none;object-fit:cover;object-position:center;filter:brightness(.58);margin:0;border-radius:0}.projector-revealed .projector-answer{margin:0}.projector-paper-reveal-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(.45rem,1.2vw,1rem);width:min(1100px,95%);margin:.5rem auto}.projector-paper-reveal-options>.projector-answer{min-width:0;min-height:clamp(3.2rem,8vh,6rem);box-sizing:border-box}.projector-answer-reveal-media{display:block;width:min(850px,86vw);max-height:32vh;object-fit:contain;margin:.7rem auto;background:rgba(0,0,0,.35);border-radius:.7rem}.projector-reveal-media{width:min(900px,90%);max-height:34vh;margin:.75rem auto;object-fit:contain;background:#000}.paper-status{border:2px solid transparent}.paper-phase-locked{border-color:var(--primary)}

  .projector-help{margin:1rem 0;padding:1rem 1.25rem;background:var(--surface-light);border-radius:.8rem;line-height:1.55}.projector-help ol{margin:.5rem 0 0;padding-left:1.5rem}.projector-help li{margin:.45rem 0}.projector-video{width:min(1000px,90%);height:auto;max-height:48vh;object-fit:contain;object-position:center;background:#000;border-radius:1rem}.projector-audio{width:min(700px,90%)}.projector-video-preroll{position:relative;min-height:100vh;display:flex;align-items:center;justify-content:center}.projector-video-preroll-stage{position:relative;width:100%;height:100vh;display:flex;align-items:center;justify-content:center;background:var(--app-background);overflow:hidden}.projector-video-preroll-player{position:relative;z-index:1;width:100%;height:100%;max-height:100vh;object-fit:contain;border-radius:0}.projector-video-caption{position:static;align-self:center;margin:.15rem 0 0;padding:.35rem .7rem;border-radius:.5rem;background:rgba(0,0,0,.58);color:#fff;font-size:clamp(.75rem,1.2vw,1rem)!important;z-index:3}.paper-submission-projector{min-height:100vh;width:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;box-sizing:border-box;padding:3rem;background-color:var(--app-background);background-size:cover;background-position:center;color:white}.paper-submission-projector h1{font-size:clamp(3rem,8vw,7rem);margin:.2em}.paper-submission-projector p{font-size:clamp(1.5rem,3vw,3rem);max-width:90%;font-weight:700}.paper-option-boolean{grid-template-columns:minmax(0,1fr)!important}.paper-option-boolean .paper-option-text{justify-content:center;font-weight:700}.projector-video-question-overlay{position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:clamp(.35rem,1vh,.8rem);padding:4vh 4vw 4vh;box-sizing:border-box;background:none;color:#fff;pointer-events:none}.projector-video-question-frame{width:max-content;max-width:min(92vw,1400px);max-height:46vh;overflow:hidden;box-sizing:border-box;padding:clamp(.7rem,1.4vw,1.5rem);display:flex;flex-direction:column;align-items:center;gap:clamp(.35rem,1vh,.8rem);text-align:center;border:var(--quiz-video-overlay-border-width,1px) solid color-mix(in srgb,var(--quiz-video-overlay-border,#fff) var(--quiz-video-overlay-border-opacity,28%),transparent);border-radius:var(--quiz-video-overlay-radius,18px);background:color-mix(in srgb,var(--quiz-video-overlay-bg,#000) var(--quiz-video-overlay-opacity,38%),transparent);-webkit-backdrop-filter:blur(var(--quiz-video-overlay-blur,14px));backdrop-filter:blur(var(--quiz-video-overlay-blur,14px));box-shadow:0 18px var(--quiz-video-overlay-shadow-blur,40px) color-mix(in srgb,#000 var(--quiz-video-overlay-shadow-opacity,30%),transparent);color:var(--quiz-video-overlay-text,#fff)}.projector-video-question-frame h1{margin:0;max-width:100%;line-height:1.08;color:var(--quiz-video-overlay-text,#fff);text-shadow:none}.projector-video-question-overlay .projector-answers{max-width:1100px}.compact-game-actions{display:grid;grid-template-columns:1fr 1fr;gap:.45rem;margin-top:.7rem}.compact-game-actions .btn{padding:.7rem .55rem}
.projector-media-play{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:20;padding:1rem 1.4rem;border:2px solid rgba(255,255,255,.75);border-radius:.9rem;background:rgba(0,0,0,.82);color:#fff;font-size:clamp(1rem,2vw,1.5rem);font-weight:900;cursor:pointer;box-shadow:0 10px 35px rgba(0,0,0,.45)}
  .setup-music-hint{margin:.75rem 0;padding:.7rem .9rem;border-radius:.7rem;background:color-mix(in srgb,var(--primary) 9%,var(--surface));border:1px solid color-mix(in srgb,var(--primary) 18%,transparent);font-size:.85rem}.projector-pause-overlay{position:fixed!important;inset:0!important;z-index:2147483647!important;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background:rgba(0,0,0,.16);color:var(--quiz-theme-text,#fff);font-family:var(--quiz-theme-font-title,var(--quiz-theme-font-ui,inherit));text-shadow:0 2px 12px rgba(0,0,0,.8);backdrop-filter:blur(2px);padding:4vh 5vw;box-sizing:border-box}.projector-pause-overlay .pause-kicker{font-size:clamp(1rem,2vw,1.8rem);letter-spacing:.2em;font-weight:800;opacity:.7;margin:0}.projector-pause-overlay h1{font-size:clamp(5rem,14vw,11rem);margin:.1em}.projector.paused > :not(.projector-pause-overlay):not(audio):not(.theme-decorations):not(.projector-theme-background-video){visibility:hidden!important}.projector.paused > .theme-decorations{visibility:visible!important}.projector{position:fixed;inset:0;width:100vw;height:100vh;min-height:100vh;background:var(--app-background);color:var(--text-primary);display:flex;flex-direction:column;padding:0;box-sizing:border-box;overflow:hidden}.projector-header{display:flex;justify-content:space-between;gap:1rem;font-size:1.3rem;opacity:.9;line-height:1.2}.projector-content{position:relative;flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center}.round-info-grid{width:min(1000px,92vw);display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1rem;margin:0 auto 1.5rem} .round-info-grid-adaptive{width:min(1120px,94vw);grid-template-columns:repeat(4,minmax(0,1fr));gap:clamp(.55rem,1.2vw,1rem);align-items:stretch}.round-info-grid-adaptive .round-info-card{min-width:0;display:flex;flex-direction:column;justify-content:center;min-height:clamp(6rem,11vh,8rem);padding:clamp(.7rem,1.3vw,1.2rem);box-sizing:border-box}.round-info-grid-adaptive .round-info-card span{font-size:clamp(.72rem,1.05vw,.95rem);white-space:normal}.round-info-grid-adaptive .round-info-card strong{font-size:clamp(1.45rem,3vw,2.65rem);overflow-wrap:anywhere}.round-info-grid-adaptive .round-info-card strong small{font-size:.48em;font-weight:700;opacity:.72}.round-info-grid-adaptive .round-info-card strong.positive{color:var(--primary)}.round-info-grid-adaptive.round-info-grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}.round-intro-screen{padding:clamp(.5rem,2vw,2rem);box-sizing:border-box;overflow:auto}.round-intro-screen .round-break-card{width:min(1160px,96vw);max-width:100%;box-sizing:border-box}.round-intro-screen .round-info-grid{margin-bottom:clamp(.8rem,1.5vw,1.4rem)}.round-info-grid>div{padding:1rem 1.25rem;border-radius:1rem;background:var(--surface);border:1px solid color-mix(in srgb,var(--primary) 14%,var(--surface-light));box-shadow:0 7px 20px rgba(0,0,0,.08)}.round-info-grid span{display:block;font-size:.9rem;opacity:.68;margin-bottom:.35rem}.round-info-grid strong{display:block;font-size:clamp(1.35rem,2.5vw,2.2rem);line-height:1.15}.round-intro-extra{max-width:1000px;font-size:clamp(1.05rem,1.7vw,1.5rem);line-height:1.35;white-space:pre-line}.round-intro-screen .round-intro-rules{max-width:1000px}.round-intro-screen .round-label{font-size:clamp(1.1rem,2vw,1.7rem);font-weight:800}.round-intro-screen h1{margin-bottom:1.5rem}@media(max-width:900px){.round-info-grid-adaptive{grid-template-columns:repeat(2,minmax(0,1fr))}.round-info-grid-adaptive.round-info-grid-3{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:520px){.round-info-grid-adaptive{grid-template-columns:1fr}.round-info-grid-adaptive.round-info-grid-3{grid-template-columns:1fr}.round-info-grid-adaptive .round-info-card{min-height:4.8rem}}@media(max-width:800px){.round-info-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:.6rem}.round-info-grid>div{padding:.7rem}.round-info-grid span{font-size:.75rem}}.projector-content h1{font-size:clamp(2.5rem,6vw,6rem);max-width:90%;margin:0 0 3rem}.projector-content p{font-size:1.5rem}.projector-image{display:block;max-width:min(94vw,1400px);max-height:58vh;width:auto;height:auto;object-fit:contain;object-position:center;margin:0 auto 1rem}.projector-image.media-companion{width:min(94vw,1400px);height:62vh;max-height:62vh;object-fit:contain}.projector-answers{width:min(1100px,95%);display:grid;grid-template-columns:repeat(2,1fr);gap:.65rem}.projector-answer{padding:.8rem 1rem;text-align:left;background:var(--surface);border-radius:1rem;font-size:clamp(1.2rem,2vw,2rem)}.projector-answer.correct-answer{background:var(--primary);color:white;box-shadow:0 0 0 3px var(--primary);animation:correct-flash .85s ease-in-out 2}.projector-answer.correct-answer span{color:white}.projector-answer span{font-weight:700;margin-right:1rem;color:var(--primary)}@keyframes correct-flash{0%,100%{opacity:1}50%{opacity:.35}}.reveal-answer-flash{display:block;animation:correct-flash .85s ease-in-out 2}.projector-correct.tf-answer-only{font-size:clamp(2.4rem,7vw,6rem);margin:auto;text-align:center}.projector-correct.tf-answer-only strong{display:block}.projector-teams{display:flex;flex-wrap:wrap;gap:.75rem}.projector-team{flex:1;min-width:140px;background:var(--surface);padding:.9rem 1rem;border-radius:.7rem;display:flex;justify-content:space-between}.projector-team.selected{outline:3px solid var(--primary)}
  @media(max-width:55rem){.projector-answers{grid-template-columns:1fr}.projector{padding:1rem}}
  @media(max-width:720px){.paper-question-check{grid-template-columns:2.5rem 1fr}.paper-q-actions{grid-column:1 / -1;justify-content:stretch}.paper-q-actions .btn{flex:1}.grading-footer-info{order:-1;width:100%;justify-content:center}.paper-team-tabs{grid-template-columns:1fr 1fr}}


  .wizard-step{display:flex;gap:.85rem;align-items:flex-start;margin:1.25rem 0 .75rem;padding:1rem 1.1rem;border:1px solid color-mix(in srgb,var(--primary) 12%,transparent);border-radius:1rem;background:linear-gradient(135deg,var(--surface),var(--surface-light));box-shadow:0 7px 20px rgba(0,0,0,.05)}
  .wizard-step h2{margin:0 0 .2rem}.wizard-step p{margin:0;opacity:.68;font-size:.86rem}.wizard-number{flex:0 0 2rem;height:2rem;border-radius:50%;display:grid;place-items:center;background:var(--primary);color:#fff;font-weight:800}.wizard-load{width:100%;padding:1rem;font-size:1.05rem}.loaded-pack{border-left:4px solid var(--primary);margin-top:.65rem}.wizard-warning{padding:.8rem 1rem;margin-top:.65rem;border-radius:.7rem;background:var(--surface-light);opacity:.7}
  .projector-final{width:min(1050px,94vw);height:min(92vh,900px);margin:auto;text-align:center;display:flex;flex-direction:column;justify-content:center;box-sizing:border-box}.projector-final h1{font-size:clamp(1.8rem,calc(var(--score-font,2rem) * 1.55),4.5rem);margin:.15rem 0 .7rem;flex:0 0 auto}.projector-final table{width:100%;border-collapse:collapse;background:var(--surface);border-radius:1rem;overflow:hidden;font-size:var(--score-font,1.5rem);table-layout:fixed}.projector-final th,.projector-final td{padding:var(--score-pad,.75rem) calc(var(--score-pad,.75rem) * 1.1);border-bottom:1px solid var(--surface-light);text-align:left;overflow-wrap:anywhere}.projector-final .projector-score-table,.projector-final .projector-round-history{flex:0 1 auto}.projector-final th:first-child,.projector-final td:first-child,.projector-final th:last-child,.projector-final td:last-child{text-align:center}.projector-final th:first-child,.projector-final td:first-child{width:13%}.projector-final th:last-child,.projector-final td:last-child{width:18%}.projector-final th:nth-child(2),.projector-final td:nth-child(2){width:69%;overflow-wrap:anywhere}.projector-final>p:last-child{opacity:.7;margin-top:1rem}.projector-final tr.final-leader{font-weight:800;background:color-mix(in srgb,var(--primary) 10%,var(--surface))}.projector-final tr{animation:final-projector-reveal .55s ease both}.projector-final tr:nth-child(2){animation-delay:.15s}.projector-final tr:nth-child(3){animation-delay:.45s}.projector-final tr:nth-child(4){animation-delay:.75s}.projector-final tr:nth-child(5){animation-delay:1.05s}.projector-final-scores{width:min(900px,94vw);margin:1.2rem auto 0}.projector-final-score-row{font-size:var(--score-font,1.2rem);padding:var(--score-pad,1rem) calc(var(--score-pad,1rem) * 1.5);animation:final-projector-reveal .55s ease both}.projector-final-score-row:nth-child(1){animation-delay:.15s}.projector-final-score-row:nth-child(2){animation-delay:.45s}.projector-final-score-row:nth-child(3){animation-delay:.75s}.projector-final-score-row:nth-child(4){animation-delay:1.05s}.projector-final-score-row:nth-child(5){animation-delay:1.35s}.projector-final-team{display:flex;align-items:center;min-width:0;gap:.35rem;overflow-wrap:anywhere}.projector-final-place{flex:0 0 auto}.projector-final-award{display:inline-flex;width:1.7rem;height:1.7rem;flex:0 0 1.7rem;align-items:center;justify-content:center}.projector-final-award svg{width:100%;height:100%;display:block}.projector-final-award.gold{color:#f6c344}.projector-final-award.silver{color:#c7cbd3}.projector-final-award.bronze{color:#b8784a}.projector-final-team-name{min-width:0;overflow-wrap:anywhere}.projector-final-score-row strong{font-size:calc(var(--score-font,1.2rem) * 1.2);flex:0 0 auto}@keyframes final-projector-reveal{from{opacity:0;transform:translateX(-20px)}to{opacity:1;transform:none}}
  .corner-timer{position:fixed;right:1rem;top:1rem;z-index:50;padding:.45rem .7rem;border-radius:.7rem;background:color-mix(in srgb,var(--surface) 94%,transparent);border:1px solid color-mix(in srgb,var(--primary) 20%,var(--surface-light));box-shadow:0 5px 18px rgba(0,0,0,.16);font-weight:800;font-variant-numeric:tabular-nums;pointer-events:none}
  .paper-question-checker{max-width:1100px;margin:1rem auto 7rem}.paper-grading-scroll-layout{display:flex;flex-direction:column;gap:.45rem;align-items:stretch;min-height:0}.paper-question-tabs{display:flex;gap:.55rem;flex-wrap:wrap;margin-bottom:1rem;padding:.7rem;border-radius:1rem;background:var(--surface-light)}.paper-question-tab{min-width:5.5rem;padding:.65rem .75rem;border:1px solid transparent;border-radius:.7rem;background:var(--surface);color:inherit;cursor:pointer;display:flex;flex-direction:column;gap:.15rem;align-items:center}.paper-question-tab span{font-size:1.15rem;font-weight:800}.paper-question-tab small{font-size:.68rem;opacity:.7}.paper-question-tab.active{border-color:var(--primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--primary) 14%,transparent)}.paper-question-tab.checked{background:color-mix(in srgb,var(--primary) 12%,var(--surface));}.paper-question-check{margin:0;min-height:0}.paper-check-scroll{max-height:13rem;min-height:12rem;overflow-y:auto;overflow-x:hidden;padding-right:.35rem;overscroll-behavior:contain;scroll-behavior:smooth}.paper-question-slider-rail{position:sticky;top:1rem;align-self:start;height:calc(100vh - 18rem);min-height:20rem;background:var(--surface-light);border-radius:.8rem;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.7rem;padding:.5rem}.paper-slider-label{font-size:.72rem;text-align:center;writing-mode:horizontal-tb}.paper-question-range-vertical{writing-mode:vertical-lr;direction:rtl;width:2rem;height:calc(100% - 3rem);min-height:15rem;cursor:pointer}

  /* v40 visual polish */
  .setup{padding-bottom:2rem}.panel{border:1px solid color-mix(in srgb,var(--primary) 13%,transparent);box-shadow:0 18px 50px rgba(0,0,0,.12);backdrop-filter:blur(8px)}
  .panel>h1{font-size:clamp(2rem,4vw,3rem);letter-spacing:-.03em;margin-bottom:.35rem}.panel>h2{margin-top:1.4rem;margin-bottom:.55rem}.quiz-name{padding:.75rem 1rem;border-radius:.7rem;background:var(--surface-light);border-left:4px solid var(--primary)}
  .mode-row{background:var(--surface-light);padding:.35rem;border-radius:.9rem;box-shadow:inset 0 1px 2px rgba(0,0,0,.08)}.mode-button{border:1px solid transparent;transition:all .2s ease;box-shadow:none}.mode-button:hover{transform:translateY(-1px)}.mode-button.active{box-shadow:0 6px 18px color-mix(in srgb,var(--primary) 25%,transparent)}
  .game .control{font-size:clamp(.72rem,1vw,.95rem)}.game .control .btn{padding:.55rem .65rem;line-height:1.05}.game .team-button{min-height:2.4rem}.answer-mode-hint{font-weight:800;opacity:.78;text-align:center;margin:.15rem 0 .4rem}.control{border-left:1px solid color-mix(in srgb,var(--primary) 12%,transparent);box-shadow:-8px 0 30px rgba(0,0,0,.06)}.control-title-row{padding-bottom:.65rem;border-bottom:1px solid var(--surface-light)}.control-title-row h2{font-size:1.25rem}
  .team-button{position:relative;overflow:hidden;border:1px solid color-mix(in srgb,var(--primary) 12%,var(--surface-light));box-shadow:0 3px 10px rgba(0,0,0,.07);transition:all .18s ease}.team-button:hover:not(:disabled){transform:translateY(-2px);box-shadow:0 7px 18px rgba(0,0,0,.12)}.team-button.selected{box-shadow:0 8px 22px color-mix(in srgb,var(--primary) 28%,transparent)}
  .correct.btn,.primary-action{box-shadow:0 7px 18px rgba(46,125,50,.18)}.wrong.btn{box-shadow:0 7px 18px rgba(139,48,48,.14)}.next.btn,.start.btn{box-shadow:0 8px 20px color-mix(in srgb,var(--primary) 22%,transparent)}
  .question{border-radius:1rem;box-shadow:0 15px 40px rgba(0,0,0,.09);border:1px solid color-mix(in srgb,var(--primary) 10%,transparent)}.question h1{font-size:clamp(1.5rem,3vw,2.5rem);line-height:1.18}.topline strong{font-variant-numeric:tabular-nums;min-width:3.5rem;text-align:center;padding:.35rem .6rem;border-radius:.55rem;background:var(--surface-light)}
  .answer{border:1px solid color-mix(in srgb,var(--primary) 8%,var(--surface-light));border-radius:.7rem;transition:transform .15s ease,box-shadow .15s ease}.answer:hover{transform:translateX(3px);box-shadow:0 5px 14px rgba(0,0,0,.08)}
  .flow-status,.result-message{border:1px solid color-mix(in srgb,var(--primary) 10%,transparent);box-shadow:0 3px 12px rgba(0,0,0,.05)}
  .paper-card,.round-break-card{box-shadow:0 20px 60px rgba(0,0,0,.18);border:1px solid color-mix(in srgb,var(--primary) 12%,transparent)}
  .paper-status{font-variant-numeric:tabular-nums;box-shadow:inset 0 2px 8px rgba(0,0,0,.06)}
  @keyframes soft-pulse{0%,100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--primary) 0%,transparent)}50%{box-shadow:0 0 0 7px color-mix(in srgb,var(--primary) 10%,transparent)}}
  .selected{animation:soft-pulse 1.8s ease-in-out infinite}
  @media (prefers-reduced-motion:reduce){.selected{animation:none}.btn,.team-button,.mode-button,.answer{transition:none}}

  /* v42 interface redesign */
  .section-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:1rem;margin-top:1.35rem}.section-heading h2{margin:0 0 .2rem}.section-heading p{margin:0;opacity:.65;font-size:.88rem}.section-heading.compact{margin-top:1.7rem}
  .mode-card-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:.8rem;margin:.75rem 0 1.35rem}.mode-card{position:relative;display:grid;grid-template-columns:auto 1fr;column-gap:.7rem;text-align:left;padding:1rem;border:1px solid color-mix(in srgb,var(--primary) 10%,var(--surface-light));border-radius:1rem;background:linear-gradient(145deg,var(--surface),var(--surface-light));color:var(--text-primary);cursor:pointer;box-shadow:0 5px 16px rgba(0,0,0,.06);transition:transform .18s ease,box-shadow .18s ease,border-color .18s ease}.mode-card:hover{transform:translateY(-3px);box-shadow:0 12px 28px rgba(0,0,0,.11)}.mode-card.active{border-color:var(--primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--primary) 16%,transparent),0 12px 28px color-mix(in srgb,var(--primary) 15%,transparent)}.mode-icon{grid-row:span 3;width:2.5rem;height:2.5rem;display:grid;place-items:center;border-radius:.8rem;background:color-mix(in srgb,var(--primary) 11%,var(--surface));font-size:1.25rem}.mode-card.active .mode-icon{background:var(--primary);color:white}.mode-card-title{font-weight:800;font-size:1rem}.mode-card-desc{font-size:.78rem;line-height:1.35;opacity:.68;margin-top:.2rem}.mode-card-grid-small{grid-template-columns:repeat(2,1fr);margin-bottom:1.4rem}.compact-card{min-height:5.4rem}
  .paper-settings-modern{overflow:hidden;padding:0!important;background:transparent!important}.settings-hero{display:flex;justify-content:space-between;align-items:center;gap:1rem;padding:1.15rem 1.25rem;border-radius:1.1rem;background:linear-gradient(135deg,color-mix(in srgb,var(--primary) 14%,var(--surface)),var(--surface));border:1px solid color-mix(in srgb,var(--primary) 16%,transparent);box-shadow:0 10px 28px rgba(0,0,0,.08)}.settings-kicker{font-size:.68rem;font-weight:800;letter-spacing:.13em;opacity:.6}.settings-hero h3{margin:.25rem 0}.settings-hero p{margin:0;max-width:48rem;opacity:.7;font-size:.86rem}.settings-badge{width:3.2rem;height:3.2rem;display:grid;place-items:center;border-radius:1rem;background:var(--primary);color:white;font-size:1.5rem;box-shadow:0 8px 20px color-mix(in srgb,var(--primary) 25%,transparent)}.modern-grid{grid-template-columns:repeat(2,minmax(0,1fr));margin-top:1rem}.setting-card{display:flex;gap:.8rem;min-width:0;padding:1rem;border:1px solid color-mix(in srgb,var(--primary) 9%,var(--surface-light));border-radius:1rem;background:var(--surface);box-shadow:0 6px 18px rgba(0,0,0,.055)}.setting-card-wide{grid-column:1/-1}.setting-icon{flex:0 0 2.5rem;height:2.5rem;display:grid;place-items:center;border-radius:.8rem;background:var(--surface-light);font-size:1.2rem}.setting-main{min-width:0;display:flex;flex-direction:column;gap:.25rem}.setting-main strong{font-size:.92rem}.setting-main>span{font-size:.76rem;opacity:.62}.segmented{display:flex;gap:.35rem;margin-top:.45rem;padding:.25rem;border-radius:.65rem;background:var(--surface-light)}.segmented button,.preset-row button{border:0;border-radius:.5rem;padding:.42rem .62rem;background:transparent;color:inherit;cursor:pointer;font-weight:650}.segmented button{flex:1}.segmented button.active,.preset-row button.active{background:var(--primary);color:white;box-shadow:0 3px 9px color-mix(in srgb,var(--primary) 22%,transparent)}.setting-number{width:100%;box-sizing:border-box;padding:.55rem .7rem;border:1px solid color-mix(in srgb,var(--primary) 13%,var(--surface-light));border-radius:.65rem;background:var(--surface-light);color:inherit;font-size:1.15rem;font-weight:750}.preset-row{display:flex;flex-wrap:wrap;gap:.25rem}.preset-row button{font-size:.74rem;background:var(--surface-light);padding:.35rem .55rem}
  .question-split{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(20rem,66vh) minmax(12rem,1fr);gap:1.25rem;min-height:clamp(32rem,78vh,56rem);align-items:stretch}.question-video-pane{min-width:0;min-height:0;display:flex;align-items:center;justify-content:center;background:#000;border-radius:1rem;overflow:hidden;box-shadow:inset 0 0 0 1px rgba(255,255,255,.08)}.question-video-pane .video{width:100%;height:100%;max-height:none;object-fit:contain;border-radius:0;margin:0}.question-text-pane{min-width:0;min-height:0;display:flex;flex-direction:column;justify-content:flex-start;overflow:auto;padding:1rem 1rem .5rem}.question-text-pane h1{margin-top:0}.question-text-pane .answers{width:100%}.alarm-audio{display:none}.operator-audio-engine{position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none}.team-version-badge{position:fixed;right:.75rem;top:.65rem;z-index:30;padding:.3rem .55rem;border:1px solid color-mix(in srgb,var(--primary) 15%,var(--surface-light));border-radius:999px;background:color-mix(in srgb,var(--surface) 92%,transparent);backdrop-filter:blur(8px);font-size:.68rem;opacity:.7;pointer-events:none}
  @media(max-width:900px){.mode-card-grid{grid-template-columns:1fr}.mode-card-grid-small{grid-template-columns:1fr}.modern-grid{grid-template-columns:1fr}.question-split{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(12rem,60vh) minmax(12rem,1fr);min-height:auto}.question-video-pane{min-height:12rem}.question-text-pane{padding:.5rem 0}.alarm-audio{display:none}.operator-audio-engine{position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none}.team-version-badge{position:absolute}}
  @media(prefers-reduced-motion:reduce){.mode-card,.segmented button,.preset-row button{transition:none}}

.switch-line{display:flex;gap:.5rem;align-items:center;margin-top:.45rem;font-weight:700}.switch-line input{width:1.15rem;height:1.15rem}.reveal-rounds{margin-top:1rem;padding-top:.8rem;border-top:1px solid var(--surface-light)}.reveal-rounds h3{margin:.2rem 0}.expected strong{display:inline-block;padding:.3rem .55rem;border-radius:.45rem;background:color-mix(in srgb,var(--primary) 14%,var(--surface));color:var(--primary);font-weight:900}

  .round-intro-rules{max-width:900px;margin:1rem auto;padding:1rem 1.2rem;border-radius:1rem;background:var(--surface-light);font-size:clamp(1rem,1.7vw,1.5rem);line-height:1.35}.round-intro-text{max-width:58rem;margin:1rem auto;font-size:clamp(1.05rem,1.8vw,1.55rem);line-height:1.4}.three-plus-one-example{display:flex;gap:.55rem;justify-content:center;align-items:center;flex-wrap:wrap;margin-top:1rem}.three-plus-one-example span{padding:.5rem .7rem;border-radius:.6rem;background:var(--surface);font-weight:900}.three-plus-one-example b{padding:.5rem .7rem;border-radius:.6rem;background:var(--primary);color:#fff}
  .projector-content.answer-reveal-image-mode>h1,.projector-content.answer-reveal-image-mode>.projector-answers,.projector-content.answer-reveal-image-mode>.projector-correct,.projector-content.answer-reveal-image-mode>.projector-answering-team,.projector-content.answer-reveal-image-mode>.projector-first-result,.projector-content.answer-reveal-image-mode>.projector-next{visibility:hidden!important}.projector-content.answer-reveal-image-mode .projector-question-bg{position:fixed!important;inset:0!important;background-size:cover!important;background-position:center!important}.projector-correct-answer-fullscreen{align-items:flex-end!important;justify-content:center!important;padding:2rem 2rem 5vh!important}.projector-correct-answer-content{position:relative!important;left:auto!important;right:auto!important;bottom:auto!important;width:min(94vw,80rem)!important;max-height:38vh;overflow:auto;padding:1rem 1.25rem!important;background:rgba(8,12,20,.76)!important;border:1px solid rgba(255,255,255,.3);border-radius:1rem!important;box-sizing:border-box}.projector-correct-answer-content h1{position:relative;z-index:4;display:block!important;visibility:visible!important;opacity:1!important;color:#fff!important;font-size:clamp(1.5rem,3.2vw,3.2rem)!important}.projector-correct-answer-content p{font-size:clamp(1rem,1.9vw,1.8rem)!important;margin:.65rem 0 0!important}.projector-manual-help{margin:.6rem 0 1rem;padding:.8rem 1rem;border:1px solid var(--surface-light);border-radius:.65rem;background:var(--surface);line-height:1.5}.projector-manual-help kbd{display:inline;padding:0;border:0;border-radius:0;background:transparent;color:inherit;font:inherit;font-weight:700;box-shadow:none;white-space:nowrap}.operator-plan-card{margin:1rem 0;padding:1rem;border:1px solid color-mix(in srgb,var(--primary) 14%,var(--surface-light));border-radius:1rem;background:var(--surface);box-shadow:0 6px 18px rgba(0,0,0,.05)}.operator-plan-card p{margin:.25rem 0 .6rem;opacity:.7;font-size:.85rem}.operator-reveal{margin-top:.8rem}.round-check-grid{display:flex;flex-direction:column;gap:.35rem;margin-top:.5rem}.setup-projector-help{margin:1rem 0}.final-round-table{overflow:hidden;margin:1rem auto;max-width:1100px}.final-round-table table{width:100%;color:#151515;background:#fff;border-collapse:collapse;table-layout:fixed;font-size:var(--score-font,1rem)}.final-round-table th{background:var(--quiz-theme-accent,var(--primary));color:var(--quiz-theme-accent-text,#fff)}.final-round-table td{background:#fff;color:#151515}.final-round-table th,.final-round-table td{white-space:normal;word-break:normal;overflow-wrap:normal;padding:var(--score-pad,.65rem) calc(var(--score-pad,.65rem) * 1.1);overflow-wrap:anywhere;border-bottom:1px solid var(--surface-light);text-align:center}.final-round-table th:first-child,.final-round-table td:first-child{text-align:left}.final-results-wrap{display:flex;flex-direction:column;gap:1rem}.final-results-wrap h2{margin:.25rem 0}.projector-round-history-wrap{margin-top:1.5rem}.projector-round-history{margin-bottom:1.25rem}.projector-round-history th,.projector-round-history td{text-align:center!important;overflow-wrap:anywhere}.intermediate-card{max-width:900px;margin:3rem auto}.mini-scores{max-width:900px;margin:1rem auto;max-height:72vh;overflow:hidden}.reveal-comment-display{margin-top:1rem;padding:.9rem 1rem;border-radius:.8rem;background:rgba(255,255,255,.08);backdrop-filter:blur(8px);line-height:1.45;white-space:pre-line}.reveal-options{margin-bottom:.7rem}.reveal-option{display:flex;gap:.7rem;align-items:center}.reveal-option .answer-letter{display:inline-grid;place-items:center;min-width:2rem;height:2rem;border-radius:.5rem;background:var(--primary);color:#fff;font-weight:900}.projector-hint{font-size:clamp(.9rem,1.6vw,1.4rem);margin:.1rem 0;opacity:.82}.projector-correct-answer-fullscreen{position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;background-size:100% 100%,contain;background-repeat:no-repeat;background-color:#000;background-position:center;color:#fff;text-align:center;padding:2rem;box-sizing:border-box}.projector-correct-answer-content{width:min(80rem,100%);padding:1.5rem;background:rgba(0,0,0,.24);backdrop-filter:blur(3px);border-radius:1rem;text-shadow:0 2px 10px #000}.projector-correct-answer-content h1{font-size:clamp(2.5rem,7vw,6rem);margin:0}.projector-correct-answer-content p{font-size:clamp(1.2rem,2.7vw,2.4rem);white-space:pre-line;margin:1rem 0 0}.projector-answers.progressive-answer-grid .projector-answer{visibility:hidden}.projector-answers.progressive-answer-grid .projector-answer.frame-visible{visibility:visible}.projector-answers.progressive-answer-grid .projector-answer.answer-placeholder .projector-answer-text{visibility:hidden}.projector-answers.progressive-answer-grid .projector-answer .projector-answer-letter{visibility:hidden}.projector-answers.progressive-answer-grid .projector-answer.text-visible .projector-answer-letter{visibility:visible}.projector-content.reveal-fullscreen > *{visibility:hidden}.projector-content.reveal-fullscreen .projector-revealed{visibility:visible;position:fixed;inset:0;z-index:20;width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#000}.projector-reveal-full-image{display:block;position:absolute;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;object-fit:contain;object-position:center;border-radius:0;box-shadow:none}.projector-content.reveal-fullscreen .projector-revealed > .revealed-label,.projector-content.reveal-fullscreen .projector-revealed > .projector-answer,.projector-content.reveal-fullscreen .projector-revealed > .projector-correct{visibility:hidden} .projector-content.reveal-fullscreen .projector-revealed{z-index:21;gap:1rem}.projector-content.reveal-fullscreen .projector-revealed > .reveal-answer-flash{position:relative;z-index:22;display:block;color:#fff;font-size:clamp(2rem,6vw,5rem);text-align:center;text-shadow:0 2px 10px #000}.projector-content.reveal-fullscreen .projector-revealed > .projector-reveal-comment{z-index:22}.projector-content.reveal-fullscreen .projector-revealed > .projector-reveal-media{display:none}.projector-reveal-comment{position:absolute;left:3vw;right:3vw;bottom:3vh;padding:clamp(.8rem,1.5vw,1.5rem) clamp(1rem,2vw,2rem);box-sizing:border-box;border:1px solid rgba(255,255,255,.22);border-radius:1.1rem;background:rgba(15,15,15,.38);backdrop-filter:blur(14px) saturate(.85);box-shadow:0 12px 45px rgba(0,0,0,.35);color:#fff;font-size:clamp(1rem,2vw,2rem);line-height:1.35;text-align:left;white-space:pre-line;z-index:5}.projector-content{overflow:hidden;justify-content:center;padding:.5rem;gap:.45rem;box-sizing:border-box;max-height:100%;width:100%}.projector-content h1{margin:.35rem 0 .55rem;max-height:22vh;overflow:hidden;line-height:1.05}.projector-image{max-height:54vh;max-width:96vw}.projector-image.media-companion{height:auto;max-height:40vh}.projector-video{width:100vw;height:100vh;max-height:100vh;max-width:100vw;object-fit:contain}.projector-answers{flex-shrink:1;max-height:42vh;overflow:hidden}.projector-answer-letter{display:grid!important;place-items:center;width:2.55rem;height:2.55rem;min-width:2.55rem;min-height:2.55rem;margin:0!important;border-radius:50%;background:linear-gradient(145deg,#ffad45,#f45a1c)!important;color:#fff!important;font-weight:900;box-shadow:0 3px 10px rgba(0,0,0,.2);border:2px solid rgba(255,255,255,.25)}.projector-answer-text{min-width:0;color:inherit!important}.projector-answer span{margin:0}.team-attempted-badge{align-self:center;padding:.35rem .6rem;border-radius:.5rem;background:color-mix(in srgb,var(--primary) 12%,var(--surface-light));font-size:.78rem;font-weight:700}.round-next-overlay{position:fixed!important;right:1.25rem;bottom:1.25rem;z-index:10000;min-width:min(360px,calc(100vw - 2.5rem));padding:1rem 1.5rem!important;font-size:1.15rem;font-weight:900;box-shadow:0 10px 35px rgba(0,0,0,.28)}.round-reveal-actions,.reveal-actions-overlay{position:fixed!important;left:15rem;right:1rem;bottom:1rem;z-index:2147483000!important;display:flex;justify-content:center;align-items:center;gap:.75rem;flex-wrap:wrap;padding:.6rem;border-radius:1rem;background:rgba(12,16,24,.88);backdrop-filter:blur(12px);box-shadow:0 8px 32px rgba(0,0,0,.4);pointer-events:auto}.round-reveal-actions .round-next-overlay{position:static!important;min-width:min(360px,calc(100vw - 3rem))}.round-reveal-actions .btn,.reveal-actions-overlay .btn{position:relative!important;z-index:2147483001!important;min-height:3.1rem;}.paper-pause-btn{position:fixed;right:1rem;top:1rem;z-index:50;font-weight:800}.paper-pause-btn.paused{background:var(--primary);color:#fff}.projector-answer.correct-answer .projector-answer-letter{background:var(--primary)!important;color:#fff!important}
  .mode-rules-panel{margin:1rem 0;padding:1.25rem 1.4rem;border:1px solid color-mix(in srgb,var(--primary) 20%,var(--surface-light));border-radius:1rem;background:var(--surface-light)}
  .mode-rules-title{font-size:1.15rem;font-weight:800;margin-bottom:.35rem}.mode-rules-intro{margin:.25rem 0 .8rem;opacity:.75}.mode-rules-panel ol{margin:.5rem 0 0;padding-left:1.5rem}.mode-rules-panel li{margin:.45rem 0;line-height:1.45}.first-stop-btn{width:100%;font-size:1.2rem;font-weight:900;background:var(--primary);color:#fff}.first-team-row{display:flex;flex-direction:column;gap:.4rem}.first-team-row .team-button{width:100%}.first-team-row.attempted .team-button{opacity:.5}.first-team-actions{display:grid;grid-template-columns:1fr 1fr;gap:.4rem}.standard-team-actions{display:flex;flex-direction:column;gap:.35rem}.standard-grade-buttons{display:grid;grid-template-columns:1fr 1fr;gap:.35rem}.standard-next-inline,.standard-next-team{font-weight:800}.compact-game-actions{display:grid;grid-template-columns:1fr 1fr;gap:.45rem;margin-top:.7rem}.compact-game-actions .btn{padding:.7rem .55rem}.projector-presentation{min-height:100vh;box-sizing:border-box;padding:5vh 6vw;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;background:var(--app-background)}.projector-presentation h1{font-size:clamp(3rem,7vw,7rem);margin:.2em 0}.presentation-kicker{font-size:clamp(1rem,2vw,1.6rem);letter-spacing:.15em;opacity:.7;text-transform:uppercase}.presentation-meta{font-size:clamp(1.5rem,3vw,3rem);opacity:.85}.presentation-rules{max-width:1200px;text-align:left;font-size:clamp(1.1rem,1.8vw,1.8rem);line-height:1.45}.presentation-rules li{margin:.55rem 0}.presentation-operator{min-height:100%;display:grid;place-items:center;padding:2rem;background:var(--app-background)}.presentation-operator-card{width:min(900px,94vw);padding:2rem;background:var(--surface);border-radius:1rem}.presentation-operator-card ol{line-height:1.5}.presentation-operator-card li{margin:.5rem 0}

  /* v1.0.82: финальные правила вывода на проектор имеют приоритет над старыми стилями. */
  .projector{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;min-height:100vh!important;padding:0!important;margin:0!important;overflow:hidden!important;border-radius:0!important}
  .projector button,.projector input,.projector select,.projector textarea{display:none!important;visibility:hidden!important;pointer-events:none!important}
  .projector-question-bg{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;background-size:cover!important;background-position:center!important}
  .projector-content > .projector-reveal-question-image{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;object-fit:cover!important;object-position:center!important;filter:brightness(.58);border-radius:0!important;z-index:0!important}
  .projector-revealed > img{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;object-fit:cover!important;object-position:center!important;filter:brightness(.58);border-radius:0!important;z-index:0!important}
  .projector-content > :not(.projector-question-bg):not(.projector-reveal-question-image),.projector-revealed > :not(img){position:relative;z-index:2}
  .projector-video-preroll,.projector-video-preroll-stage{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;min-height:100vh!important;padding:0!important;border-radius:0!important}
  .projector-video-preroll-player,.projector-video{width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;border-radius:0!important;object-fit:contain!important}

  /* Projection output is passive: all operator controls stay in the host window. */
  .projector button,.projector input,.projector select,.projector textarea{display:none!important;visibility:hidden!important;pointer-events:none!important}
  .projector-correct,.projector-answering-team,.projector-first-result,.projector-next,.projector-tour-score-title,.projector-tour-scores{position:fixed;left:3vw;right:3vw;bottom:3vh;z-index:100;box-sizing:border-box;margin:0!important;text-align:center;text-shadow:0 2px 10px rgba(0,0,0,.9)}
  .projector-correct{padding:1rem 1.5rem;border:1px solid rgba(255,255,255,.25);border-radius:1rem;background:rgba(5,8,15,.76);backdrop-filter:blur(10px);font-size:clamp(1.5rem,3vw,3rem);line-height:1.15}
  .projector-content.reveal-fullscreen .projector-revealed{align-items:center!important;justify-content:flex-end!important;padding-bottom:4vh!important}
  .projector-content.reveal-fullscreen .projector-revealed>.projector-reveal-comment{position:relative!important;left:auto!important;right:auto!important;bottom:auto!important;width:min(94vw,1300px);margin:0!important}
  .round-finished-layout{width:min(92vw,1200px);padding:0;border:0;border-radius:0;background:transparent;backdrop-filter:none;box-shadow:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:clamp(.45rem,1.5vh,1.2rem);margin:auto;text-align:center}
  .round-finished-kicker{margin:0;font-size:clamp(.85rem,1.7vw,1.4rem);font-weight:800;letter-spacing:.22em;opacity:.78}
  .round-finished-number{margin:0;font-size:clamp(1.25rem,3vw,2.7rem);font-weight:750;letter-spacing:.1em;color:#ffd58a}
  .round-finished-projector h1.round-finished-name{font-size:clamp(2.5rem,7vw,6.5rem);line-height:1.02;margin:0;max-width:100%;overflow-wrap:anywhere;text-wrap:balance}
  .round-finished-label{margin:0;font-size:clamp(1rem,2.5vw,2rem);font-weight:900;letter-spacing:.28em;text-transform:uppercase}

  .projector-content.answer-revealing{justify-content:flex-end!important;padding-bottom:4vh!important;gap:clamp(.25rem,.7vh,.7rem)!important}
  .projector-content.answer-revealing>h1{max-height:15vh!important;margin:0!important;font-size:clamp(1.5rem,3.2vw,3.1rem)!important}
  .projector-content.answer-revealing>.projector-answers{max-height:28vh!important}
  .projector-content.answer-revealing>.projector-correct{position:static!important;left:auto!important;right:auto!important;bottom:auto!important;width:min(94vw,1300px);margin:0!important}
  .operator-media-error{padding:.7rem .85rem;border:1px solid #c45a46;border-radius:.65rem;background:rgba(196,90,70,.12);color:var(--text-primary);font-size:.82rem;line-height:1.4}

  .projector-content.question-image-screen{justify-content:flex-end!important;padding:1rem 1.25rem 4vh!important;gap:.55rem!important}
  .projector-content.question-image-screen>.projector-question-bottom,.projector-video-question-overlay>.projector-question-bottom,.projector-express-repeat>.projector-question-bottom{position:relative;z-index:3;width:min(94vw,1400px);box-sizing:border-box;margin:auto auto 0!important;padding:clamp(.8rem,1.7vw,1.5rem) clamp(1rem,2.2vw,2rem)!important;border:1px solid rgba(255,255,255,.26);border-radius:1rem;background:rgba(12,16,24,.38);backdrop-filter:blur(9px) saturate(.9);-webkit-backdrop-filter:blur(9px) saturate(.9);box-shadow:0 10px 35px rgba(0,0,0,.22);text-align:center;text-shadow:0 2px 9px rgba(0,0,0,.85);max-width:94vw}
  .projector-content.question-image-screen>.projector-answers{position:relative;z-index:3;margin:0 auto;max-height:30vh}
  .projector-content.question-image-screen>.answer-mode-hint{position:relative;z-index:3;margin:0 auto}
.operator-projector-fullscreen{position:fixed;right:1rem;top:1rem;z-index:2147483646;padding:.75rem 1rem;border:1px solid rgba(255,255,255,.25);border-radius:.75rem;background:#172033;color:#fff;font-weight:800;box-shadow:0 6px 24px rgba(0,0,0,.3);cursor:pointer}.operator-projector-fullscreen:hover{background:#263b60}.round-finished-projector{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;min-height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;box-sizing:border-box!important;overflow:hidden!important;z-index:2147483000!important}.round-finished-projector .round-finished-layout{width:min(92vw,1200px);height:100%;margin:auto;display:flex;align-items:center;justify-content:center;flex-direction:column}

/* v1.1.5: apply role-specific line-height to actual projector captions and controls. */
.projector.theme-active .projector-content p,
.projector.theme-active .projector-content .round-label,
.projector.theme-active .projector-content .round-intro-extra,
.projector.theme-active .projector-content .finish-hint,
.projector.theme-active .projector-content .presentation-kicker,
.projector.theme-active .projector-content .presentation-meta,
.projector.theme-active .projector-content .round-info-card span,
.projector.theme-active .projector-content .paper-answer-mode {
  line-height: var(--quiz-theme-line-height-meta, var(--quiz-theme-line-height, 1.2));
}
.projector.theme-active .projector-content button,
.projector.theme-active .projector-content .instructions {
  line-height: var(--quiz-theme-line-height-ui, var(--quiz-theme-line-height, 1.2));
}
.projector.theme-active .projector-content .answer,
.projector.theme-active .projector-content .projector-answers,
.projector.theme-active .projector-content .intermediate-table {
  line-height: var(--quiz-theme-line-height-answer, var(--quiz-theme-line-height, 1.2));
}


  /* v1.3.2: control buttons must stay reachable at any window size or display scale. #app does not scroll, so
     the screens that hold buttons scroll themselves and keep their button bars pinned to the bottom edge. */
  .round-break{overflow-y:auto;align-items:safe center;justify-content:safe center}
  .presentation-operator{height:100%;overflow-y:auto;place-items:safe center;box-sizing:border-box}
  .presentation-operator-card,.round-break-card{max-width:100%;box-sizing:border-box}
  .presentation-operator .paper-actions,.round-break .paper-actions:not(.reveal-actions-overlay){position:sticky;bottom:0;z-index:20;padding:.7rem 0 .4rem;background:linear-gradient(to top,var(--app-background) 70%,transparent)}
  /* the fixed "next" bar covers the lower edge, so leave room for it under the scrolling content */
  .round-break:has(.round-reveal-actions,.reveal-actions-overlay,.round-next-overlay){padding-bottom:7rem}
  .round-reveal-actions,.reveal-actions-overlay{max-width:calc(100vw - 16rem);box-sizing:border-box}
  .round-next-overlay{max-width:calc(100vw - 2.5rem)}
  @media (max-height:760px){
    .presentation-operator{padding:1rem}
    .presentation-operator-card h1{font-size:clamp(1.5rem,6vh,2.6rem);margin:.2em 0}
    .presentation-operator-card ol{line-height:1.3;font-size:.95rem}
    .round-break{padding:1rem}
    .round-reveal-actions .btn,.reveal-actions-overlay .btn{min-height:2.6rem}
  }
  @media (max-height:720px){
    /* main game screen: the control panel scrolls on its own, so keep it as tall as the window allows */
    .game{padding:.5rem;gap:.5rem}
    .game .control{top:.5rem;max-height:calc(100vh - 1rem)}
    .game .question{min-height:calc(100vh - 1rem)}
  }
  @media (max-height:560px){
    .presentation-operator-card ol{font-size:.85rem}
    .round-break{padding:.6rem}
    .round-reveal-actions,.reveal-actions-overlay{padding:.35rem;gap:.4rem}
  }
  .projector-video-loading{position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:center;color:#fff;font-size:clamp(1.2rem,3vw,2.4rem);font-weight:800;background:#000}

  /* v1.3.7: answer windows (multiple choice and true/false) and the info cards of the tour intro are DARK semi-transparent
     "glass" panels with a slightly blurred background, so white text reads well on any background picture.
     The lit correct answer stays solid. */
  .projector .projector-answer:not(.correct-answer),
  .projector .round-info-grid > div{
    background:rgba(10,14,22,.64)!important;color:#fff!important;
    -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
    border:1px solid rgba(255,255,255,.26);box-shadow:0 8px 24px rgba(0,0,0,.22);
    text-shadow:0 1px 2px rgba(0,0,0,.45);
  }
  /* v1.11: the box with the feature of the tour ("Особенность «3 + 1»", "×2") is a glass panel like the info cards above it */
  .projector .round-intro-rules{
    background:rgba(10,14,22,.64)!important;color:#fff!important;
    -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
    border:1px solid rgba(255,255,255,.26);box-shadow:0 8px 24px rgba(0,0,0,.22);
    text-shadow:0 1px 2px rgba(0,0,0,.45);
  }
  .projector .round-intro-rules p,.projector .round-intro-rules b:not(.three-plus-one-example b){color:#fff!important}
  .projector .round-intro-rules .three-plus-one-example span{background:rgba(255,255,255,.16);color:#fff}
  .projector .projector-answer:not(.correct-answer) *,
  .projector .round-info-grid > div *{color:#fff!important}
  .projector .round-info-grid > div strong.positive{color:#9be7b0!important}

  /* v1.3.6: the question over a picture sits in a compact translucent frame at the bottom (at most ~21% of the height)
     and the answer windows below it are capped too, so the main part of the picture stays visible. */
  .projector-content.question-image-screen>.projector-question-bottom,
  .projector-express-repeat.question-image-screen>h2.projector-question-bottom{
    font-size:var(--image-question-size,3.6vh)!important;line-height:1.15!important;max-height:21vh;overflow:hidden;
    padding:clamp(.45rem,1.2vh,.9rem) clamp(.8rem,1.8vw,1.5rem)!important;text-wrap:balance;
    background:rgba(12,16,24,.46);-webkit-backdrop-filter:blur(7px);backdrop-filter:blur(7px);
  }
  .projector-content.question-image-screen{padding-bottom:2.5vh!important;gap:.4rem!important}
  .projector-content.question-image-screen>.projector-answers{max-height:22vh;overflow:hidden;gap:.4rem}
  .projector-content.question-image-screen>.projector-answers .projector-answer{font-size:clamp(.9rem,3.2vh,2rem)!important;padding:.35rem .8rem;min-height:0}

  /* v1.3.8: grading of the paper sheets, one question at a time */
  .paper-grade-stage{display:flex;flex-direction:column;align-items:center;gap:1rem;width:min(60rem,100%);margin:0 auto;padding:.5rem 0 1rem}
  .grade-card,.grade-team-done{width:100%;box-sizing:border-box;padding:1.2rem 1.5rem 1.3rem;border:1px solid var(--btn-border-color,rgba(0,0,0,.16));border-radius:1rem;background:var(--surface);color:var(--text-primary);box-shadow:0 12px 34px rgba(0,0,0,.14)}
  .grade-card-meta{display:flex;justify-content:space-between;gap:1rem;font-size:.95rem;opacity:.85}
  .grade-progress{height:.45rem;margin:.55rem 0 .9rem;border-radius:999px;background:color-mix(in srgb,var(--primary) 16%,transparent);overflow:hidden}
  .grade-progress>div{height:100%;background:var(--primary);transition:width .2s ease}
  .grade-question{margin:.2rem 0 .8rem;font-size:clamp(1.3rem,2.6vw,2.1rem);line-height:1.2}
  .grade-expected{padding:.7rem .9rem;border-radius:.7rem;background:color-mix(in srgb,#2f9e5b 14%,transparent);font-size:clamp(1.05rem,2vw,1.5rem)}
  .grade-stake{display:flex;align-items:center;gap:.5rem;margin-top:.8rem;font-size:1.05rem}
  .grade-already{margin:.7rem 0 0;font-size:.95rem;opacity:.85}
  .grade-buttons{display:grid;grid-template-columns:1fr 1fr;gap:.9rem;margin-top:1.1rem}
  .grade-buttons .btn{min-height:4.2rem;font-size:clamp(1.15rem,2.2vw,1.6rem);font-weight:800}
  .grade-team-done .grade-buttons{grid-template-columns:1fr 1fr}
  .grade-buttons .grade-correct{background:#2f9e5b;border-color:#2f9e5b;color:#fff}
  .grade-buttons .grade-wrong{background:#d8453b;border-color:#d8453b;color:#fff}
  .grade-secondary{display:flex;justify-content:center;margin-top:.8rem}
  .paper-grading kbd{display:inline-block;margin-left:.4rem;padding:.05rem .4rem;border:1px solid currentColor;border-radius:.35rem;font:700 .72em/1.5 ui-monospace,monospace;opacity:.8}
  .grade-team-done{text-align:center}
  .grade-done-icon{width:3.6rem;height:3.6rem;margin:0 auto .4rem;border-radius:50%;background:#2f9e5b;color:#fff;font-size:2.2rem;line-height:3.6rem}
  .grade-strip{display:flex;flex-wrap:wrap;justify-content:center;gap:.35rem}
  .grade-dot{min-width:2.1rem;height:2.1rem;padding:0 .3rem;border:1px solid var(--btn-border-color,rgba(0,0,0,.25));border-radius:.5rem;background:var(--surface);color:var(--text-primary);font-weight:700;cursor:pointer}
  .grade-dot.ok{background:#2f9e5b;border-color:#2f9e5b;color:#fff}
  .grade-dot.no{background:#d8453b;border-color:#d8453b;color:#fff}
  .grade-dot.current{outline:3px solid var(--primary);outline-offset:1px}
  .grading-keys{font-size:.85rem;opacity:.8}
  .grade-empty{padding:2rem;opacity:.7}
  @media (max-width:640px){.grade-buttons,.grade-team-done .grade-buttons{grid-template-columns:1fr}}
  /* the grading screen scrolls by itself (the footer is fixed) and gets compact on low windows */
  .paper-grading{height:100%;overflow-y:auto;padding-bottom:7.5rem}
  .paper-grading .paper-team-tab{min-height:3.1rem;padding:.4rem .7rem}
  @media (max-height:760px){
    .paper-grading{padding:.5rem .8rem 7rem}
    .paper-grading .grading-hint{display:none}
    .paper-grading>header h1{margin:.1rem 0;font-size:1.4rem}
    .paper-team-tab{min-height:2.7rem;padding:.35rem .6rem}
    .paper-team-tabs{grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:.4rem}
    .grade-card,.grade-team-done{padding:.8rem 1rem}
    .grade-question{font-size:clamp(1.1rem,2.2vw,1.6rem);margin:.1rem 0 .5rem}
    .grade-buttons .btn{min-height:3.2rem}
    .grading-footer{padding:.4rem .8rem}
  }
  @keyframes sound-hint-pulse{0%,100%{transform:translateX(-50%) scale(1)}50%{transform:translateX(-50%) scale(1.06)}}
  /* v1.3.10: the tours of the grading session: checked / being checked / still to check */
  .grade-rounds{display:flex;flex-wrap:wrap;gap:.7rem;width:100%;justify-content:center}
  .grade-round{flex:1 1 15rem;max-width:100%;box-sizing:border-box;padding:.6rem .75rem .7rem;border:2px solid var(--btn-border-color,rgba(0,0,0,.2));border-radius:.85rem;background:var(--surface);color:var(--text-primary)}
  .grade-round-head{display:grid;grid-template-columns:auto 1fr;column-gap:.55rem;align-items:center;margin-bottom:.5rem}
  .grade-round-head small{grid-column:2;opacity:.85;font-size:.8rem}
  .grade-round-badge{grid-row:span 2;display:inline-flex;align-items:center;justify-content:center;width:1.8rem;height:1.8rem;border-radius:50%;background:#9aa4b2;color:#fff;font-weight:900}
  .grade-round.done{border-color:#2f9e5b;background:color-mix(in srgb,#2f9e5b 14%,var(--surface))}
  .grade-round.done .grade-round-badge{background:#2f9e5b}
  .grade-round.current{border-color:var(--primary);background:color-mix(in srgb,var(--primary) 14%,var(--surface));box-shadow:0 0 0 3px color-mix(in srgb,var(--primary) 28%,transparent)}
  .grade-round.current .grade-round-badge{background:var(--primary)}
  .grade-round.pending{opacity:.78}
  /* v1.4: the window shown when a pack cannot be opened: made by a newer program (version conflict), another game type or damaged. */
  .pack-compat-backdrop{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(5,8,14,.74);backdrop-filter:blur(4px)}
  .pack-compat-modal{width:min(38rem,100%);max-height:90vh;overflow:auto;padding:1.6rem 1.8rem;border-radius:1rem;background:#1c2130;color:#fff;border:1px solid rgba(255,255,255,.18);box-shadow:0 20px 60px rgba(0,0,0,.55);text-align:center}
  .pack-compat-icon{width:3.2rem;height:3.2rem;margin:0 auto .8rem;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:1.9rem;font-weight:900;background:#ffb020;color:#1d1400}
  .pack-compat-modal h2{margin:0 0 .6rem;font-size:1.45rem;color:#fff}
  .pack-compat-modal p{margin:0 0 .9rem;opacity:.88;line-height:1.45;color:#fff}
  .pack-compat-details{margin:0 0 1.1rem;padding:.8rem 1rem;border-radius:.65rem;background:rgba(0,0,0,.3);text-align:left;white-space:pre-line;line-height:1.5;font-size:.98rem;color:#fff}
  .pack-compat-close{min-width:10rem}
  /* v1.4: black stage under the fullscreen question video (the video itself is <ProjectorQuestionVideo>). */
  .projector-video-stage{position:fixed;inset:0;background:#000;z-index:5;display:flex;align-items:center;justify-content:center}
  /* v1.5: the results screens: the table on the left, the buttons in the right column; the green "Продолжить игру" is the last one. */
  .results-screen{height:100%;display:grid;grid-template-columns:minmax(0,1fr) minmax(220px,300px);gap:1rem;padding:1rem;box-sizing:border-box;overflow:hidden}
  .results-main{min-width:0;overflow:auto;display:flex;align-items:flex-start;justify-content:center}
  .results-side{display:flex;flex-direction:column;gap:.75rem;min-height:0}
  .results-side .btn{width:100%}
  .results-continue-btn{margin-top:auto;min-height:4.2rem;font-size:1.25rem;font-weight:900;background:#1f9d55!important;border-color:#37c978!important;color:#fff!important;box-shadow:0 8px 24px rgba(31,157,85,.45)}
  .results-continue-btn:hover{background:#25b565!important}
  .round-reveal-actions .results-continue-btn{margin-top:0}
  /* v1.5: "Отвечает: команда" stands in the flow BELOW the answers (at about the distance the answers have from the question), not fixed over them. */
  .projector-content>.projector-answering-team{position:relative!important;left:auto!important;right:auto!important;bottom:auto!important;margin:clamp(.9rem,2.4vh,1.8rem) auto 0!important;z-index:auto!important}
  /* v1.5: the results table of the operator window has the design of the projector and is scaled to fit the screen. */
  .operator-results-stage{box-sizing:border-box;display:flex;align-items:center;justify-content:center;overflow:hidden;color:var(--quiz-theme-text,#fff);background:var(--quiz-theme-background,#101827);background-image:var(--quiz-theme-background-image,none);background-size:var(--quiz-theme-background-fit,cover);background-position:center;font-family:var(--quiz-theme-font-answer,var(--quiz-theme-font-ui,inherit))}
  .operator-results-stage-live{position:fixed;inset:0;z-index:20;padding:1rem 1rem 6.5rem}
  .operator-results-stage-inline{width:100%;height:100%;padding:1rem;border-radius:1rem}
  .operator-results-viewport{width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden}
  .operator-results-fit{flex:none;transform-origin:center center}
  .results-main{align-items:stretch}

  /* v1.3.11: classic counting of the sheets with an Excel table */
  .paper-excel-card{margin:1rem 0;padding:1rem 1.2rem;border:1px solid var(--btn-border-color,rgba(0,0,0,.18));border-left:5px solid var(--primary);border-radius:.9rem;background:var(--surface);color:var(--text-primary)}
  .paper-excel-head{display:flex;gap:.8rem;align-items:flex-start}
  .paper-excel-head>span{font-size:1.8rem;line-height:1}
  .paper-excel-head h3{margin:0 0 .25rem;font-size:1.1rem}
  .paper-excel-head p{margin:0;opacity:.85;line-height:1.4}
  .paper-excel-card .switch-line{display:flex;align-items:center;gap:.6rem;margin:.8rem 0 .5rem}
  .paper-excel-actions{display:flex;flex-wrap:wrap;align-items:center;gap:.8rem}
  .paper-excel-note{font-size:.85rem;opacity:.75}
  .paper-excel-help{margin-top:.8rem;padding:.6rem .8rem;border-radius:.7rem;background:color-mix(in srgb,var(--primary) 7%,transparent)}
  .paper-excel-help summary{cursor:pointer;font-weight:700}
  .paper-excel-help ol{margin:.6rem 0 .2rem;padding-left:1.3rem;line-height:1.5}
  .paper-excel-load{width:min(60rem,100%);box-sizing:border-box;margin:.6rem auto;padding:.8rem 1rem;border:2px dashed var(--primary);border-radius:.9rem;background:color-mix(in srgb,var(--primary) 6%,var(--surface));color:var(--text-primary)}
  .paper-excel-load-main{display:flex;flex-wrap:wrap;align-items:center;gap:.9rem}
  .paper-excel-load-main .btn{min-height:3rem;font-weight:800}
  .paper-excel-load-hint{flex:1 1 20rem;margin:0;font-size:.88rem;line-height:1.4;opacity:.85}
  .paper-excel-error{margin:.6rem 0 0;padding:.55rem .75rem;border-radius:.6rem;background:color-mix(in srgb,#d8453b 14%,transparent);color:inherit}
  .paper-excel-confirm{margin-top:.7rem;padding:.7rem .9rem;border-radius:.7rem;background:color-mix(in srgb,#e0902b 16%,transparent)}
  .paper-excel-confirm p{margin:.2rem 0}
  .paper-excel-confirm-buttons{display:flex;flex-wrap:wrap;gap:.6rem;margin-top:.6rem}
  .concert-needed { position: fixed; left: 50%; bottom: 1.2rem; transform: translateX(-50%); z-index: 80; display: flex; align-items: center; gap: .8rem; padding: .7rem 1rem; border-radius: .8rem; background: #7c2d12; color: #fff; box-shadow: 0 6px 20px rgba(0,0,0,.45); max-width: 90vw; }
  .concert-needed button { background: transparent; border: 0; color: inherit; cursor: pointer; font-size: 1rem; }
  .concert-start { margin: 0.8rem auto; display: flex; justify-content: center; }
  .projector-presentation{position:relative;isolation:isolate}
  .presentation-start-bg{position:absolute;inset:0;z-index:-1;background-size:cover;background-position:center;background-repeat:no-repeat}
  .presentation-start-bg::after{content:"";position:absolute;inset:0;background:linear-gradient(rgba(0,0,0,.35),rgba(0,0,0,.55))}
  .presentation-start-text{max-width:60rem;margin:1rem 0 0;font-size:clamp(1.1rem,2.4vw,2.2rem);line-height:1.4}
  .teams-screen-btn{display:flex;gap:.5rem;position:fixed;right:7rem;bottom:.8rem;z-index:60;box-shadow:0 4px 16px rgba(0,0,0,.35)}
  /* v1.14: the answer cards and letter badges of the team projector follow the visual theme exactly like the phone-game projector,
     so both games look the same with the same theme */
  .projector.theme-active .projector-answer{background:var(--quiz-theme-answer-bg,var(--quiz-theme-answer));color:var(--quiz-theme-answer-text);border-radius:var(--quiz-theme-radius);box-shadow:0 8px 22px rgba(0,0,0,.12)}
  .projector.theme-active .projector-answer.correct-answer{background:var(--primary);color:#fff}
  .projector.theme-active .projector-answer-letter,.projector.theme-active .answer-letter{background:var(--quiz-theme-accent);color:var(--quiz-theme-accent-text);border-color:color-mix(in srgb,var(--quiz-theme-accent) 70%,#fff 30%)}
  /* v1.14.2: every kind of text uses the font of its own role (the question used the title font, answers the interface font) */
  .projector.theme-active .projector-question-text{font-family:var(--quiz-theme-font-question,inherit);line-height:var(--quiz-theme-line-height-question,var(--quiz-theme-line-height,1.2))}
  .projector.theme-active .projector-answer,.projector.theme-active .projector-answer-text,.projector.theme-active .reveal-option,.projector.theme-active .projector-paper-reveal-options{font-family:var(--quiz-theme-font-answer,inherit);line-height:var(--quiz-theme-line-height-answer,var(--quiz-theme-line-height,1.2))}
  .projector.theme-active .projector-header,.projector.theme-active .projector-status,.projector.theme-active .projector-content>p,.projector.theme-active .projector-answering-team,.projector.theme-active .projector-next{font-family:var(--quiz-theme-font-meta,inherit)}
  .projector.theme-active .projector-answer.correct-answer{background:var(--quiz-theme-accent);color:var(--quiz-theme-accent-text)}
  .projector.theme-active .projector-reveal-comment{background:var(--quiz-theme-answer-bg,var(--quiz-theme-answer));color:var(--quiz-theme-answer-text);border-radius:var(--quiz-theme-radius);font-family:var(--quiz-theme-font-answer,inherit)}
</style>
