<script lang="ts">
  import { onMount } from "svelte";
  import { recordWarning } from "$stores/errorLogStore";
  import { getProjectorThemes } from "$lib/utils/projectorThemes";
  import type { GameData } from "$pages/Game.svelte";
  import { GameState, QuestionType, type Question } from "$api/models";
  import { formatImageUrl, formatMediaUrl, getNetworkInfo } from "$api/http";
  import QRCode from "qrcode";
  import Medal from "$assets/icons/medal.svg?component";
  import Crown from "$assets/icons/crown.svg?component";
  import { builtInThemes, installThemeFont, normalizeTheme, resolveThemeScreenKind, themeCss, themeScreen, type ThemeScreenKind } from "$lib/visualTheme";
  import { decorationMotion, screenTimelineMs } from "$lib/utils/themeMotion";
  import FinalResultsTable from "$components/FinalResultsTable.svelte";
  import PrizeWinnersScreen from "$components/PrizeWinnersScreen.svelte";
  import IntermediateResultsTable from "$components/IntermediateResultsTable.svelte";
import ConcertScreen from "$components/ConcertScreen.svelte";
import { boostAlarm } from "$lib/utils/alarmBoost";
import type { ConcertPayload } from "$stores/concertStore";

  type Snapshot = {
    gameData: GameData;
    gameState: GameState;
    question: Question | null;
    players: { id: string; name: string; score: number }[];
    scores: Record<string, number>;
    timerMs: number;
    answeredPlayers: string[];
    hostRoundReveal?: { name: string; items: { question_text: string; question_image_uuid: string | null; reveal_image_uuid: string | null; reveal_audio_uuid: string | null; reveal_video_uuid: string | null; reveal_comment_enabled: boolean; reveal_comment: string; reveal_comment_duration: number; options: string[]; correct_answers: string[] }[] } | null;
    currentCorrectAnswer?: { question_text: string; correct_answers: string[]; reveal_image_uuid?: string | null; reveal_comment_enabled?: boolean; reveal_comment?: string } | null;
    blockFinished?: { name: string; show_correct_answers?: boolean; show_intermediate_results: boolean; reveal_items?: { question_text: string; reveal_image_uuid: string | null; reveal_comment_enabled: boolean; reveal_comment: string; correct_answers: string[] }[]; scores: Record<string, number> } | null;
    showFinalTable?: boolean;
    finalTableRounds?: { name: string; scores: number[] }[];
    wifi?: { ssid: string; password: string };
  concert?: (ConcertPayload & { paused: boolean }) | null;
    /** Version stamp of the snapshot (strictly increasing, set by the operator window). */
    syncAt?: number;
  };

  let state = $state<Snapshot | null>(null);

  // The snapshot of the host has no themes (they are big); they are read from IndexedDB by the key of the game and put back
  // into the state, so the rest of this page works with a full state as before.
  let themesCache: { key: string; themes: unknown[] } | null = null;
  let themesFetching = "";
  function hydrateThemes(next: any): any {
    const key = next?.themesKey;
    if (!key || !next?.gameData?.config) return next;
    if (themesCache?.key === key) {
      return { ...next, gameData: { ...next.gameData, config: { ...next.gameData.config, themes: themesCache.themes } } };
    }
    void fetchThemes(key);
    return next;
  }
  async function fetchThemes(key: string) {
    if (themesFetching === key) return;
    themesFetching = key;
    for (let attempt = 0; attempt < 80 && themesFetching === key; attempt += 1) {
      const themes = await getProjectorThemes(key);
      if (themes) {
        themesCache = { key, themes };
        if ((state as any)?.themesKey === key) state = hydrateThemes(state) as Snapshot;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (themesFetching === key) themesFetching = "";
  }
  // `preview`: the test run in the quiz editor gives the screen and the local files directly, without the operator window
  let { preview = null }: { preview?: { snapshot: any; url: (uuid: string) => string } | null } = $props();
  const imageSrc = (token: string, uuid: string) => preview ? preview.url(uuid) : formatImageUrl(token, uuid);
  const mediaSrc = (token: string, uuid: string) => preview ? preview.url(uuid) : formatMediaUrl(token, uuid);
  $effect(() => { if (preview) state = preview.snapshot; });
  let pretitle = $state("Klark.QuizMaster");
  let qr = $state("");
  let joinUrl = $state("");
  let wifiQr = $state("");
  let qrIdentity = "";
  let qrGeneration: Promise<void> | null = null;
  let channel: BroadcastChannel | null = null;
  let revealIndex = $state(0);
  let revealOpen = $state(false);
  let revealImageSecondHalf = $state(false);
  const REVEAL_IMAGE_PREVIEW_MS = 6000;
  let projectorMediaElement = $state<HTMLMediaElement | null>(null);
  let projectorBackgroundElement = $state<HTMLAudioElement | null>(null);
  let projectorAlarmElement = $state<HTMLAudioElement | null>(null);
  let projectorPrepMusicElement = $state<HTMLAudioElement | null>(null);
  let projectorAudioUnlocked = $state(false);
  let mediaFadeTimer: ReturnType<typeof setInterval> | null = null;
  let mediaFadeKey = $state<string | null>(null);
  let projectorMediaBlocked = $state(false);
  // Preserve the exact media position across the Paused state. The pause state can
  // temporarily replace the video pre-roll DOM node, so currentTime must be saved
  // before applying the new snapshot and restored when the node is recreated.
  let pausedMediaKey = $state<string | null>(null);
  let pausedMediaTime = $state(0);
  let lastGameState: GameState | null = null;
  let gameVolume = $state(1);
  let alarmWasActive = $state(false);
  let correctAnswerHighlightReady = $state(false);
  const correctAnswerRevealKey = $derived.by(() => {
    const answer = state?.currentCorrectAnswer;
    const question = state?.question;
    if (!answer || !question || answer.question_text !== question.text) return "";
    return `${question.id}:${answer.question_text}:${answer.correct_answers.join("\u0000")}`;
  });
  $effect(() => {
    const key = correctAnswerRevealKey;
    correctAnswerHighlightReady = false;
    if (!key) return;
    // With a comment on the answer and the automatic reveal mode the question stays on the screen for 6 seconds,
    // then the correct answer lights up (otherwise after 3 seconds, as before).
    const autoReveal = (() => { try { return localStorage.getItem("klark-quizmaster-reveal-control") === "auto"; } catch { return false; } })();
    const hasComment = !!state?.currentCorrectAnswer?.reveal_comment_enabled && !!String(state?.currentCorrectAnswer?.reveal_comment ?? "").trim();
    const timer = setTimeout(() => { correctAnswerHighlightReady = true; }, autoReveal && hasComment ? 6000 : 3000);
    return () => clearTimeout(timer);
  });

  function animationTiming(smoothness: number) {
    const s = Math.max(0, Math.min(100, Number(smoothness) || 0)) / 100;
    const c1 = 0.5 - 0.45 * s;
    const c2 = 0.5 + 0.45 * s;
    return `cubic-bezier(${c1.toFixed(3)},0.15,${c2.toFixed(3)},0.85)`;
  }

  function restorePausedMediaPosition(element: HTMLMediaElement | null) {
    if (!element || !pausedMediaKey || pausedMediaTime <= 0) return;
    const key = mediaUrl?.url ?? null;
    if (!key || key !== pausedMediaKey) return;
    try {
      if (Number.isFinite(element.duration) && element.duration > 0) {
        element.currentTime = Math.min(pausedMediaTime, Math.max(0, element.duration - 0.05));
      } else {
        element.currentTime = pausedMediaTime;
      }
    } catch {}
  }

  // The browser lets a window play sound only after a person has clicked in THAT window. The projector is a separate
  // window, so the first click (or key) in it unlocks the sound; until then the screen shows a hint.
  let projectorHasGesture = $state(typeof navigator !== "undefined" && !!(navigator as any).userActivation?.hasBeenActive);
  function onProjectorGesture() {
    if (!projectorHasGesture) projectorHasGesture = true;
    if (!projectorAudioUnlocked) { unlockProjectorAudio(); void tryProjectorMediaPlay(); }
  }

  function unlockProjectorAudio() {
    projectorAudioUnlocked = true;
    // Do a silent warm-up first; reactive effects below restore the configured
    // volume and unmute the active game media once the host has unlocked audio.
    const elements = [projectorBackgroundElement, projectorPrepMusicElement, projectorAlarmElement, projectorMediaElement, revealMediaElement].filter(Boolean) as HTMLMediaElement[];
    for (const el of elements) {
      try {
        if (el === projectorPrepMusicElement) { el.muted = true; el.volume = 0; }
        else { el.muted = true; el.volume = 0; }
        void el.play().catch(() => {});
      } catch {}
    }
  }

  function tryProjectorMediaPlay(event?: Event) {
    event?.stopPropagation();
    const element = (event?.currentTarget as HTMLMediaElement | null) ?? projectorMediaElement;
    const bg = projectorBackgroundElement;
    const mediaVolume = Number(state?.question?.audio?.volume ?? state?.question?.video?.volume ?? 1);
    if (element) {
      element.volume = Math.max(0, Math.min(1, mediaVolume * gameVolume));
      element.muted = !projectorAudioUnlocked;
    }
    restorePausedMediaPosition(element);
    const tryOne = (el: HTMLMediaElement | null | undefined) => el ? el.play() : Promise.resolve();
    void Promise.all([tryOne(element), (element && element !== bg) ? Promise.resolve() : tryOne(bg)]).then(() => {
      if (element) {
        element.volume = Math.max(0, Math.min(1, mediaVolume * gameVolume));
        element.muted = !projectorAudioUnlocked;
      }
      projectorMediaBlocked = false;
      try { channel?.postMessage({ type: "projector-media-playing" }); } catch {}
    }).catch(() => {
      projectorMediaBlocked = true;
      try { channel?.postMessage({ type: "projector-media-blocked" }); } catch {}
    });
  }

  function notifyVideoEnded() {
    if (!state?.gameData.host || !state.question?.video) return;
    try { channel?.postMessage({ type: "projector-video-ended" }); } catch (error) {
      console.error("Не удалось сообщить ведущему об окончании видео", error);
    }
  }

  function notifyProjectorMediaError() {
    projectorMediaBlocked = true;
    try { channel?.postMessage({ type: "projector-media-blocked" }); } catch {}
  }

  const activeScreenKind = $derived.by((): ThemeScreenKind => {
    switch (state?.gameState) {
      case GameState.Lobby: return "menu";
      case GameState.Starting:
      case GameState.PhoneRules: return "game-intro";
      case GameState.AwaitingReady:
      case GameState.PreQuestion: return "intro";
      case GameState.BlockFinished: return state?.blockFinished?.show_intermediate_results ? "results" : "finish";
      case GameState.Finished: return "final";
      case GameState.Paused: return "pause";
      case GameState.Marked:
        if (state?.currentCorrectAnswer && !correctAnswerHighlightReady && state.question?.text === state.currentCorrectAnswer.question_text) {
          if (state.question.video) return "question-video";
          if (state.question.image) return "question-image";
          return "question";
        }
        return "answer-commentary";
      default:
        if (state?.question?.video) return "question-video";
        if (state?.question?.image) return "question-image";
        return "question";
    }
  });

  // Themes of a running game never change, but every full snapshot is a freshly
  // deserialised copy. Re-using the previous object keeps normalizeTheme() and
  // themeCss() from being recomputed for multi-megabyte themes on each snapshot.
  let stableThemeKey = "";
  let stableTheme: any = null;
  let fallbackTheme: any = null;
  function themeFingerprint(theme: any, token: string): string {
    let size = 0;
    for (const screen of Object.values(theme?.screens ?? {}) as any[]) {
      size += String(screen?.background_image ?? "").length + String(screen?.background ?? "").length;
      for (const decoration of screen?.decorations ?? []) size += String(decoration?.src ?? "").length + 1;
    }
    for (const decoration of theme?.decorations ?? []) size += String(decoration?.src ?? "").length + 1;
    return `${token}|${theme?.id}|${theme?.name}|${size}`;
  }

  const activeTheme = $derived.by(() => {
    const rawThemes = state?.gameData?.config?.themes;
    const themes = Array.isArray(rawThemes) ? rawThemes : [];
    const q = state?.question;
    const block = q?.block_id ? state?.gameData.config.blocks?.find((b) => b.id === q.block_id) : null;
    const tourScene = ["question", "question-image", "question-video", "answer-commentary", "intro", "phone", "results", "finish"].includes(activeScreenKind);
    const themeId = tourScene ? (block?.theme_id ?? state?.gameData.config.default_theme_id ?? null) : (state?.gameData.config.default_theme_id ?? null);
    const selected = themeId ? themes.find((theme) => theme && typeof theme === "object" && theme.id === themeId) : null;
    if (selected) {
      const key = themeFingerprint(selected, state?.gameData?.token ?? "");
      if (key === stableThemeKey && stableTheme) return stableTheme;
      stableThemeKey = key;
      stableTheme = selected;
      return selected;
    }
    // A missing/broken visual pack must never prevent the actual game from rendering.
    fallbackTheme ??= builtInThemes()[0] ?? null;
    return fallbackTheme;
  });

  const normalizedActiveTheme = $derived(activeTheme ? normalizeTheme(activeTheme) : null);
  // A slide that the theme has no design for falls back to the start slide of the selected theme.
  const themeScreenKind = $derived(normalizedActiveTheme ? resolveThemeScreenKind(normalizedActiveTheme, activeScreenKind) : activeScreenKind);
  const activeScreen = $derived(normalizedActiveTheme ? themeScreen(normalizedActiveTheme, themeScreenKind) : null);
  // The preview of a tour (and its end-of-tour slide) takes priority over the theme: when the tour has its own
  // picture, that picture and the lead-in text are shown instead of the theme decorations.
  const ownImageSlide = $derived.by(() => {
    if (!state) return false;
    if (state.gameState === GameState.AwaitingReady || state.gameState === GameState.PreQuestion) {
      const q = state.question;
      const block = q?.block_id ? state.gameData.config.blocks?.find((b) => b.id === q.block_id) : null;
      return !!block?.intro_image?.uuid;
    }
    if (state.gameState === GameState.BlockFinished) return !!finishedBlockImage && !state.blockFinished?.show_intermediate_results;
    return false;
  });

  $effect(() => { installThemeFont(activeTheme); });

  const questionImage = $derived.by(() => {
    const q = state?.question;
    if (!q || !state) return null;
    // During answer reveal, prefer the reveal image; otherwise use the question image.
    const revealUuid = state.gameState === GameState.Marked ? state.currentCorrectAnswer?.reveal_image_uuid : null;
    return revealUuid ? imageSrc(state.gameData.token, revealUuid) : (q.image ? imageSrc(state.gameData.token, q.image.uuid) : null);
  });
  const trueFalseCorrectLabel = $derived.by(() => {
    if (state?.question?.ty !== QuestionType.TrueFalse || state?.gameState !== GameState.Marked || !correctAnswerHighlightReady) return "";
    const values = (state.currentCorrectAnswer?.correct_answers ?? []).map((v) => v.trim().toLocaleLowerCase("ru"));
    if (values.some((v) => ["верно", "true", "да", "1"].includes(v))) return "Верно";
    if (values.some((v) => ["неверно", "false", "нет", "0"].includes(v))) return "Неверно";
    return values[0] ?? "";
  });
  const backgroundAudio = $derived.by(() => {
    const q = state?.question;
    const blocks = state?.gameData.config.blocks ?? [];
    const block = q?.block_id ? blocks.find((b) => b.id === q.block_id) : null;
    const round = block ?? state?.gameData.config.no_block_settings;
    const source = state?.gameState === GameState.Marked ? round?.answer_audio : round?.background_audio;
    return source && state ? { url: mediaSrc(state.gameData.token, source.uuid), volume: source.volume ?? 1 } : null;
  });
  const questionMediaActive = $derived(!!state?.question?.video && state?.gameState === GameState.PreQuestion || !!state?.question?.audio && state?.gameState === GameState.AwaitingAnswers && state.timerMs > 0);

  const mediaUrl = $derived.by(() => {
    const q = state?.question;
    if (!q) return null;
    if (q.video) return { url: mediaSrc(state!.gameData.token, q.video.uuid), kind: "video" as const };
    if (q.audio) return { url: mediaSrc(state!.gameData.token, q.audio.uuid), kind: "audio" as const };
    return null;
  });
  const videoPreRoll = $derived(!!state?.question?.video && state?.gameState === GameState.PreQuestion);
  const videoOverlayLayer = $derived((normalizedActiveTheme ? themeScreen(normalizedActiveTheme, activeScreenKind) : null)?.layers?.find((layer) => layer.role === "videoQuestionOverlay") ?? null);
  const showVideoQuestionOverlay = $derived(!!state?.question && !!state?.question?.video && state?.gameState === GameState.PreQuestion);

  const revealItem = $derived(state?.hostRoundReveal?.items?.[revealIndex] ?? null);
  const revealQuestionImage = $derived(revealItem?.question_image_uuid && state ? imageSrc(state.gameData.token, revealItem.question_image_uuid) : null);
  const revealImage = $derived(revealItem?.reveal_image_uuid && state ? imageSrc(state.gameData.token, revealItem.reveal_image_uuid) : null);
  const currentCorrectImage = $derived(state?.currentCorrectAnswer?.reveal_image_uuid && state ? imageSrc(state.gameData.token, state.currentCorrectAnswer.reveal_image_uuid) : null);
  const finishedBlock = $derived(state?.question?.block_id ? state.gameData.config.blocks?.find((b) => b.id === state?.question?.block_id) ?? null : null);
  // v1.14.5: the header of the question slide is the same as in the paper game: tour, "Вопрос N / M", timer
  const headerBlockQuestions = $derived(state?.question ? (state.gameData.config.questions ?? []).filter((item) => (item.block_id ?? null) === (state?.question?.block_id ?? null)) : []);
  const headerQuestionPosition = $derived(Math.max(1, headerBlockQuestions.findIndex((item) => item.id === state?.question?.id || item.text === state?.question?.text) + 1));
  const headerTourName = $derived(state?.question?.block_id ? (state.gameData.config.blocks ?? []).find((b) => b.id === state?.question?.block_id)?.name ?? "Основной тур" : "Основной тур");
  const finishedBlockNumber = $derived(finishedBlock ? Math.max(1, (state?.gameData.config.blocks ?? []).findIndex((b) => b.id === finishedBlock.id) + 1) : 1);
  const finishedBlockImage = $derived(finishedBlock?.intro_image?.uuid && state ? imageSrc(state.gameData.token, finishedBlock.intro_image.uuid) : null);
  const revealAudio = $derived(revealItem?.reveal_audio_uuid && state ? mediaSrc(state.gameData.token, revealItem.reveal_audio_uuid) : null);
  const revealVideo = $derived(revealItem?.reveal_video_uuid && state ? mediaSrc(state.gameData.token, revealItem.reveal_video_uuid) : null);
  let revealMediaElement = $state<HTMLMediaElement | null>(null);
  $effect(() => {
    revealOpen; revealIndex;
    revealImageSecondHalf = false;
    if (!revealOpen) return;
    const timer = setTimeout(() => revealImageSecondHalf = true, REVEAL_IMAGE_PREVIEW_MS / 2);
    return () => clearTimeout(timer);
  });
  $effect(() => { revealOpen; revealIndex; const el = revealMediaElement; if (revealOpen && el) { void el.play().catch(() => {}); } });
  $effect(() => {
    const el = projectorMediaElement;
    if (!el) return;
    const paused = state?.gameState === GameState.Paused || (state?.gameState === GameState.AwaitingAnswers && state.timerMs <= 0) || (state?.gameState !== GameState.PreQuestion && state?.gameState !== GameState.AwaitingAnswers);
    if (paused) {
      el.pause();
      return;
    }
    if (state?.gameState === GameState.PreQuestion || state?.gameState === GameState.AwaitingAnswers) {
      const mediaVolume = Number(state?.question?.audio?.volume ?? state?.question?.video?.volume ?? 1);
      el.volume = projectorAudioUnlocked ? Math.max(0, Math.min(1, (Number.isFinite(mediaVolume) ? mediaVolume : 1) * gameVolume)) : 0;
      el.muted = !projectorAudioUnlocked;
      restorePausedMediaPosition(el);
      void el.play().catch(() => {});
      // The saved position is a one-shot resume point. New questions start at 0.
      if (pausedMediaKey === (mediaUrl?.url ?? null)) {
        pausedMediaKey = null;
        pausedMediaTime = 0;
      }
    }
  });
  $effect(() => {
    const el = projectorPrepMusicElement;
    if (!el) return;
    el.volume = 0;
    el.muted = true;
    if (!projectorAudioUnlocked) { if (el.paused) void el.play().catch(() => {}); return; }
    el.muted = true;
    if (state?.gameState === GameState.Lobby) void el.play().catch(() => {}); else el.pause();
  });

  const alarmOn = $derived(state?.gameState === GameState.AwaitingAnswers && state.timerMs > 0 && state.timerMs <= 5000 && !state?.question?.audio && !state?.question?.video);

  $effect(() => {
    const el = projectorAlarmElement;
    const active = alarmOn;
    if (!el) return;
    void boostAlarm(el);

    // Keep the timer audio element playing silently from the moment the projector
    // page is opened. Browsers allow muted autoplay, while creating/starting an
    // audio element only at the last 5 seconds is commonly blocked by autoplay
    // policy. When the final 5 seconds begin, unmute the already-playing element
    // and restart it from the beginning of the ticking sound.
    if (!active) {
      alarmWasActive = false;
      el.muted = true;
      el.volume = 0;
      if (el.paused) void el.play().catch(() => {});
      return;
    }

    // The audio element is pre-warmed while muted. Once the timer reaches its
    // final five seconds, unmute it so the countdown is actually audible.
    el.volume = Math.max(0, Math.min(1, gameVolume));
    el.muted = false;
    if (!alarmWasActive) {
      try { el.currentTime = 0; } catch {}
      alarmWasActive = true;
    }
    if (el.paused) void el.play().catch(() => {});
  });

  $effect(() => {
    const active = state?.gameState === GameState.AwaitingAnswers && state.timerMs > 0 && state.timerMs <= 5000 && !state?.question?.audio && !state?.question?.video;
    if (!active) return;
    const retry = setInterval(() => {
      const el = projectorAlarmElement;
      if (!el) return;
      el.volume = Math.max(0, Math.min(1, gameVolume));
      el.muted = false;
      if (el.paused) void el.play().catch(() => {});
    }, 250);
    return () => clearInterval(retry);
  });

  $effect(() => {
    const el = projectorBackgroundElement;
    const bg = backgroundAudio;
    const questionIsPresent = !!projectorMediaElement && !!mediaUrl &&
      (state?.gameState === GameState.PreQuestion || state?.gameState === GameState.AwaitingAnswers);
    // Background/answer music must never bleed into round-end, final-result,
    // intro, or waiting screens. Only the active question/reveal phase may own it.
    const musicPhaseAllowed = state?.gameState === GameState.AwaitingAnswers || state?.gameState === GameState.Marked;
    if (!el || !bg || !musicPhaseAllowed || state?.gameState === GameState.Paused || state?.gameState === GameState.Lobby || state?.gameState === GameState.Finished || state?.gameState === GameState.BlockFinished || questionMediaActive || questionIsPresent) {
      el?.pause();
      return;
    }
    if (!projectorAudioUnlocked) {
      el.volume = 0;
      el.muted = true;
      void el.play().catch(() => {});
      return;
    }
    el.volume = Math.max(0, Math.min(1, (Number(bg.volume) || 0) * gameVolume));
    el.muted = false;
    void el.play().catch(() => { projectorMediaBlocked = true; try { channel?.postMessage({ type: "projector-media-blocked" }); } catch {} });
  });
  $effect(() => {
    const q = state?.question; const el = projectorMediaElement;
    if (!el || !q?.audio) return;
    const key = q.audio.uuid;
    if (key !== mediaFadeKey) { mediaFadeKey = key; if (mediaFadeTimer) clearInterval(mediaFadeTimer); mediaFadeTimer = null; el.volume = q.audio.volume * gameVolume; }
    if (state?.gameState === GameState.AwaitingAnswers && state.timerMs <= 0 && !el.paused) {
      if (mediaFadeTimer) clearInterval(mediaFadeTimer);
      const start = el.volume; const started = performance.now();
      mediaFadeTimer = setInterval(() => {
        const p = Math.min(1, (performance.now() - started) / 1400);
        el.volume = start * (1 - p);
        if (p >= 1) { clearInterval(mediaFadeTimer!); mediaFadeTimer = null; el.pause(); el.volume = (q.audio?.volume ?? 1) * gameVolume; }
      }, 40);
    }
  });

  const allAnswers = $derived.by(() => {
    const q = state?.question;
    if (!q) return [];
    return q.ty === QuestionType.Single || q.ty === QuestionType.Multiple ? q.answers.map((a) => a.value) : q.ty === QuestionType.TrueFalse ? ["Верно", "Неверно"] : [];
  });
  const answerRevealElapsed = $derived.by(() => {
    const q = state?.question;
    if (!q || !state || q.answer_reveal_mode !== "progressive") return Number.POSITIVE_INFINITY;
    const configuredMs = Math.max(1, state.gameData.config.blocks?.find((b) => b.id === q.block_id)?.answer_time ?? state.gameData.config.no_block_settings?.answer_time ?? 15000);
    return Math.max(0, configuredMs + 5000 - state.timerMs);
  });
  // Progressive reveal stages: question, frame (0.5s), text (0.5s), next frame (0.5s), next text (0.5s)...
  const visibleFrameCount = $derived.by(() => state?.question?.answer_reveal_mode !== "progressive" ? allAnswers.length : Math.min(allAnswers.length, Math.floor((answerRevealElapsed + 500) / 1000)));
  const visibleTextCount = $derived.by(() => state?.question?.answer_reveal_mode !== "progressive" ? allAnswers.length : Math.min(allAnswers.length, Math.floor(answerRevealElapsed / 1000)));
  const answers = $derived(allAnswers.slice(0, visibleTextCount));

  const answerInstruction = $derived.by(() => {
    const q = state?.question;
    if (!q) return "";
    if (q.ty === QuestionType.Multiple) return "Выберите несколько вариантов ответа";
    if (q.ty === QuestionType.Typer) return "Введите правильный ответ";
    if (q.ty === QuestionType.TrueFalse) return "Выберите один вариант";
    return "Выберите один правильный ответ";
  });

  function dynamicQuestionSize(text: string | null | undefined): string {
    const n = (text ?? "").trim().length;
    if (n <= 60) return "clamp(2rem, 5vw, 5rem)";
    if (n <= 120) return "clamp(1.7rem, 4.3vw, 4.2rem)";
    if (n <= 200) return "clamp(1.45rem, 3.6vw, 3.5rem)";
    if (n <= 300) return "clamp(1.25rem, 3vw, 3rem)";
    return "clamp(1.05rem, 2.4vw, 2.5rem)";
  }

  function dynamicAnswerSize(text: string | null | undefined): string {
    const n = (text ?? "").trim().length;
    if (n <= 35) return "clamp(1rem, 2vw, 1.8rem)";
    if (n <= 70) return "clamp(.92rem, 1.7vw, 1.55rem)";
    if (n <= 120) return "clamp(.84rem, 1.45vw, 1.3rem)";
    return "clamp(.75rem, 1.2vw, 1.1rem)";
  }

  async function makeQr() {
    const current = state;
    const token = current?.gameData?.token;
    if (!token) return;
    const wifi = current.wifi;
    const identity = `${token}|${wifi?.ssid ?? ""}|${wifi?.password ?? ""}`;
    if (identity === qrIdentity && qr) return;
    if (qrGeneration) return qrGeneration;
    qrGeneration = (async () => {
      try {
        const info = await getNetworkInfo();
        if (state?.gameData?.token !== token) return;
        const host = info.addresses.find((address) => address && !address.startsWith("127.")) ?? info.addresses[0];
        if (!host) return;
        const port = info.port === 80 ? "" : `:${info.port}`;
        const nextJoinUrl = `http://${host}${port}/?join=${encodeURIComponent(token)}`;
        const nextQr = await QRCode.toDataURL(nextJoinUrl, { width: 260, margin: 2, errorCorrectionLevel: "M" });
        let nextWifiQr = "";
        if (wifi?.ssid?.trim()) {
          const ssid = wifi.ssid.replace(/([\\;,:])/g, "\\$1");
          const password = (wifi.password ?? "").replace(/([\\;,:])/g, "\\$1");
          const auth = password ? "WPA" : "nopass";
          nextWifiQr = await QRCode.toDataURL(`WIFI:T:${auth};S:${ssid};P:${password};;`, { width: 220, margin: 2, errorCorrectionLevel: "M" });
        }
        // Only publish the QR pair if the session is still the one we generated for.
        if (state?.gameData?.token !== token) return;
        joinUrl = nextJoinUrl; qr = nextQr; wifiQr = nextWifiQr; qrIdentity = identity;
      } catch (error) {
        console.warn("Не удалось сформировать QR-коды подключения", error);
      } finally {
        qrGeneration = null;
        // If the projector received Wi-Fi credentials while QR generation was
        // already in flight, retry once with the latest snapshot. Otherwise the
        // join QR could be cached without the second Wi-Fi QR for this session.
        const latest = state;
        const latestToken = latest?.gameData?.token;
        const latestWifi = latest?.wifi;
        const latestIdentity = latestToken
          ? `${latestToken}|${latestWifi?.ssid ?? ""}|${latestWifi?.password ?? ""}`
          : "";
        if (latestToken && latestIdentity !== identity) queueMicrotask(() => { void makeQr(); });
      }
    })();
    return qrGeneration;
  }

  onMount(() => {
    if (preview) return;
    pretitle = new URLSearchParams(window.location.search).get("pretitle") || "Klark.QuizMaster";
    const storedVolume = Number(localStorage.getItem("klark-quizmaster-game-volume"));
    if (Number.isFinite(storedVolume)) gameVolume = Math.max(0, Math.min(1, storedVolume));
    const raw = localStorage.getItem("klark-quizmaster-online-game");
    if (raw) {
      try {
        state = hydrateThemes(JSON.parse(raw)) as Snapshot;
        lastGameState = state.gameState;
        void makeQr();
      } catch { /* ignore */ }
    }
    const SYNC_KEY = "klark-quizmaster-online-game-sync";
    let lastOperatorSignalAt = Date.now();
    // Applies a full snapshot from the operator window (BroadcastChannel or localStorage).
    const applySnapshot = (next: Snapshot | null | undefined): boolean => {
      if (!next?.gameData?.config || !next.gameData.token || !Object.values(GameState).includes(next.gameState)) {
        console.warn("Проектор получил неполное состояние игры; ожидаем следующий пакет.");
        return false;
      }
      // Never roll the projector back to an older (or already applied) snapshot,
      // e.g. a cached copy that another window re-sent.
      const incomingAt = Number(next.syncAt ?? 0);
      if (incomingAt > 0 && Number(state?.syncAt ?? 0) >= incomingAt) return false;
      const nextMediaKey = next.question?.video?.uuid ?? next.question?.audio?.uuid ?? null;
      const currentMediaKey = state?.question?.video?.uuid ?? state?.question?.audio?.uuid ?? null;
      // Capture position while the active media element still exists. This is
      // essential for video pre-roll because GameState.Paused removes its
      // pre-roll DOM subtree.
      if (next.gameState === GameState.Paused && lastGameState !== GameState.Paused && nextMediaKey && nextMediaKey === currentMediaKey) {
        const el = projectorMediaElement;
        if (el && Number.isFinite(el.currentTime) && el.currentTime > 0) {
          pausedMediaKey = mediaUrl?.url ?? null;
          pausedMediaTime = el.currentTime;
        }
      }
      if (next.hostRoundReveal?.name !== state?.hostRoundReveal?.name) { revealIndex = 0; revealOpen = false; }
      state = hydrateThemes(next) as Snapshot;
      lastGameState = next.gameState;
      void makeQr();
      return true;
    };
    // Fallback path that does not depend on BroadcastChannel: the operator writes
    // the snapshot and a tiny version key to localStorage.
    const pullStoredSnapshot = (): boolean => {
      try {
        const stamp = Number(localStorage.getItem(SYNC_KEY));
        if (!Number.isFinite(stamp) || stamp <= 0 || stamp <= Number(state?.syncAt ?? 0)) return false;
        const raw = localStorage.getItem("klark-quizmaster-online-game");
        if (!raw) return false;
        const stored = JSON.parse(raw) as Snapshot;
        if (!stored?.gameData?.config || !stored.gameData.token || !Object.values(GameState).includes(stored.gameState)) return false;
        return applySnapshot(stored);
      } catch { return false; }
    };
    channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("klark-quizmaster-online-game") : null;
    channel?.addEventListener("message", (event) => {
      if (event.data?.type === "close") {
        // The host shell can emit a generic close notification while it is
        // switching/reinitializing the mobile-game UI. Keep the mobile
        // projector alive throughout an active game; the operator can close
        // the projector window manually after the presentation is finished.
        const mobileMode = state?.gameData?.config?.phone_game_mode === "classic" || state?.gameData?.config?.phone_game_mode === "speed";
        if (mobileMode && state?.gameState !== GameState.Finished) return;
        try { window.close(); } catch {}
        return;
      }
      if (event.data?.type === "state") {
        lastOperatorSignalAt = Date.now();
        applySnapshot(event.data.snapshot as Snapshot | null);
      }
      if (event.data?.type === "timer") {
        // Lightweight tick: only the countdown changed.
        lastOperatorSignalAt = Date.now();
        const timerMs = Number(event.data.timerMs);
        if (state && Number.isFinite(timerMs)) state.timerMs = timerMs;
        return;
      }
      if (event.data?.type === "heartbeat") {
        // The operator announces the newest snapshot. If this window missed it,
        // read it from localStorage, or ask the operator window to resend it.
        lastOperatorSignalAt = Date.now();
        const stamp = Number(event.data.syncAt) || 0;
        if (stamp > Number(state?.syncAt ?? 0) && !pullStoredSnapshot()) channel?.postMessage({ type: "state-request" });
        return;
      }
      if (event.data?.type === "round-reveal") {
        if (!state?.hostRoundReveal || event.data.name === state.hostRoundReveal.name) { revealIndex = event.data.index ?? 0; revealOpen = event.data.revealed ?? false; }
      }
      if (event.data?.type === "state-request") {
        const current = localStorage.getItem("klark-quizmaster-online-game");
        if (current) channel?.postMessage({ type: "state", snapshot: JSON.parse(current) });
      }
      if (event.data?.type === "operator-game-volume") {
        const value = Number(event.data.volume);
        if (Number.isFinite(value)) {
          gameVolume = Math.max(0, Math.min(1, value));
          const qv = Number(state?.question?.audio?.volume ?? state?.question?.video?.volume ?? 1);
          const bv = Number(backgroundAudio?.volume ?? 1);
          if (projectorMediaElement) projectorMediaElement.volume = Math.max(0, Math.min(1, qv * gameVolume));
          if (projectorBackgroundElement) projectorBackgroundElement.volume = Math.max(0, Math.min(1, bv * gameVolume));
          if (revealMediaElement) revealMediaElement.volume = gameVolume;
        }
        return;
      }
      if (event.data?.type === "projector-audio-unlock") {
        unlockProjectorAudio();
        void tryProjectorMediaPlay();
        return;
      }
      if (event.data?.type === "projector-play-media") {
        unlockProjectorAudio();
        void tryProjectorMediaPlay();
      }
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key === SYNC_KEY) { pullStoredSnapshot(); return; }
      if (event.key !== "klark-quizmaster-online-game-close" || !event.newValue) return;
      const mobileMode = state?.gameData?.config?.phone_game_mode === "classic" || state?.gameData?.config?.phone_game_mode === "speed";
      if (mobileMode && state?.gameState !== GameState.Finished) return;
      try { window.close(); } catch {}
    };
    window.addEventListener("storage", onStorage);
    channel?.postMessage({ type: "state-request" });
    // The projector can be opened before the host creates the phone-game
    // session. In that case BroadcastChannel may miss the first state message.
    // Keep polling the shared snapshot until the session appears, so the
    // projector leaves the idle/start slide and switches to the QR lobby.
    const snapshotRetry = window.setInterval(() => {
      if (state) return;
      try {
        const current = localStorage.getItem("klark-quizmaster-online-game");
        if (!current) return;
        const next = hydrateThemes(JSON.parse(current)) as Snapshot;
        if (!next?.gameData?.config) return;
        state = next;
        lastGameState = next.gameState;
        void makeQr();
      } catch { /* ignore incomplete/stale snapshot */ }
    }, 500);
    const qrRetry = window.setInterval(() => {
      if (state?.gameData.config.phone_game_mode === "classic" || state?.gameData.config.phone_game_mode === "speed") {
        if (!qr || !joinUrl) void makeQr();
      }
    }, 1500);
    // Watchdog: if the operator has been silent for a few seconds (channel lost or
    // dropped), check localStorage for a newer snapshot.
    const syncWatchdog = window.setInterval(() => {
      if (Date.now() - lastOperatorSignalAt > 3500) pullStoredSnapshot();
    }, 1500);
    // Diagnostics: when no game reaches this window, the daily log says what the window could see.
    const noGameTimer = window.setTimeout(() => {
      if (state) return;
      let stored = "";
      try { stored = localStorage.getItem("klark-quizmaster-online-game") ?? ""; } catch { /* storage is blocked */ }
      recordWarning("Экран проектора за 10 секунд не получил игру", "Окно проектора открыто, но окно ведущего не передало состояние игры (BroadcastChannel / localStorage).", {
        broadcastChannel: typeof BroadcastChannel !== "undefined",
        storedSnapshotBytes: stored.length,
        origin: window.location.origin,
        search: window.location.search
      });
    }, 10000);
    return () => { window.clearTimeout(noGameTimer); window.clearInterval(snapshotRetry); window.clearInterval(qrRetry); window.clearInterval(syncWatchdog); window.removeEventListener("storage", onStorage); channel?.close(); };
  });
</script>

<svelte:window onpointerdown={onProjectorGesture} onkeydown={onProjectorGesture} />
{#if state && !projectorHasGesture && (backgroundAudio || state.question?.audio || state.question?.video)}
  <button type="button" class="projector-sound-hint" onclick={onProjectorGesture}>🔊 Нажмите на этот экран, чтобы включить звук</button>
{/if}

<main class="projector" class:paused={state?.gameState === GameState.Paused} class:theme-active={!!activeTheme} style={themeCss(activeTheme, themeScreenKind)}>
  {#if activeScreen?.background_image?.startsWith("data:video/") && !ownImageSlide && !videoPreRoll}
    <video class="theme-background-video" autoplay muted loop playsinline src={activeScreen.background_image}><track kind="captions" /></video>
  {/if}
  {#if activeScreen?.decorations?.length && !ownImageSlide && !videoPreRoll}
    <div class="theme-decorations" aria-hidden="true">
      {#each activeScreen?.decorations ?? [] as decoration}
        <img class:float={decoration.animation === "float"} class:drift={decoration.animation === "drift"} class:spin={decoration.animation === "spin"} class:pulse={decoration.animation === "pulse"} class:glow={decoration.animation === "glow"} class:breathe={decoration.animation === "breathe"} class="theme-decoration" use:decorationMotion={{ decoration, timelineMs: screenTimelineMs(activeScreen) }} src={decoration.src} alt="" style={`left:${decoration.x}%;top:${decoration.y}%;width:${decoration.width}%;height:${decoration.height}%;opacity:${decoration.opacity};transform:translate(-50%,-50%) scaleX(${decoration.flipX ? -1 : 1}) rotate(${decoration.rotation}deg);z-index:${decoration.zIndex};--deco-duration:${decoration.duration_ms ?? 5000}ms;--deco-delay:${decoration.delay_ms ?? 0}ms;--deco-amplitude:${decoration.amplitude ?? 10};--deco-easing:${decoration.easing ?? "ease-in-out"};--deco-timing:${animationTiming(decoration.smoothness ?? 50)};--deco-iteration:${decoration.loop === false ? "1" : "infinite"}`} />
      {/each}
    </div>
  {/if}
    {#if backgroundAudio && !state?.concert}<audio bind:this={projectorBackgroundElement} class="projector-background-audio" loop preload="auto" src={backgroundAudio.url}></audio>{/if}
  {#if state?.gameState === GameState.Lobby}<audio bind:this={projectorPrepMusicElement} class="projector-prep-music" autoplay muted loop preload="auto" src="/media/Colorful-Flowers(chosic.com).mp3"></audio>{/if}
  <audio bind:this={projectorAlarmElement} class="projector-alarm" autoplay loop preload="auto" src="/media/time.mp3"></audio>
  {#if state?.concert}
    <!-- v1.7: concert number between tours; it covers the whole screen and the game music is switched off -->
    <ConcertScreen
      payload={state.concert}
      paused={state.concert.paused}
      volume={gameVolume}
      onended={() => channel?.postMessage({ type: "concert-ended", id: state?.concert?.id })}
      onblocked={() => channel?.postMessage({ type: "concert-blocked" })}
      onplaying={() => channel?.postMessage({ type: "concert-playing" })}
        {channel}
    />
  {/if}
  {#if !state}
    <div class="projector-presentation projector-idle"><p class="presentation-kicker">KLARK.QUIZMASTER</p><h1>{pretitle}</h1><div class="presentation-meta">Готово к запуску</div></div>
    <!-- Connection instructions are intentionally shown only after the game session exists. -->
  {:else if state.gameState === GameState.Paused}
    <div class="projector-pause-overlay"><p class="eyebrow">Игра приостановлена</p><h1>ПАУЗА</h1><p>Пауза. Ожидайте продолжения игры</p></div>
  {:else if state.gameState === GameState.Lobby && (state.gameData.config.phone_game_mode === "classic" || state.gameData.config.phone_game_mode === "speed")}
    <div class="prequestion phone-lobby-projector">
      <div class="phone-start-projector">
        <p class="eyebrow">KLARK.QUIZMASTER</p>
        <h1>{state.gameData.config.name}</h1>
        <div class="presentation-meta">Подключение телефонов</div>
        <div class="phone-qr-grid">
          <div class="phone-qr-item">
            <b>📱 Подключение к игре</b>
            {#if qr}<img class="phone-start-qr" src={qr} alt="QR-код для подключения к игре" />{:else}<p class="qr-waiting">Получение адреса локальной сети…</p>{/if}
          </div>
          <div class="phone-qr-item">
            <b>📡 Подключение к Wi‑Fi</b>
            {#if wifiQr}
              <img class="phone-start-qr" src={wifiQr} alt="QR-код для подключения к Wi‑Fi" />
              <small>Сначала подключите телефон к сети, затем откройте QR-код игры.</small>
            {:else}
              <div class="phone-wifi-qr-placeholder">QR-код Wi‑Fi появится, когда в настройках игры будет указано название сети (SSID) и, если требуется, пароль.</div>
            {/if}
          </div>
        </div>
        {#if joinUrl}<code>{joinUrl}</code>{/if}
        <p class="phone-lobby-count">Подключите телефоны участников. После подключения ведущий сможет начать игру.</p>
      </div>
    </div>
  {:else if state.gameState === GameState.Lobby}
    <div class="projector-presentation projector-idle"><p class="presentation-kicker">KLARK.QUIZMASTER</p><h1>{state.gameData.config.name}</h1><div class="presentation-meta">Готово к запуску</div></div>
  {:else if state.gameState === GameState.BlockFinished}
    {#if state.blockFinished?.show_correct_answers && state.blockFinished?.reveal_items?.length}
      <div class="block-answer-reveal-list">
        {#each state.blockFinished.reveal_items as item, itemIndex}
          <section class="block-answer-reveal-card paper-reveal" class:reveal-image-card={!!item.reveal_image_uuid} style={item.reveal_image_uuid ? `background-image:linear-gradient(rgba(0,0,0,.32),rgba(0,0,0,.48)),url("${imageSrc(state.gameData.token, item.reveal_image_uuid)}")` : ""}>
            <p class="paper-reveal-kicker">Правильные ответы · {state.blockFinished.name}</p>
            <h1 class="paper-reveal-counter">{itemIndex + 1} / {state.blockFinished.reveal_items.length}</h1>
            <h2 class="paper-reveal-question">{item.question_text}</h2>
            {#if item.options?.length}
              <div class="paper-reveal-options">
                {#each item.options as option, optionIndex}
                  <div class="answer" class:correct-answer={item.correct_answers.includes(option)}><b class="answer-letter">{String.fromCharCode(65 + optionIndex)}</b><span>{option}</span></div>
                {/each}
              </div>
            {:else}
              <div class="paper-reveal-label">Правильный ответ</div>
              <strong class="paper-reveal-answer">{item.correct_answers.join(", ") || "Ответ не задан"}</strong>
            {/if}
            {#if item.reveal_comment_enabled && item.reveal_comment?.trim()}<div class="paper-reveal-comment">{item.reveal_comment}</div>{/if}
          </section>
        {/each}
        {#if state.blockFinished?.show_intermediate_results}
          <section class="block-answer-reveal-card"><IntermediateResultsTable participants={(state.players ?? []).map((player) => ({ id: player.id, name: player.name, score: state.scores[player.id] ?? player.score ?? 0 }))} rounds={state.finalTableRounds ?? []} participantLabel="Имя участника" title="Промежуточные результаты" subtitle={`После тура «${state.blockFinished?.name ?? ""}»`} /></section>
        {/if}
        <section class="block-answer-reveal-card block-finish-slide" class:theme-finish-background={!finishedBlockImage} style={finishedBlockImage ? `background-image:linear-gradient(rgba(0,0,0,.24),rgba(0,0,0,.30)),url("${finishedBlockImage}")` : "background-color:var(--quiz-theme-background);background-image:var(--quiz-theme-background-image,none);background-size:var(--quiz-theme-background-fit,cover)"}>
          <div class="round-finished-layout"><p class="round-finished-kicker">ИТОГИ ЭТАПА</p><p class="round-finished-number">ТУР {finishedBlockNumber}</p><h1 class="round-finished-name">{state.blockFinished?.name ?? "Тур"}</h1><p class="round-finished-label">ЗАВЕРШЁН</p></div>
        </section>
      </div>
    {:else if state.blockFinished?.show_intermediate_results}
      <IntermediateResultsTable participants={(state.players ?? []).map((player) => ({ id: player.id, name: player.name, score: state.scores[player.id] ?? player.score ?? 0 }))} rounds={state.finalTableRounds ?? []} participantLabel="Имя участника" title="Промежуточные результаты" subtitle={`После тура «${state.blockFinished?.name ?? ""}»`} />
    {:else}
      <div class="round-finished-projector" style={finishedBlockImage ? `background-image:linear-gradient(rgba(0,0,0,.24),rgba(0,0,0,.30)),url("${finishedBlockImage}");background-size:cover;background-position:center;color:#fff` : "background-color:var(--quiz-theme-background);background-image:var(--quiz-theme-background-image,none);background-size:var(--quiz-theme-background-fit,cover);color:var(--quiz-theme-text)"}>
        <div class="round-finished-layout"><p class="round-finished-kicker">ИТОГИ ЭТАПА</p><p class="round-finished-number">ТУР {finishedBlockNumber}</p><h1 class="round-finished-name">{state.blockFinished?.name ?? "Тур"}</h1><p class="round-finished-label">ЗАВЕРШЁН</p></div>
      </div>
    {/if}
  {:else if state.gameState === GameState.Finished}
    {#if state.showFinalTable}
      <FinalResultsTable
        participants={(state.players ?? []).map((player) => ({ id: player.id, name: player.name, score: state.scores[player.id] ?? player.score ?? 0 }))}
        rounds={state.finalTableRounds ?? []}
        participantLabel="Участник"
        title={state.gameData.config.name || "Итоги игры"}
        progressiveReveal={true}
      />
    {:else}
      <PrizeWinnersScreen rounds={state.finalTableRounds ?? []}
        participants={(state.players ?? []).map((player) => ({ id: player.id, name: player.name, score: state.scores[player.id] ?? player.score ?? 0 }))}
      />
    {/if}
  {:else if state.gameState === GameState.Starting || state.gameState === GameState.PhoneRules || state.gameState === GameState.PreQuestion || state.gameState === GameState.AwaitingReady}
    {@const block = state.question?.block_id ? state.gameData.config.blocks?.find((b) => b.id === state.question?.block_id) : null}
    {@const startImage = state.gameState === GameState.Starting && state.gameData.config.start_slide_image ? imageSrc(state.gameData.token, state.gameData.config.start_slide_image.uuid) : null}
    {#if block?.three_plus_one && (state.gameState === GameState.PreQuestion || state.gameState === GameState.AwaitingReady)}
      <div class="prequestion round-special-intro">
        <div class="special-round-card">
          <p class="eyebrow">СПЕЦИАЛЬНЫЙ ТУР</p>
          <h1>{block.name} · 3 + 1</h1>
          <p>Вопросы идут блоками по три.</p>
          <p>За каждый правильный ответ начисляются обычные баллы.</p>
          <p><strong>Все 3 вопроса блока правильные → бонус +1 стоимости вопроса.</strong></p>
          <p>Ошибка не отнимает уже заработанные баллы — теряется только бонус за полный блок.</p>
          <div class="three-plus-one-visual"><span>1 ✓</span><span>2 ✓</span><span>3 ✓</span><b>+1</b></div>
          {#if state.gameState === GameState.AwaitingReady}<p class="special-round-hint">Готовьтесь. Ведущий начнёт первый вопрос.</p>{/if}
        </div>
      </div>
    {:else if block?.blitz && (state.gameState === GameState.PreQuestion || state.gameState === GameState.AwaitingReady)}
      <div class="prequestion round-special-intro">
        <div class="special-round-card">
          <p class="eyebrow">СПЕЦИАЛЬНЫЙ ТУР</p>
          <h1>{block.name} · ×2</h1>
          <p>Обычный правильный ответ приносит стандартное количество баллов.</p>
          <p><strong>Можно выбрать ×2 перед ответом.</strong></p>
          <p>✓ Верно с ×2 → двойная стоимость вопроса.</p>
          <p>✕ Ошибка с ×2 → потеря стоимости одного вопроса.</p>
          <p>Без ставки ошибка не отнимает баллы.</p>
          <div class="three-plus-one-visual"><span>×2 ✓</span><b>+2×</b><span>×2 ✕</span><b>−1×</b></div>
          {#if state.gameState === GameState.AwaitingReady}<p class="special-round-hint">Готовьтесь. Ведущий начнёт первый вопрос.</p>{/if}
        </div>
      </div>
    {:else if videoPreRoll}
      <div class:overlay-mode={showVideoQuestionOverlay} class="video-preroll">
        <video bind:this={projectorMediaElement} class="video-preroll-player" preload="auto" playsinline src={mediaUrl?.url ?? ""} onloadedmetadata={tryProjectorMediaPlay} oncanplay={tryProjectorMediaPlay} onended={notifyVideoEnded} onerror={notifyProjectorMediaError}><track kind="captions" /></video>
        {#if showVideoQuestionOverlay && state.question}
          <div class="video-question-overlay theme-active" style={themeCss(activeTheme, themeScreenKind)}>
            <p class="answer-mode-hint">{answerInstruction}</p><h1 style={`font-size:${dynamicQuestionSize(state.question.text)}`}>{state.question.text}</h1>
            {#if allAnswers.length}<div class="answers progressive-answer-grid">{#each allAnswers as answer, i}<div class="answer" class:frame-visible={i < visibleFrameCount} class:text-visible={i < visibleTextCount} class:answer-placeholder={i >= visibleTextCount} style={`font-size:${dynamicAnswerSize(answer)}`}><b class="answer-letter">{String.fromCharCode(65 + i)}</b><span>{i < visibleTextCount ? answer : ""}</span></div>{/each}</div>{/if}
          </div>
        {:else}
          <div class="video-preroll-caption"><span>▶ Видео вопроса</span><small>Таймер начнётся после окончания видео</small></div>
        {/if}
        
      </div>
    {:else}
      <div class="prequestion" style={startImage ? `--intro-image:url("${startImage}")` : (block?.intro_image ? `--intro-image:url("${imageSrc(state.gameData.token, block.intro_image.uuid)}")` : "")}>
        {#if startImage || block?.intro_image}<div class="prequestion-bg"></div>{/if}
        {#if state.gameState === GameState.Starting && (state.gameData.config.phone_game_mode === "speed" || state.gameData.config.phone_game_mode === "classic")}<div class="phone-start-projector"><p class="eyebrow">KLARK.QUIZMASTER</p><h1>{state.gameData.config.name}</h1><div class="presentation-meta">Подключение телефонов</div>{#if qr}<img class="phone-start-qr" src={qr} alt="QR-код для подключения" />{/if}{#if joinUrl}<code>{joinUrl}</code>{/if}<ol class="phone-start-instructions"><li>Включите Wi‑Fi на телефоне.</li><li>Откройте камеру и наведите её на QR-код.</li><li>Откройте появившуюся ссылку в браузере.</li><li>Телефон должен быть в той же локальной сети.</li><li>При включённом VPN временно отключите его.</li></ol></div>{:else if state.gameState === GameState.Starting}<p class="eyebrow">Приготовьтесь</p><h1>{state.gameData.config.name}</h1>{#if state.gameData.config.start_slide_text}<p class="prequestion-intro">{state.gameData.config.start_slide_text}</p>{/if}{:else if state.gameState === GameState.PhoneRules}<p class="eyebrow">ПРАВИЛА ИГРЫ</p><h1>{state.gameData.config.phone_game_mode === "speed" ? "На скорость" : "Классический режим"}</h1><ol class="phone-rules">{#each (state.gameData.config.phone_game_mode === "speed" ? ["Все участники отвечают со своих телефонов одновременно.", "Каждый участник нажимает кнопку выбранного ответа.", "Первый правильный ответ получает 100% стоимости вопроса, второй — 50%, третий — 25%, затем 12,5%, 6,25% и далее.", "Неправильный ответ не приносит баллов. Баллы округляются до целого числа.", "После окончания времени или когда все участники ответили, начинается следующий вопрос."] : ["Все участники отвечают со своих телефонов одновременно.", "На каждый вопрос даётся установленное время на ответ.", "Ответы отправляются с телефонов участников и проверяются после завершения вопроса.", "Начисление баллов выполняется по обычным правилам выбранного вопроса или тура.", "После окончания времени или когда все участники ответили, начинается следующий вопрос."]) as rule}<li>{rule}</li>{/each}</ol>{:else}<p class="eyebrow">Приготовьтесь</p><h1>Следующий вопрос</h1>{#if block}<h2>{block.name}</h2>{/if}{/if}
        {#if block?.intro_text}<p class="prequestion-intro">{block.intro_text}</p>{/if}
        {#if state.timerMs > 0}<div class="countdown">{Math.ceil(state.timerMs / 1000)}</div>{/if}
      </div>
    {/if}
  {:else if state.gameState === GameState.Marked && !(state.currentCorrectAnswer && state.question?.text === state.currentCorrectAnswer.question_text)}
    <div class="center"><h2>Ответы приняты</h2><h1>Продолжение по команде ведущего</h1></div>
  {:else if state.question}
    <header class="projector-header"><span>{headerTourName}</span><strong>Вопрос {headerQuestionPosition} / {Math.max(headerBlockQuestions.length, headerQuestionPosition)}</strong><span>⏱ {Math.max(0, Math.ceil(state.timerMs / 1000))} сек.</span></header>
    <div class="content" class:theme-active={!!activeTheme} class:question-image-background={!!questionImage} style={themeCss(activeTheme, themeScreenKind)} class:has-image={!!questionImage} class:has-video={mediaUrl?.kind === "video"} class:has-audio={mediaUrl?.kind === "audio"} class:many-answers={answers.length >= 4}>
      {#if questionImage}<div class="projector-question-image-bg" style={`background-image:linear-gradient(90deg,rgba(0,0,0,.48),rgba(0,0,0,.24),rgba(0,0,0,.48)),url("${questionImage}")`}></div>{/if}
      {#if mediaUrl?.kind === "audio"}<audio bind:this={projectorMediaElement} preload="auto" src={mediaUrl.url} onloadedmetadata={tryProjectorMediaPlay} oncanplay={tryProjectorMediaPlay}></audio>{/if}
      
      <p class="answer-mode-hint">{answerInstruction}</p><h1 style={`font-size:${dynamicQuestionSize(state.question.text)}`}>{state.question.text}</h1>
      {#if allAnswers.length && !(state.question.ty === QuestionType.TrueFalse && trueFalseCorrectLabel)}<div class="answers progressive-answer-grid">{#each allAnswers as answer, i}<div class:correct-answer={correctAnswerHighlightReady && i < visibleTextCount && state.currentCorrectAnswer?.question_text === state.question.text && (state.currentCorrectAnswer?.correct_answers ?? []).includes(answer)} class:frame-visible={i < visibleFrameCount} class:text-visible={i < visibleTextCount} class:answer-placeholder={i >= visibleTextCount} class="answer" style={`font-size:${dynamicAnswerSize(answer)}`}><b class="answer-letter">{String.fromCharCode(65 + i)}</b><span>{i < visibleTextCount ? answer : ""}</span></div>{/each}</div>{/if}
      {#if correctAnswerHighlightReady && state.currentCorrectAnswer?.question_text === state.question.text}
        <div class="answer-reveal-footer">
          {#if state.question.ty === QuestionType.TrueFalse && trueFalseCorrectLabel}
            <div class="true-false-correct"><span>{trueFalseCorrectLabel}</span></div>
          {:else if state.currentCorrectAnswer.correct_answers.length && state.question.ty === QuestionType.Typer}
            <!-- With options the right ones are only lit above; the answer is not repeated as text -->
            <div class="current-correct-answer">Правильный ответ: <strong>{state.currentCorrectAnswer.correct_answers.join(", ")}</strong></div>
          {/if}
          {#if state.currentCorrectAnswer.reveal_comment_enabled && state.currentCorrectAnswer.reveal_comment?.trim()}<p class="reveal-comment">{state.currentCorrectAnswer.reveal_comment}</p>{/if}
        </div>
      {/if}
      {#if state.gameState !== GameState.Marked}<p class="answered">Ответили: {state.answeredPlayers.length} / {state.players.length}</p>{/if}
    </div>
  {:else}
    <div class="center"><h1>Подготовка</h1></div>
  {/if}
</main>

<style>
  .prequestion{position:relative;isolation:isolate;min-height:100vh;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;gap:.8rem;padding:3rem;box-sizing:border-box}.prequestion-bg{position:absolute;inset:0;z-index:-1;background-image:linear-gradient(90deg,rgba(0,0,0,.5),rgba(0,0,0,.22),rgba(0,0,0,.42)),var(--intro-image);background-size:cover;background-position:center}.prequestion-intro{max-width:80%;font-size:clamp(1.1rem,2vw,2rem);padding:1rem 1.5rem;background:linear-gradient(90deg,rgba(0,0,0,.52),rgba(0,0,0,.15));backdrop-filter:blur(4px);border-radius:1rem}.prequestion h1{font-size:clamp(3rem,7vw,7rem);margin:.2rem}.phone-rules{max-width:1100px;text-align:left;font-size:clamp(1.1rem,1.8vw,1.8rem);line-height:1.45;margin:1rem auto;padding-left:1.5em}.phone-rules li{margin:.5rem 0}.prequestion h2{font-size:clamp(1.8rem,4vw,4rem);margin:.2rem}.countdown{font-size:clamp(5rem,12vw,11rem);font-weight:800;line-height:1;text-shadow:0 4px 12px rgba(0,0,0,.45)}.projector.paused > :not(.projector-pause-overlay):not(audio):not(.theme-decorations):not(.theme-background-video){visibility:hidden!important}.projector.paused > .theme-decorations{visibility:visible!important}.projector-pause-overlay{position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background:rgba(0,0,0,.16);backdrop-filter:blur(2px);color:var(--quiz-theme-text,#fff);font-family:var(--quiz-theme-font-title,var(--quiz-theme-font-ui,inherit));text-shadow:0 2px 12px rgba(0,0,0,.8)}.projector-pause-overlay h1{font-size:clamp(5rem,14vw,11rem);margin:.1em}
  .round-finished-projector{position:fixed;inset:0;z-index:10;width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;text-align:center;padding:clamp(1.5rem,5vw,5rem);box-sizing:border-box;background-size:cover;background-position:center;background-repeat:no-repeat;background-color:#111;color:#fff}.round-finished-layout{width:min(92vw,1200px);padding:0;border:0;border-radius:0;background:transparent;backdrop-filter:none;box-shadow:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:clamp(.45rem,1.5vh,1.2rem);margin:auto;text-align:center}.round-finished-kicker{margin:0;font-size:clamp(.85rem,1.7vw,1.4rem);font-weight:800;letter-spacing:.22em;opacity:.78}.round-finished-number{margin:0;font-size:clamp(1.25rem,3vw,2.7rem);font-weight:750;letter-spacing:.1em;color:#ffd58a}.round-finished-projector h1.round-finished-name{font-size:clamp(2.5rem,7vw,6.5rem);line-height:1.02;margin:0;max-width:100%;overflow-wrap:anywhere;text-wrap:balance}.round-finished-label{margin:0;font-size:clamp(1rem,2.5vw,2rem);font-weight:900;letter-spacing:.28em;text-transform:uppercase}
  .block-answer-reveal-list{position:fixed;inset:0;z-index:50;overflow:auto;display:flex;flex-direction:column;gap:.8rem;padding:0;box-sizing:border-box;background:var(--quiz-theme-background,#111);background-image:var(--quiz-theme-background-image,none);background-size:var(--quiz-theme-background-fit,cover);background-position:center;background-repeat:no-repeat}.block-answer-reveal-card{min-height:100vh;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem;padding:2rem;box-sizing:border-box;border-radius:1rem;background-size:cover;background-position:center;background-color:#222;color:#fff;text-align:center;text-shadow:0 2px 10px #000}.block-answer-reveal-card p{font-size:clamp(1.1rem,2vw,2rem);margin:0}.block-answer-reveal-card h2{font-size:clamp(2rem,6vw,5rem);margin:0}.block-answer-reveal-card div{font-size:clamp(1rem,2.4vw,2rem);max-width:90%;padding:1rem;background:rgba(0,0,0,.28);border-radius:.8rem;white-space:pre-line}
  .projector-correct-answer-fullscreen{position:fixed;inset:0;z-index:100;display:flex;align-items:flex-end;justify-content:center;background-size:cover;background-position:center;color:#fff;text-align:center;padding:2rem 2rem 5vh;box-sizing:border-box}.projector-correct-answer-content{width:min(80rem,100%);padding:1.5rem;background:rgba(0,0,0,.42);backdrop-filter:blur(8px);border-radius:1rem;text-shadow:0 2px 10px #000}.projector-correct-answer-content h1{font-size:clamp(1.5rem,3.2vw,3.2rem);margin:0}.projector-correct-answer-content p{font-size:clamp(1rem,1.9vw,1.8rem);white-space:pre-line;margin:.65rem 0 0}
  .answer-reveal-footer{position:fixed;left:3vw;right:3vw;bottom:3vh;z-index:50;display:flex;flex-direction:column;align-items:center;gap:.7rem;max-height:38vh;overflow:hidden;padding:clamp(.7rem,1.4vw,1.35rem);box-sizing:border-box;border:1px solid rgba(255,255,255,.25);border-radius:1.1rem;background:rgba(8,12,20,.68);backdrop-filter:blur(10px);text-shadow:0 2px 8px rgba(0,0,0,.8)}.answer-reveal-footer .current-correct-answer,.answer-reveal-footer .true-false-correct{font-size:clamp(1.5rem,3.2vw,3.2rem);text-align:center;line-height:1.12}.answer-reveal-footer .reveal-comment{margin:0;font-size:clamp(1rem,1.9vw,1.8rem);text-align:center;line-height:1.25;max-width:95%;white-space:pre-line}
  .projector{position:fixed;inset:0;width:100vw;height:100vh;min-height:100vh;overflow:hidden;box-sizing:border-box;padding:0;background:var(--app-background);color:var(--text-primary);display:flex;flex-direction:column}.projector.theme-active{background:var(--quiz-theme-background);background-image:var(--quiz-theme-background-image,none);background-size:var(--quiz-theme-background-fit,cover);background-position:center;background-repeat:no-repeat;color:var(--quiz-theme-text);font-family:var(--quiz-theme-font-ui,inherit)}.theme-decorations{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1}.theme-decoration{position:absolute;object-fit:contain;transform-origin:center;will-change:transform,opacity;backface-visibility:hidden}.theme-decoration.float{animation:theme-deco-float var(--deco-duration,5s) var(--deco-timing,var(--deco-easing,ease-in-out)) var(--deco-delay,0ms) var(--deco-iteration,infinite)}.theme-decoration.drift{animation:theme-deco-drift var(--deco-duration,6s) var(--deco-timing,var(--deco-easing,ease-in-out)) var(--deco-delay,0ms) var(--deco-iteration,infinite)}.theme-decoration.spin{animation:theme-deco-spin var(--deco-duration,9s) var(--deco-timing,linear) var(--deco-delay,0ms) var(--deco-iteration,infinite)}.theme-decoration.pulse{animation:theme-deco-pulse var(--deco-duration,4s) var(--deco-timing,var(--deco-easing,ease-in-out)) var(--deco-delay,0ms) var(--deco-iteration,infinite)}.theme-decoration.glow{animation:theme-deco-glow var(--deco-duration,4s) var(--deco-timing,var(--deco-easing,ease-in-out)) var(--deco-delay,0ms) var(--deco-iteration,infinite)}.theme-decoration.breathe{animation:theme-deco-breathe var(--deco-duration,5s) var(--deco-timing,var(--deco-easing,ease-in-out)) var(--deco-delay,0ms) var(--deco-iteration,infinite)}@keyframes theme-deco-float{50%{translate:0 calc(var(--deco-amplitude,10) * -1px)}}@keyframes theme-deco-drift{50%{translate:calc(var(--deco-amplitude,10) * 1px) 0}}@keyframes theme-deco-spin{to{transform:translate(-50%,-50%) rotate(360deg)}}@keyframes theme-deco-pulse{50%{opacity:.45;transform:translate(-50%,-50%) scale(calc(1 + var(--deco-amplitude,10) / 200))}}@keyframes theme-deco-glow{50%{filter:drop-shadow(0 0 calc(var(--deco-amplitude,10) * 0.5px) var(--quiz-theme-accent))}}@keyframes theme-deco-breathe{50%{transform:translate(-50%,-50%) scale(calc(1 + var(--deco-amplitude,10) / 300))}}.projector.theme-active .projector-presentation h1,.projector.theme-active .round-finished-projector h1,.projector.theme-active .final-projector h1,.projector.theme-active .special-round-card h1,.projector.theme-active .center h1{font-family:var(--quiz-theme-font-title,inherit)}.projector.theme-active .projector-presentation .presentation-kicker,.projector.theme-active .eyebrow,.projector.theme-active .answer-mode-hint,.projector.theme-active .finish-hint{font-family:var(--quiz-theme-font-meta,inherit)}.projector.theme-active .round-finished-projector{position:fixed;inset:0;width:100vw;height:100vh;min-height:100vh;z-index:20;margin:0;padding:0;box-sizing:border-box;background-size:cover!important;background-position:center!important;background-repeat:no-repeat!important;overflow:hidden}.projector.theme-active .round-finished-layout{position:relative;z-index:2;max-width:100%;max-height:100%;overflow:auto}.projector.theme-active .final-projector,.projector.theme-active .special-round-card,.projector.theme-active .center,.projector.theme-active .lobby-grid,.projector.theme-active .phone-start-projector{position:relative;z-index:2}.center{flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center}.center h1{font-size:clamp(2.5rem,6vw,6rem);margin:.3em 0}.center h2{font-size:clamp(2rem,4vw,4rem)}.eyebrow{text-transform:uppercase;opacity:.7}.token{font-size:clamp(4rem,12vw,10rem)!important;color:var(--primary);letter-spacing:.15em}.lobby-grid{flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:clamp(1rem,3vw,3rem);align-items:center;overflow:hidden}.lobby-waiting{max-width:1500px;width:100%;margin:auto}.waiting-title{font-size:clamp(1.4rem,2.5vw,2.4rem);margin:.5rem 0 1rem}.waiting-instructions{max-width:900px;font-size:clamp(.8rem,1.2vw,1.25rem);line-height:1.25}.waiting-instructions li{margin:.2rem 0}.waiting-instructions ol{margin:.8rem 0;padding-left:1.5em}.waiting-instructions li{margin:.45rem 0}.waiting-qr{min-height:420px;justify-content:center}.qr-placeholder{width:min(60vh,420px);aspect-ratio:1;background:#fff;color:#222;border-radius:1rem;display:grid;place-items:center;text-align:center;padding:2rem;box-sizing:border-box;font-size:clamp(1.2rem,2vw,1.7rem);font-weight:700}.waiting-qr>p{opacity:.7;text-align:center;max-width:420px}.qr-card{display:flex;flex-direction:column;align-items:center;gap:1rem}.qr-card img{width:min(52vh,360px);background:#fff;padding:1rem;border-radius:1rem}.qr-card code{max-width:100%;word-break:break-all}.instructions{font-size:clamp(.85rem,1.35vw,1.35rem);line-height:1.3;text-align:left}.projector header{display:flex;justify-content:space-between;font-size:clamp(1rem,1.4vw,1.4rem);flex:0 0 auto}.projector header strong{font-size:clamp(1.35rem,2vw,2rem);color:var(--primary)}.content,.video-question-overlay.theme-active{font-family:var(--quiz-theme-font-family,inherit);flex:1;min-height:0;overflow:hidden;display:grid;grid-template-rows:minmax(0,auto) minmax(0,auto) minmax(0,1fr) auto;align-items:center;justify-items:center;text-align:center;gap:clamp(.35rem,1vh,1rem);padding:clamp(.35rem,1vh,1rem);box-sizing:border-box} .content.theme-active{background:var(--quiz-theme-background);background-image:var(--quiz-theme-background-image,none);background-size:var(--quiz-theme-background-fit,cover);background-position:center;background-repeat:no-repeat;color:var(--quiz-theme-text);border-radius:var(--quiz-theme-radius);margin:.25rem;box-shadow:var(--quiz-theme-shadow);overflow:hidden}.content.theme-active .answer{background:var(--quiz-theme-answer-bg,var(--quiz-theme-answer));color:var(--quiz-theme-answer-text);border-radius:var(--quiz-theme-radius);box-shadow:0 8px 22px rgba(0,0,0,.12)}.content.theme-active .answer-letter{background:var(--quiz-theme-accent);color:var(--quiz-theme-accent-text);border-color:color-mix(in srgb,var(--quiz-theme-accent) 70%,#fff 30%)}.content.theme-active .answer-mode-hint{color:var(--quiz-theme-text);opacity:.82}.content.theme-active h1{transform:scale(var(--quiz-theme-font-scale));transform-origin:center}.content.theme-active .answered{color:var(--quiz-theme-text)}.projector-question-image-bg{position:absolute;inset:0;z-index:0;background-size:cover;background-position:center;background-repeat:no-repeat;pointer-events:none}.content.question-image-background{position:fixed;inset:0;z-index:2;min-height:100vh;width:100vw;box-sizing:border-box;padding:5vh 5vw;background:transparent!important;border-radius:0;isolation:isolate;color:#fff;text-shadow:0 2px 8px rgba(0,0,0,.85)}.content.question-image-background>*:not(.projector-question-image-bg){position:relative;z-index:1}.content.question-image-background .answer{background:rgba(15,15,15,.66);color:#fff;border:1px solid rgba(255,255,255,.35)}.content h1{font-size:clamp(1.5rem,4vw,5rem);max-width:94%;max-height:20vh;overflow:hidden;margin:0;line-height:1.08;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical}.image{display:block;max-width:96vw;max-height:54vh;width:auto;height:auto;object-fit:contain;object-position:center}.has-image .image{max-height:54vh}.has-image.many-answers .image{max-height:32vh}.has-image.many-answers .image,.has-video.many-answers .video{max-height:22vh}.image.audio-companion{width:min(94vw,1400px);height:auto;max-height:26vh}.video{width:100vw;height:100vh;max-width:100vw;max-height:100vh;object-fit:contain;object-position:center;background:#000}.media-play{font-size:clamp(1rem,1.5vw,1.25rem);padding:.6rem 1rem}.answers{width:min(1100px,94vw);min-height:0;max-height:42vh;overflow:hidden;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(.35rem,1vw,1rem);align-self:stretch}.progressive-answer-grid .answer{visibility:hidden}.progressive-answer-grid .answer.frame-visible{visibility:visible}.progressive-answer-grid .answer.answer-placeholder span{visibility:hidden}.progressive-answer-grid .answer .answer-letter{visibility:hidden}.progressive-answer-grid .answer.text-visible .answer-letter{visibility:visible}.answer{min-height:0;overflow:hidden;padding:clamp(.45rem,1vw,1.1rem);text-align:left;background:var(--surface);border-radius:.8rem;font-size:clamp(.9rem,1.7vw,1.8rem);line-height:1.15;display:grid;grid-template-columns:clamp(1.8rem,3vw,2.6rem) minmax(0,1fr);gap:.55rem;align-items:center}.answer span{min-width:0;overflow:hidden;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow-wrap:anywhere}.answer-mode-hint{font-size:clamp(.9rem,1.6vw,1.4rem);font-weight:800;opacity:.82;margin:.1rem 0}.answer-letter{display:grid;place-items:center;width:2.55rem;height:2.55rem;min-width:2.55rem;min-height:2.55rem;border-radius:50%;background:linear-gradient(145deg,#ffad45,#f45a1c);color:white;font-weight:900;box-shadow:0 3px 10px rgba(0,0,0,.2);border:2px solid rgba(255,255,255,.25)}.correct-answer{animation:correct-flash .85s ease-in-out 2}@keyframes correct-flash{0%,100%{opacity:1}50%{opacity:.35}}.current-correct-answer{font-size:clamp(1.1rem,2vw,2rem);font-weight:700;padding:.7rem 1.2rem;border-radius:.8rem;background:rgba(25,135,84,.92);color:#fff;box-shadow:0 6px 22px rgba(0,0,0,.2)}.answered{opacity:.7}.corner-timer{position:fixed;right:1.25rem;top:1rem;z-index:30;padding:.45rem .75rem;border-radius:.7rem;background:color-mix(in srgb,var(--surface) 94%,transparent);border:1px solid color-mix(in srgb,var(--primary) 20%,var(--surface-light));box-shadow:0 5px 18px rgba(0,0,0,.16);font-size:clamp(1rem,1.8vw,1.5rem);font-weight:800}.phone-start-projector{width:min(1000px,94vw);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.5rem;max-height:92vh;overflow:hidden}.phone-start-projector h1{font-size:clamp(2rem,5vw,5rem);margin:.1rem 0}.phone-qr-grid{display:flex;justify-content:center;align-items:flex-start;gap:clamp(1rem,3vw,3rem);flex-wrap:wrap}.phone-qr-item{display:flex;flex-direction:column;align-items:center;gap:.4rem;max-width:320px;text-align:center}.phone-qr-item small{opacity:.7;max-width:280px}.phone-start-qr{width:min(28vh,280px);aspect-ratio:1;background:#fff;padding:.45rem;border-radius:.6rem}.phone-start-instructions{max-width:900px;font-size:clamp(.8rem,1.2vw,1.1rem);line-height:1.25;text-align:left;margin:.3rem 0;padding-left:1.4rem}.phone-start-instructions li{margin:.15rem 0}.round-finished-projector{position:fixed;inset:0;z-index:10;width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;text-align:center;margin:0;padding:2rem;box-sizing:border-box;background-size:cover;background-position:center;background-repeat:no-repeat}.round-finished-projector h1{font-size:clamp(3rem,7vw,7rem);line-height:1.08;margin:0;max-width:94%;overflow-wrap:anywhere}.final-projector{width:min(1100px,94vw);text-align:center;margin:auto}.final-projector h1{font-size:clamp(2.5rem,5vw,5rem);margin:.2rem 0 1rem}.final-table{width:100%;border-collapse:collapse;background:var(--surface);border-radius:1rem;overflow:hidden;font-size:clamp(1rem,2vw,1.5rem)}.projector-award{display:inline-flex;width:1.8em;height:1.8em;vertical-align:middle;margin-left:.35rem}.projector-award svg{width:100%;height:100%}.projector-award.c1{color:#f6c344}.projector-award.c2{color:#c7cbd3}.projector-award.c3{color:#b8784a}.final-table th,.final-table td{padding:.8rem 1rem;border-bottom:1px solid var(--surface-light);text-align:left}.final-table th:first-child,.final-table td:first-child,.final-table th:last-child,.final-table td:last-child{text-align:center}.finish-hint{opacity:.7;font-size:1rem}@media(max-height:800px){.content,.video-question-overlay.theme-active{font-family:var(--quiz-theme-font-family,inherit);gap:.25rem;padding:.25rem}.content h1{max-height:16vh}.answers{max-height:36vh}.answer{padding:.35rem}.answer-letter{width:2.2rem;height:2.2rem;min-width:2.2rem;min-height:2.2rem}.image{max-height:40vh}}@media(max-width:55rem){.lobby-grid{grid-template-columns:1fr}.answers{grid-template-columns:1fr}.content h1{max-height:18vh}.has-image .image{max-height:24vh}}

  .video-preroll{position:relative;width:100vw;height:100vh;min-height:100vh;display:flex;align-items:center;justify-content:center;box-sizing:border-box;padding:0;background:var(--app-background);overflow:hidden}
  .video-preroll-player{width:100vw;height:100vh;max-width:none;max-height:none;object-fit:contain;background:var(--app-background);border-radius:0;transform:translateZ(0);will-change:transform;transform:translateZ(0);will-change:transform;box-shadow:none;display:block}
.phone-lobby-projector{min-height:100%;}.qr-waiting{padding:1rem;opacity:.65}.phone-lobby-count{margin:.2rem 0;opacity:.8;text-align:center}.projector button{display:none!important;pointer-events:none!important}
  .video-preroll-caption{position:absolute;left:50%;bottom:3vh;transform:translateX(-50%);display:flex;flex-direction:column;gap:.2rem;align-items:center;padding:.7rem 1rem;border-radius:.8rem;background:rgba(0,0,0,.6);backdrop-filter:blur(6px);font-size:clamp(1rem,1.5vw,1.35rem)}
  .video-preroll-caption small{opacity:.8}
  .video-question-overlay{position:absolute;left:5vw;right:5vw;bottom:3vh;margin-inline:auto;width:max-content;max-width:90vw;box-sizing:border-box;max-height:40vh;overflow:auto;padding:clamp(.7rem,1.4vw,1.5rem);border:var(--quiz-video-overlay-border-width,1px) solid color-mix(in srgb,var(--quiz-video-overlay-border) var(--quiz-video-overlay-border-opacity,28%),transparent);border-radius:var(--quiz-video-overlay-radius,18px);background:color-mix(in srgb,var(--quiz-video-overlay-bg) var(--quiz-video-overlay-opacity,38%),transparent);backdrop-filter:blur(var(--quiz-video-overlay-blur,14px));box-shadow:0 1rem var(--quiz-video-overlay-shadow-blur,32px) color-mix(in srgb,#000 var(--quiz-video-overlay-shadow-opacity,28%),transparent);text-align:center;color:var(--quiz-video-overlay-text,#fff);z-index:25}
  .video-question-overlay h1{margin:0 auto;max-width:96%;line-height:1.08;color:var(--quiz-video-overlay-text,#fff)}
  /* Projection is a clean, edge-to-edge output: no interactive controls on the public screen. */
  .projector{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;min-height:100vh!important;padding:0!important;border-radius:0!important}
  .projector button,.projector input,.projector select,.projector textarea{display:none!important;visibility:hidden!important;pointer-events:none!important}
  .projector-question-image-bg{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;background-size:cover!important;background-position:center!important}
  .content.question-image-background{padding:4vh 4vw!important;margin:0!important}
  .video-preroll{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;padding:0!important}
  .final-table{background:#fff;color:#151515}.final-table th{background:#fff;color:#151515;border-bottom:2px solid #222}.final-table td{background:#fff;color:#151515}.final-table tbody tr:nth-child(even) td{background:#f4f4f4}

  
  .video-question-overlay .answer{background:var(--quiz-theme-answer-bg,var(--quiz-theme-answer,rgba(255,255,255,.9)));color:var(--quiz-theme-answer-text,#111);border-radius:var(--quiz-theme-radius,.8rem)}
  .video-question-overlay .answer-letter{background:var(--quiz-theme-accent,#f45a1c);color:var(--quiz-theme-accent-text,#fff)}
  @media(max-width:55rem){.video-question-overlay{max-height:46vh;padding:.7rem}.video-question-overlay h1{font-size:clamp(1.1rem,4.5vw,2.2rem)!important}}
.round-special-intro{display:grid;place-items:center;min-height:100vh}.special-round-card{width:min(1000px,90vw);padding:2.2rem;border-radius:1.5rem;background:var(--surface);box-shadow:0 18px 60px rgba(0,0,0,.2);text-align:center}.special-round-card h1{font-size:clamp(2.4rem,6vw,5.5rem);margin:.3rem 0 1.5rem}.special-round-card p{font-size:clamp(1.15rem,2.1vw,2rem);line-height:1.35;margin:.55rem 0}.three-plus-one-visual{display:flex;justify-content:center;align-items:center;gap:.7rem;flex-wrap:wrap;margin:1.5rem 0}.three-plus-one-visual span,.three-plus-one-visual b{padding:.65rem .9rem;border-radius:.7rem;background:var(--surface-light);font-size:1.4rem;font-weight:900}.three-plus-one-visual b{background:var(--primary);color:#fff}.special-round-hint{opacity:.7!important;font-size:1rem!important}@media(max-width:700px){.special-round-card{padding:1.2rem}}

  /* Correct-answer overlay stays anchored at the bottom; media images retain priority. */
  .content.question-image-background{display:flex!important;flex-direction:column!important;justify-content:flex-end!important;align-items:center!important;gap:.45rem!important;padding:2vh 3vw 3vh!important}
  .content.question-image-background .projector-question-image-bg{position:fixed!important;inset:0!important;background-size:cover!important;background-position:center!important;z-index:0!important}
  .content.question-image-background .answer-mode-hint{margin-top:auto}
  .content.question-image-background h1{max-width:94vw;max-height:30vh;font-size:clamp(1.4rem,3.5vw,3.6rem)!important;padding:.55rem 1rem;border-radius:.8rem;background:rgba(0,0,0,.42);backdrop-filter:blur(5px)}
  .content.question-image-background .answers{max-height:30vh}
  .answer-reveal-footer{position:fixed!important;left:3vw;right:3vw;bottom:3vh;z-index:100!important;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.45rem;max-width:94vw;max-height:38vh;overflow:hidden;margin:0;padding:clamp(.7rem,1.4vw,1.35rem);box-sizing:border-box;border:1px solid rgba(255,255,255,.25);border-radius:1rem;background:rgba(8,12,20,.68);backdrop-filter:blur(10px)}
  .answer-reveal-layout:not(.question-image-background){display:flex!important;flex-direction:column!important;justify-content:flex-end!important;gap:.5rem!important;padding:2vh 3vw!important}
  .answer-reveal-layout .current-correct-answer{max-width:94vw;text-align:center;font-size:clamp(1.15rem,2.5vw,2.5rem);padding:.55rem 1rem}
  .reveal-comment{margin:0;max-width:92vw;padding:.5rem .9rem;border-radius:.7rem;background:rgba(0,0,0,.72);color:#fff;font-size:clamp(1rem,1.8vw,1.8rem);line-height:1.2;text-align:center;box-shadow:0 5px 20px rgba(0,0,0,.25)}
  .true-false-correct{display:flex;justify-content:center;align-items:center}
  .true-false-correct span{display:inline-block;width:max-content;max-width:90vw;padding:.28em .55em;border:2px solid rgba(255,255,255,.88);border-radius:.28em;background:rgba(20,110,65,.94);color:#fff;font-size:clamp(1.6rem,4vw,3.8rem);font-weight:900;line-height:1.05;text-align:center;box-shadow:0 5px 22px rgba(0,0,0,.3)}
  .final-results-table-slide{width:98vw!important;max-width:none!important;min-height:100vh;justify-content:center;box-sizing:border-box;padding:1.5vh 1vw;gap:.35rem!important}
  .final-results-table-slide h1{font-size:clamp(1.5rem,3vw,3.2rem)!important}
  .final-results-table-wrap{overflow:visible!important;width:100%!important}
  .final-results-table{width:100%!important;min-width:0!important;table-layout:auto!important;font-size:clamp(.7rem,calc(var(--final-density) * 1.1vw),1.35rem)!important}
  .final-results-table th{font-size:clamp(.65rem,.95vw,1.1rem);padding:.35rem .3rem!important;white-space:nowrap}
  .final-results-table td{padding:.3rem .35rem!important;white-space:nowrap;background:#fff!important;color:#151515!important}.final-results-table tbody tr:nth-child(even) td{background:#fff!important}
  .final-results-table .final-name{min-width:0!important;max-width:32vw;white-space:nowrap;font-size:clamp(.85rem,1.25vw,1.4rem)}
  .final-results-table .final-place{font-size:clamp(.8rem,1.3vw,1.45rem)}
  .final-results-table .final-total{font-size:clamp(1rem,1.65vw,1.8rem)!important}
  .block-finish-slide{position:fixed!important;inset:0!important;z-index:50!important;width:100vw!important;height:100vh!important;min-height:100vh!important;display:flex!important;align-items:center!important;justify-content:center!important;flex-direction:column!important;margin:0!important;padding:2rem!important;box-sizing:border-box!important;background-size:cover!important;background-position:center!important;background-repeat:no-repeat!important;text-align:center!important;overflow:hidden!important}.block-finish-slide{border-radius:0!important;background-color:var(--quiz-theme-background,#111)}.block-finish-slide.theme-finish-background{background-size:var(--quiz-theme-background-fit,cover)!important}.block-finish-slide .round-finished-layout{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:clamp(.5rem,2vh,1.25rem);width:100%;height:100%;margin:auto;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;backdrop-filter:none;text-align:center}.block-finish-slide h1{max-width:min(1100px,90vw);padding:0;border:0;border-radius:0;background:transparent;backdrop-filter:none;box-shadow:none;text-wrap:balance;margin:0 auto}

  /* Final-round image/background must fill the projector viewport even when a custom theme is active. */
  .projector .round-finished-projector,
  .projector .block-finish-slide {
    position: fixed !important; inset: 0 !important; width: 100vw !important;
    height: 100vh !important; min-height: 100vh !important; margin: 0 !important;
    box-sizing: border-box !important; background-position: center !important;
    background-repeat: no-repeat !important; background-size: cover !important;
    border-radius: 0 !important; overflow: hidden !important;
  }

/* v1.0.127 — line spacing per text role from the selected visual theme */
.projector.theme-active .content h1,
.projector.theme-active .projector-presentation h1,
.projector.theme-active .round-finished-projector h1,
.projector.theme-active .final-projector h1,
.projector.theme-active .special-round-card h1,
.projector.theme-active .center h1{line-height:var(--quiz-theme-line-height-title,var(--quiz-theme-line-height,1.2))}
.projector.theme-active .content h1{font-family:var(--quiz-theme-font-question,inherit);line-height:var(--quiz-theme-line-height-question,var(--quiz-theme-line-height,1.2))}
.projector.theme-active .content .answer,
.projector.theme-active .final-table,
.projector.theme-active .intermediate-table{line-height:var(--quiz-theme-line-height-answer,var(--quiz-theme-line-height,1.2))}
.projector.theme-active .projector-presentation p,
.projector.theme-active .prequestion-intro,
.projector.theme-active .finish-hint,
.projector.theme-active .eyebrow,
.projector.theme-active .answer-mode-hint{line-height:var(--quiz-theme-line-height-meta,var(--quiz-theme-line-height,1.2))}
.projector.theme-active button,.projector.theme-active .instructions{line-height:var(--quiz-theme-line-height-ui,var(--quiz-theme-line-height,1.2))}


  /* v1.1.8: keep the whole question visible and place answer frames beneath it. */
  .projector > .content,
  .projector > .content.question-image-background {
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    align-items: center;
    gap: clamp(.45rem, 1.2vh, 1rem);
    padding: clamp(1rem, 3vh, 2.5rem) clamp(1rem, 4vw, 4rem);
    overflow-y: auto;
  }
  .projector > .content h1 {
    flex: 0 0 auto;
    max-width: 96%;
    max-height: none;
    overflow: visible;
    display: block;
    -webkit-line-clamp: unset;
    line-clamp: unset;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    text-wrap: balance;
    margin: 0 0 clamp(.6rem, 1.8vh, 1.4rem);
  }
  .projector > .content .answers {
    flex: 0 0 auto;
    margin-top: clamp(.4rem, 1.5vh, 1.2rem);
    width: min(1100px, 94vw);
    max-height: 48vh;
  }
  .phone-wifi-qr-placeholder {
    display: grid;
    place-items: center;
    min-height: 9rem;
    padding: 1rem;
    border: 1px dashed rgba(255,255,255,.35);
    border-radius: .8rem;
    font-size: clamp(.8rem, 1.2vw, 1rem);
    line-height: 1.4;
    opacity: .8;
  }

  .block-answer-reveal-card.reveal-image-card{background-size:100% 100%,contain;background-repeat:no-repeat;background-color:#000}
  .theme-active{isolation:isolate}
  .theme-background-video{position:absolute;inset:0;display:block;width:100%;height:100%;max-width:none;max-height:none;object-fit:var(--quiz-theme-background-fit,cover);object-position:center;pointer-events:none;z-index:-1}

  /* v1.3.7: answer windows and the info card of a tour are DARK semi-transparent "glass" panels with a slightly blurred
     background, so white text reads well on any background. The lit correct answer stays solid. */
  .content .answer:not(.correct-answer){
    background:rgba(10,14,22,.64)!important;color:#fff!important;
    -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
    border:1px solid rgba(255,255,255,.26);text-shadow:0 1px 2px rgba(0,0,0,.45);
  }
  .content .answer:not(.correct-answer) *{color:#fff!important}
  .special-round-card{background:rgba(10,14,22,.64);color:#fff;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
  .special-round-card *{color:#fff}

  /* v1.3.6: the question over a picture is a compact translucent frame at the bottom (at most ~24% of the height). */
  .content.question-image-background h1{max-height:24vh!important;overflow:hidden;font-size:clamp(1.1rem,4vh,3rem)!important;line-height:1.15;padding:.45rem 1rem;text-wrap:balance;background:rgba(12,16,24,.46);-webkit-backdrop-filter:blur(7px);backdrop-filter:blur(7px)}
  .content.question-image-background .answers{max-height:22vh!important;overflow:hidden}
  .content.question-image-background .answer{font-size:clamp(.9rem,3.2vh,2rem)!important;padding:.35rem .8rem}
  .projector-sound-hint{position:fixed;left:50%;bottom:1.2rem;transform:translateX(-50%);z-index:10000;padding:.7rem 1.4rem;border:none;border-radius:2rem;background:rgba(0,0,0,.78);color:#fff;font-size:1.15rem;cursor:pointer;box-shadow:0 4px 18px rgba(0,0,0,.4)}
  /* v1.14.2: font roles - the question font only for the question, the answer font for answer plates, no legacy single font */
  .projector.theme-active .content,.video-question-overlay.theme-active{font-family:var(--quiz-theme-font-ui,inherit)}
  .projector.theme-active .content .answer,.video-question-overlay.theme-active .answer{font-family:var(--quiz-theme-font-answer,inherit);line-height:var(--quiz-theme-line-height-answer,var(--quiz-theme-line-height,1.2))}
  .video-question-overlay.theme-active h1{font-family:var(--quiz-theme-font-question,inherit)}
  .projector.theme-active .content .answered,.projector.theme-active .content .timer{font-family:var(--quiz-theme-font-meta,inherit)}
  /* v1.14.5: slides of the mobile game follow the paper game: header, single column of plates, flashing right answer */
  .projector header.projector-header{display:flex;justify-content:space-between;align-items:center;gap:1rem;padding:.6rem 1.4rem;font-size:clamp(1rem,1.6vw,1.6rem);opacity:.92;line-height:1.2;font-family:var(--quiz-theme-font-meta,inherit)}
  .projector header.projector-header strong{color:inherit;font-size:inherit;font-weight:800}
  .projector > .content .answers{grid-template-columns:1fr;width:min(1100px,95%)}
  .projector > .content .answer{border-radius:1rem}
  .projector > .content .answer.correct-answer{background:var(--primary);color:#fff;box-shadow:0 0 0 3px var(--primary);animation:gp-correct-flash .85s ease-in-out 2}
  .projector > .content.theme-active .answer.correct-answer{background:var(--quiz-theme-accent);color:var(--quiz-theme-accent-text);box-shadow:0 0 0 3px var(--quiz-theme-accent)}
  .projector > .content .answer.correct-answer *{color:inherit!important}
  @keyframes gp-correct-flash{0%,100%{filter:none}50%{filter:brightness(1.25)}}
  .block-answer-reveal-card.paper-reveal{gap:.6rem;text-shadow:none}
  .paper-reveal .paper-reveal-kicker{font-size:clamp(1rem,1.8vw,1.8rem);opacity:.85;font-family:var(--quiz-theme-font-meta,inherit)}
  .paper-reveal .paper-reveal-counter{margin:0;font-size:clamp(2rem,5vw,5rem);font-family:var(--quiz-theme-font-title,inherit)}
  .paper-reveal .paper-reveal-question{margin:0;max-width:94%;font-size:clamp(1.4rem,3.2vw,3.2rem);line-height:1.1;font-family:var(--quiz-theme-font-question,inherit)}
  .block-answer-reveal-card .paper-reveal-options{width:min(1100px,95%);padding:0;background:none;display:grid;grid-template-columns:1fr;gap:.55rem;max-width:95%;text-align:left}
  .block-answer-reveal-card .paper-reveal-options .answer{padding:.7rem 1rem;border-radius:1rem;background:var(--quiz-theme-answer-bg,var(--surface));color:var(--quiz-theme-answer-text,var(--text-primary));font-size:clamp(1.1rem,2vw,2rem);max-width:none}
  .block-answer-reveal-card .paper-reveal-options .answer.correct-answer{background:var(--quiz-theme-accent,var(--primary));color:var(--quiz-theme-accent-text,#fff);box-shadow:0 0 0 3px var(--quiz-theme-accent,var(--primary));animation:gp-correct-flash .85s ease-in-out 2}
  .block-answer-reveal-card .paper-reveal-options .answer span{display:block;-webkit-line-clamp:unset}
  .paper-reveal .paper-reveal-label{font-size:clamp(1rem,2vw,2rem);opacity:.85;padding:0;background:none}
  .paper-reveal .paper-reveal-answer{display:block;font-size:clamp(2rem,6vw,5rem);line-height:1.1;font-family:var(--quiz-theme-font-answer,inherit);animation:gp-correct-flash .85s ease-in-out 2}
  .block-answer-reveal-card .paper-reveal-comment{background:var(--quiz-theme-answer-bg,rgba(0,0,0,.28));color:var(--quiz-theme-answer-text,#fff);border-radius:var(--quiz-theme-radius,.8rem)}
  /* The text of the tour stays visible over its picture */
  .prequestion-intro { position: relative; z-index: 5; background: #000a; color: #fff; border-radius: 0.8rem; padding: 0.6rem 1.2rem; }
</style>
