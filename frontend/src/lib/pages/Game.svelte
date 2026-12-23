<script module lang="ts">
  import { moveToSecondScreen, openOrFocusProjector, projectorUrl } from "$lib/utils/projectorWindow";
  import { closeConcertUrls, concertSetup, findConcertBreak, openConcertPayload, type ConcertPayload } from "$stores/concertStore";
  import ConcertOperatorPanel from "$components/ConcertOperatorPanel.svelte";
  import type { GameConfig, PlayerSummary, Scores } from "$api/models";

  export interface GameData {
    // ID of the current player
    id: SessionId;
    // Current game token
    token: string;
    // Current game config
    config: GameConfig;
    // Whether we are the host
    host: boolean;
    // The current player name
    name?: string | undefined;
    wifi?: { ssid: string; password: string };
  }
</script>

<script lang="ts">
  import { confirmDialog } from "$stores/dialogStore.svelte.ts";
  import ProjectorFullscreenButton from "$components/ProjectorFullscreenButton.svelte";
  import {
    ServerEvent,
    type PlayerData,
    GameState,
    type Question,
    type Score,
    type SessionId,
    ScoreType,
    removeReasonText,
    type GameSummary,
    RemoveReason,
    ClientMessage,
    HostAction,
    QuestionType
  } from "$api/models";

  import { errorDialog } from "$stores/dialogStore.svelte.ts";
  import { recordError } from "$stores/errorLogStore";
  import { putProjectorThemes } from "$lib/utils/projectorThemes";

  import AnsweredView from "$pages/game/AnsweredView.svelte";
  import FinishedView from "$pages/game/FinishedView.svelte";
  import BlockFinishedView from "$pages/game/BlockFinishedView.svelte";
  import QuestionView from "$pages/game/QuestionView.svelte";
  import LobbyView from "$pages/game/LobbyView.svelte";
  import ScoreView from "$pages/game/ScoreView.svelte";
  import Waiting from "$pages/game/Waiting.svelte";
  import Starting from "$pages/game/Starting.svelte";
  import Loading from "$pages/Loading.svelte";
  import stateContext from "$lib/context/state";
  import socketContext from "$lib/context/socket";
  import { onMount } from "svelte";
  import { recordWarning } from "$stores/errorLogStore";
  import { createTimerStore } from "$lib/stores/timerStore.svelte";
  import { preloadImage, formatImageUrl } from "$lib/api/http";
  import { leave, doHostAction } from "$lib/api/actions";
  import { saveAnalyticsGame, type AnalyticsMode } from "$lib/analytics";

  interface Props {
    gameData: GameData;
  }

  let { gameData: gameDataProp }: Props = $props();

  // v1.6.1: when the operator leaves the game (or the session ends) the parent first hands over `undefined` and only then
  // removes this screen. The game views read `gameData.token` / `gameData.config` directly, so that last update threw
  // "t.gameData is undefined" (log of 22.11, 10:29). The last real game data is kept until the screen is gone.
  let lastGameData: GameData | undefined;
  const gameData = $derived.by<GameData>(() => {
    if (gameDataProp) lastGameData = gameDataProp;
    return (gameDataProp ?? lastGameData) as GameData;
  });

  const appState = stateContext.get();
  const socket = socketContext.get();

  const timerStore = createTimerStore();

  // Player data loaded over the network
  let remotePlayerData: PlayerData[] = $state([]);

  let gameState: GameState = $state(GameState.Lobby);

  // The current game summary
  let summary: GameSummary | null = $state(null);

  let question: Question | null = $state(null);

  let score: Score = $state({ ty: ScoreType.Incorrect });
  let blockFinished: { name: string; show_correct_answers: boolean; show_intermediate_results: boolean; answers: string[]; reveal_items: { question_text: string; question_image_uuid: string | null; reveal_image_uuid: string | null; reveal_audio_uuid: string | null; reveal_video_uuid: string | null; reveal_comment_enabled: boolean; reveal_comment: string; reveal_comment_duration: number; options: string[]; correct_answers: string[] }[]; scores: Scores } | null = $state(null);
  let roundResults: { name: string; scores: Scores }[] = $state([]);
  let hostRoundReveal: { name: string; items: { question_text: string; question_image_uuid: string | null; reveal_image_uuid: string | null; reveal_audio_uuid: string | null; reveal_video_uuid: string | null; reveal_comment_enabled: boolean; reveal_comment: string; reveal_comment_duration: number; options: string[]; correct_answers: string[] }[] } | null = $state(null);
  let currentCorrectAnswer: { question_text: string; correct_answers: string[]; reveal_image_uuid?: string | null; reveal_comment_enabled?: boolean; reveal_comment?: string } | null = $state(null);
  let scores: Scores = $state({});
  let operatorAnswers: { id: SessionId; name: string; question_index: number; answer: string; elapsed_ms: number }[] = $state([]);
  let onlineProjectorChannel: BroadcastChannel | null = null;
  let onlineProjectorBroadcastTimer: ReturnType<typeof setTimeout> | null = null;
  // Version stamp of the newest full snapshot (strictly increasing). The projector
  // uses it to ignore stale copies and to notice that it missed an update.
  let lastOnlineSnapshotStamp = 0;
  // Wall-clock time of the last full snapshot; timer-only ticks send full snapshots
  // at most this often (everything else is covered by the effect below).
  let lastOnlineFullBroadcastAt = 0;
  const ONLINE_FULL_SNAPSHOT_INTERVAL_MS = 2000;
  const ONLINE_SYNC_KEY = "klark-quizmaster-online-game-sync";
  let recoveryQuestion = $state(1);
  let projectorMediaBlocked = $state(false);
  let preGameMusic = $state<HTMLAudioElement | null>(null);
  let preGameMusicBlocked = $state(false);
  let gameVolume = $state(1);
  let analyticsStartedAt = $state(Date.now());
  let analyticsRecorded = $state(false);
  let showFinalTable = $state(false);

  function applyGameVolume(value: number) {
    gameVolume = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1));
    if (preGameMusic) preGameMusic.volume = 0.55 * gameVolume;
  }

  function handleGameVolumeChanged(event: Event) {
    const value = (event as CustomEvent<number>).detail;
    applyGameVolume(Number(value));
  }

  function handleStorage(event: StorageEvent) {
    if (event.key !== "klark-quizmaster-game-volume" || event.newValue == null) return;
    applyGameVolume(Number(event.newValue));
  }

  function startPreGameMusic() {
    if (!preGameMusic || !gameData?.host) return;
    preGameMusic.loop = true;
    preGameMusic.volume = 0.55 * gameVolume;
    void preGameMusic.play().then(() => { preGameMusicBlocked = false; }).catch(() => { preGameMusicBlocked = true; });
  }

  $effect(() => {
    const shouldPlay = gameData?.host && (gameState === GameState.Lobby || gameState === GameState.Starting || gameState === GameState.PhoneRules);
    if (!preGameMusic) return;
    if (shouldPlay) startPreGameMusic();
    else preGameMusic.pause();
  });

  $effect(() => {
    if (!gameData?.host || gameState !== GameState.Finished || !summary || analyticsRecorded) return;
    const finishedAt = Date.now();
    const sorted = [...summary.players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "ru"));
    const rounds = summary.rounds.map((round, index) => {
      const previous = index > 0 ? summary.rounds[index - 1].scores : {};
      return { name: round.name, scores: summary.players.map((player) => Math.max(0, (round.scores[player.id] ?? 0) - (previous[player.id] ?? 0))) };
    });
    const analyticsMode: AnalyticsMode = gameData?.config.phone_game_mode === "speed" ? "phone-speed" : "phone";
    saveAnalyticsGame({
      id: `phone-${gameData?.token}-${analyticsStartedAt}`, gameType: "quiz", quizName: gameData?.config.name || "Без названия", mode: analyticsMode,
      startedAt: analyticsStartedAt, finishedAt, durationSec: Math.max(0, Math.round((finishedAt - analyticsStartedAt) / 1000)),
      questionCount: gameData?.config.question_count ?? 0, roundCount: rounds.length, participantCount: sorted.length,
      totalPoints: sorted.reduce((sum, item) => sum + item.score, 0), winner: sorted[0]?.name ?? "",
      participants: sorted.map((item, i) => ({ name: item.name, score: item.score, place: i + 1 })), rounds
    });
    analyticsRecorded = true;
  });

  // "Показ правильных ответов: автоматически". After the answers are checked the host screen would wait for a click
  // on "Следующий вопрос"; in automatic mode the game goes on by itself once the correct answer has been shown.
  const hostRevealAuto = (() => { try { return localStorage.getItem("klark-quizmaster-reveal-control") === "auto"; } catch { return false; } })();
  $effect(() => {
    if (!hostRevealAuto || !gameData?.host || gameState !== GameState.Marked) return;
    const comment = currentCorrectAnswer?.reveal_comment_enabled ? String(currentCorrectAnswer?.reveal_comment ?? "") : "";
    const holdMs = Math.min(30000, Math.max(6000, comment ? 2500 + comment.length * 60 : 0));
    const timer = setTimeout(() => doHostAction(socket, HostAction.Next), holdMs);
    return () => clearTimeout(timer);
  });

  onMount(() => {
    const saved = Number(localStorage.getItem("klark-quizmaster-game-volume"));
    if (Number.isFinite(saved)) applyGameVolume(saved);
    window.addEventListener("klark-game-volume-changed", handleGameVolumeChanged);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("klark-game-volume-changed", handleGameVolumeChanged);
      window.removeEventListener("storage", handleStorage);
    };
  });

  let answered: boolean = $state(false);

  // Fallback player list to use before remote players are loaded
  const defaultPlayers = $derived(
    gameData?.host ? [] : [{ id: gameData?.id, name: gameData?.name ?? "" }]
  );

  // Current player list ordered by scores
  const players: PlayerSummary[] = $derived.by(() => {
    const players =
      remotePlayerData.length > 0 ? remotePlayerData : defaultPlayers;

    // Add the scoring data to the player
    const playersWithScore = players.map((player) => ({
      score: scores[player.id] ?? 0,
      ...player
    }));

    // Sort players list by the player scores if available
    playersWithScore.sort((a, b) => b.score - a.score);

    return playersWithScore;
  });

  async function preloadQuestionImage() {
    if (!question) return;
    // Preload the image
    const preloadedImage = await preloadImage(gameData?.token, question);

    if (preloadedImage !== null && question.image !== null) {
      // Ensure browser compatibility
      if (preloadedImage.decode !== undefined) {
        await preloadedImage.decode();
      }

      question.image.preloaded = preloadedImage;
    }
  }

  async function markReady() {
    // Update the ready state
    try {
      await socket.send({ ty: ClientMessage.Ready });
      console.debug("Server acknowledged ready state");
    } catch (e) {
      console.error("Error while attempting to ready", e);
    }
  }

  async function endGame() {
    if (!(await confirmDialog("Завершить игру?", "Вы точно хотите закончить игру? Будут показаны итоги на текущий момент."))) return;
    doHostAction(socket, HostAction.Finish);
  }

  function finalTableRounds() {
    if (roundResults.length === 0) {
      return [{ name: "Без тура", scores: players.map((player) => player.score) }];
    }
    return roundResults.map((round, index) => {
      const previous = index > 0 ? roundResults[index - 1].scores : {};
      return {
        name: round.name,
        scores: players.map((player) => Math.max(0, (round.scores[player.id] ?? 0) - (previous[player.id] ?? 0)))
      };
    });
  }

  // Итоговая таблица — единый режим показа для всех типов игры.
  // Не проверяем phone_game_mode или способ ответа: после GameState.Finished
  // оператор всегда видит только топ-3, а проектор — полную таблицу по кнопке.
  function setFinalTableVisible(visible = true) {
    if (!gameData?.host || gameState !== GameState.Finished) return;
    showFinalTable = visible;
    broadcastOnlineProjector();
  }

  // v1.5: the themes of the game (megabytes) are not part of the snapshot: they are put into IndexedDB once, and the snapshot
  // carries only the key (see utils/projectorThemes.ts). Before, a 28 MB snapshot did not fit into localStorage and the
  // projector never received the game.
  let storedThemesKey: string | null = null;
  function slimGameData() {
    const themes = gameData?.config?.themes ?? [];
    if (!themes.length) return { key: "", data: gameData };
    const key = String(gameData.id ?? gameData.token ?? "game");
    if (storedThemesKey !== key) {
      storedThemesKey = key;
      try { void putProjectorThemes(key, JSON.parse(JSON.stringify(themes))); } catch (error) { storedThemesKey = null; logProjectorFailure("Не удалось сохранить темы игры для проектора", error); }
    }
    return { key, data: { ...gameData, config: { ...gameData.config, themes: [] } } };
  }

  // ---- v1.7: concert number between tours. It is shown by the projector; the server game waits in "BlockFinished".
  let concertPayload = $state<ConcertPayload | null>(null);
  let concertPaused = $state(false);
  let concertEnded = $state(false);
  let concertBlocked = $state(false);
  let concertProgress = $state<{ current: number; duration: number } | null>(null);
  let concertDoneIds = $state<string[]>([]);

  function startConcert(blockId: string) {
    const item = findConcertBreak(blockId);
    if (!item || concertPayload) return;
    concertPayload = openConcertPayload(item);
    concertPaused = false;
    concertEnded = false;
    concertBlocked = false;
    concertDoneIds = [...concertDoneIds, blockId];
    broadcastOnlineProjector();
  }

  /** Ends the number and lets the game go on with the next tour. */
  function finishConcert() {
    if (!concertPayload) return;
    concertPayload = null;
    concertPaused = false;
    concertEnded = false;
    concertBlocked = false;
    closeConcertUrls();
    broadcastOnlineProjector();
    void doHostAction(socket, HostAction.Next);
  }

  function toggleConcertPause() {
    concertPaused = !concertPaused;
    broadcastOnlineProjector();
  }

  function makeProjectorSnapshot() {
    lastOnlineSnapshotStamp = Math.max(Date.now(), lastOnlineSnapshotStamp + 1);
    const slim = slimGameData();
    const snapshot = {
      syncAt: lastOnlineSnapshotStamp,
      themesKey: slim.key,
      gameData: slim.data,
      gameState,
      question,
      players,
      scores,
      timerMs: timerStore.current,
      answeredPlayers: operatorAnswers.map((item) => item.id),
      hostRoundReveal,
      currentCorrectAnswer,
      showFinalTable,
      finalTableRounds: finalTableRounds(),
      wifi: gameData?.wifi,
      concert: concertPayload ? { ...concertPayload, paused: concertPaused } : null,
      blockFinished: blockFinished ? {
        name: blockFinished.name,
        show_correct_answers: blockFinished.show_correct_answers,
        show_intermediate_results: blockFinished.show_intermediate_results,
        reveal_items: blockFinished.reveal_items ?? [],
        scores: blockFinished.scores
      } : null
    };

    // Question images are preloaded into an HTMLImageElement for the player
    // window. HTMLImageElement cannot be cloned by BroadcastChannel and used
    // to make projector synchronization stop exactly when a question arrived.
    // Strip that browser-only field before sending/storing the snapshot.
    try {
      return JSON.parse(JSON.stringify(snapshot, (key, value) => key === "preloaded" ? undefined : value));
    } catch (error) {
      logProjectorFailure("Не удалось подготовить состояние для второго экрана", error);
      return null;
    }
  }

  // The hand-over of the game to the projector window can fail quietly (a full browser storage, a snapshot that cannot be
  // serialized). The reason is written to the daily log, at most once per 30 seconds.
  let lastProjectorFailureLogAt = 0;
  function logProjectorFailure(message: string, error: unknown, bytes?: number) {
    console.error(message, error);
    if (Date.now() - lastProjectorFailureLogAt < 30000) return;
    lastProjectorFailureLogAt = Date.now();
    recordError(message, error instanceof Error ? `${error.name}: ${error.message}` : String(error), { snapshotBytes: bytes ?? null, origin: window.location.origin });
  }

  function openOperatorProjector() {
    if (!gameData?.host) return;
    const snapshot = makeProjectorSnapshot();
    if (snapshot) { try { localStorage.setItem("klark-quizmaster-online-game", JSON.stringify(snapshot)); } catch {} }
    // An already open projector is only brought to the front; a new window is made only when there is none.
    const opened = openOrFocusProjector(projectorUrl());
    if (!opened) { errorDialog("Не удалось открыть проектор", "Разрешите всплывающие окна для Klark.QuizMaster."); return; }
    if (opened.created) void moveToSecondScreen(opened.win);
    broadcastOnlineProjector();
  }

  function broadcastOnlineProjector() {
    if (!gameData?.host) return;
    const snapshot = makeProjectorSnapshot();
    if (!snapshot) return;
    lastOnlineFullBroadcastAt = Date.now();
    let serialized = "";
    try {
      serialized = JSON.stringify(snapshot);
      localStorage.setItem("klark-quizmaster-online-game", serialized);
      // Tiny key: lets the projector notice a missed update without reading the whole snapshot.
      localStorage.setItem(ONLINE_SYNC_KEY, String(snapshot.syncAt));
    } catch (error) {
      logProjectorFailure("Не удалось сохранить состояние второго экрана", error, serialized.length);
    }
    try {
      onlineProjectorChannel?.postMessage({ type: "state", snapshot });
    } catch (error) {
      logProjectorFailure("Не удалось передать состояние на второй экран", error, serialized.length);
    }
  }

  // The gameplay timer is animated with requestAnimationFrame. Projector state
  // does not need a full JSON snapshot at 60 Hz: cap timer-driven synchronization
  // at 4 Hz while keeping non-timer state changes immediate.
  function scheduleOnlineProjectorBroadcast() {
    if (!gameData?.host || onlineProjectorBroadcastTimer !== null) return;
    onlineProjectorBroadcastTimer = setTimeout(() => {
      onlineProjectorBroadcastTimer = null;
      // A timer tick changes only timerMs. The full snapshot contains the whole
      // game config with every visual theme (megabytes) and was serialized three
      // times per tick, which made weak PCs stutter. Send a tiny message for
      // ordinary ticks and a full snapshot only every couple of seconds as a
      // safety net for anything that is not tracked by the state effect.
      if (Date.now() - lastOnlineFullBroadcastAt >= ONLINE_FULL_SNAPSHOT_INTERVAL_MS) broadcastOnlineProjector();
      else broadcastOnlineProjectorTimer();
    }, 250);
  }

  function broadcastOnlineProjectorTimer() {
    if (!gameData?.host) return;
    try {
      onlineProjectorChannel?.postMessage({ type: "timer", timerMs: timerStore.current });
    } catch (error) {
      console.error("Не удалось передать таймер на второй экран", error);
    }
  }

  onMount(() => {
    // Persist the active player session on every game mount so F5/reload never
    // turns an already joined phone into a fresh participant screen.
    if (!gameData?.host) {
      try { localStorage.setItem("klark-phone-game-session", JSON.stringify(gameData)); sessionStorage.setItem("klark-phone-game-session", JSON.stringify(gameData)); } catch {}
    }
    const resumeAudio = () => { window.dispatchEvent(new CustomEvent("quiz-resume-audio")); if (gameData?.host) startPreGameMusic(); };
    window.addEventListener("pointerdown", resumeAudio);
    const abortController = new AbortController();
    const abortSignal = abortController.signal;

    // Hook the handlers for the different message types
    socket.setHandler(
      ServerEvent.PlayerData,
      (msg) => {
        console.debug("Other player message", msg);

        // Add to the players list
        remotePlayerData.push(msg);
      },
      abortSignal
    );

    socket.setHandler(
      ServerEvent.GameState,
      (msg) => {
        console.debug("Game state message", msg);
        gameState = msg.state;

        // Reset the local answer lock only when the server moves to a new question/state.
        // During AwaitingAnswers it must remain locked so the selected phone answer stays highlighted.
        if (msg.state !== GameState.AwaitingAnswers) answered = false;

        // Reset known scores when reverting to lobby state
        if (msg.state === GameState.Lobby) {
          scores = {};
          roundResults = [];
          showFinalTable = false;
        }
        if (msg.state !== GameState.BlockFinished) {
          blockFinished = null;
        }
        if (msg.state === GameState.Finished) {
          // Start the projector on the full standings; the operator can then switch
          // to the podium slide, preserving both parts of the final presentation.
          showFinalTable = true;
          summary = { players: [...players].sort((a, b) => a.score - b.score), rounds: roundResults };
          // Keep the projector open after the final state so the audience can
          // see the winners/results. The operator may close the auxiliary window manually.
        }
      },
      abortSignal
    );

    socket.setHandler(
      ServerEvent.Timer,
      (msg) => {
        console.debug("Time sync message", msg);
        timerStore.start(msg.value);
      },
      abortSignal
    );

    socket.setHandler(
      ServerEvent.OperatorAnswer,
      (msg) => {
        operatorAnswers = [...operatorAnswers.filter((item) => !(item.id === msg.id && item.question_index === msg.question_index)), msg];
      },
      abortSignal
    );

    socket.setHandler(
      ServerEvent.Question,
      async (msg) => {
        console.debug("Question message", msg);
        question = msg.question;
        answered = false;
        currentCorrectAnswer = null;
        operatorAnswers = [];

        await preloadQuestionImage();
        await markReady();
      },
      abortSignal
    );

    socket.setHandler(
      ServerEvent.HostRoundReveal,
      (msg) => { hostRoundReveal = msg; },
      abortSignal
    );

    socket.setHandler(
      ServerEvent.CurrentCorrectAnswer,
      (msg) => { currentCorrectAnswer = { question_text: msg.question_text, correct_answers: msg.correct_answers, reveal_image_uuid: msg.reveal_image_uuid ?? null, reveal_comment_enabled: !!msg.reveal_comment_enabled, reveal_comment: msg.reveal_comment ?? "" }; broadcastOnlineProjector(); },
      abortSignal
    );

    socket.setHandler(
      ServerEvent.BlockFinished,
      (msg) => {
        console.debug("Block finished", msg);
        blockFinished = { name: msg.name, show_correct_answers: msg.show_correct_answers, show_intermediate_results: msg.show_intermediate_results, answers: msg.answers, reveal_items: msg.reveal_items ?? [], scores: msg.scores };
        roundResults = [...roundResults, { name: msg.name, scores: msg.scores }];
      },
      abortSignal
    );

    socket.setHandler(
      ServerEvent.Scores,
      (msg) => {
        console.debug("Score message", msg);
        scores = msg.scores;
        if (gameState === GameState.Finished) summary = { players: [...players].sort((a, b) => b.score - a.score), rounds: roundResults };
      },
      abortSignal
    );

    socket.setHandler(
      ServerEvent.Score,
      (msg) => {
        console.debug("Score message", msg);
        score = msg.score;
      },
      abortSignal
    );

    socket.setHandler(
      ServerEvent.Kicked,
      (msg) => {
        console.debug("Kick message", msg);
        // Remove from the players list
        remotePlayerData = remotePlayerData.filter(
          (player) => player.id !== msg.id
        );

        // If the removed player was us.
        if (msg.id === gameData?.id) {
          // When the operator ends the game, the player/phone client must not
          // return to Klark.QuizMaster's main menu. Try to close the browser
          // window/tab; if the browser blocks window.close(), replace the
          // document with a neutral closed-game screen instead. This keeps the
          // phone from exposing the program's start screen after the game ends.
          if (msg.reason === RemoveReason.HostDisconnect) {
            try { sessionStorage.removeItem("klark-phone-game-session"); localStorage.removeItem("klark-phone-game-session"); } catch {}
            try { window.close(); } catch {}
            setTimeout(() => {
              try {
                if (!window.closed) {
                  document.body.innerHTML = `
                    <div style="font-family:Arial,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:#111;color:#fff;text-align:center">
                      <div>
                        <h1 style="margin:0 0 12px">Игра завершена</h1>
                        <p style="margin:0;opacity:.8">Ведущий завершил игру. Это окно можно закрыть.</p>
                      </div>
                    </div>`;
                }
              } catch {}
            }, 250);
            return;
          }

          // The reason goes to the error log, so it can be seen later why the game was closed.
          try { recordWarning("Игра закрыта", `Причина: ${String(msg.reason)}; хост: ${gameData?.host ? "да" : "нет"}`); } catch { /* the log is not available */ }
          appState.setHome();

          // For remove reasons other than self disconnect
          if (msg.reason !== RemoveReason.Disconnected) {
            const reason = removeReasonText[msg.reason];
            errorDialog("Removed from game", reason);
          }
        }
      },
      abortSignal
    );

    onlineProjectorChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("klark-quizmaster-online-game") : null;
    onlineProjectorChannel?.addEventListener("message", (event) => {
      if (event.data?.type === "state-request" && gameData?.host) {
        broadcastOnlineProjector();
        // The projector may connect after the initial unlock message. Send it
        // again in response to its state request so mobile-game audio can start.
        onlineProjectorChannel?.postMessage({ type: "projector-audio-unlock" });
      }
      if (event.data?.type === "projector-video-ended" && gameData?.host && gameState === GameState.PreQuestion && question?.video) {
        projectorMediaBlocked = false;
        void doHostAction(socket, HostAction.StartQuestionTimer);
      }
      if (event.data?.type === "concert-ended" && gameData?.host && concertPayload && event.data.id === concertPayload.id) {
        concertEnded = true;
        // Automatic mode: the game goes on by itself when the video or the music is over.
        if ($concertSetup.mode === "auto") finishConcert();
      }
      if (event.data?.type === "concert-progress" && gameData?.host && concertPayload && event.data.id === concertPayload.id) concertProgress = { current: Number(event.data.current) || 0, duration: Number(event.data.duration) || 0 };
      if (event.data?.type === "concert-blocked" && gameData?.host) concertBlocked = true;
      if (event.data?.type === "concert-playing" && gameData?.host) concertBlocked = false;
      if (event.data?.type === "projector-media-blocked" && gameData?.host) {
        projectorMediaBlocked = true;
      }
      if (event.data?.type === "projector-media-playing" && gameData?.host) {
        projectorMediaBlocked = false;
      }
      if (event.data?.type === "close" && !gameData?.host) {
        try { window.close(); } catch {}
        setTimeout(() => { try { if (!window.closed) window.location.replace("about:blank"); } catch {} }, 250);
      }
    });
    let projectorHeartbeat: ReturnType<typeof setInterval> | null = null;
    if (gameData?.host) {
      // One tiny message per second tells the projector which snapshot is the newest.
      // If it missed one it reads it from localStorage (or asks for it) right away.
      projectorHeartbeat = setInterval(() => {
        try { onlineProjectorChannel?.postMessage({ type: "heartbeat", syncAt: lastOnlineSnapshotStamp }); } catch {}
      }, 1000);
    }
    if (gameData?.host) {
      onlineProjectorChannel?.postMessage({ type: "projector-audio-unlock" });
      // Send a complete Lobby snapshot immediately. The projector may have
      // opened a moment before the game session was created, so it must not
      // depend on a stale localStorage value from a previous game.
      broadcastOnlineProjector();
    }
    const onOnlineGameClose = (event: StorageEvent) => {
      if (gameData?.host || event.key !== "klark-quizmaster-online-game-close" || !event.newValue) return;
      try { window.close(); } catch {}
      setTimeout(() => { try { if (!window.closed) window.location.replace("about:blank"); } catch {} }, 250);
    };
    window.addEventListener("storage", onOnlineGameClose);

    return () => {
      abortController.abort();
      timerStore.reset();
      if (onlineProjectorBroadcastTimer !== null) clearTimeout(onlineProjectorBroadcastTimer);
      onlineProjectorBroadcastTimer = null;
      if (projectorHeartbeat !== null) clearInterval(projectorHeartbeat);
      window.removeEventListener("storage", onOnlineGameClose);
      onlineProjectorChannel?.close();
      closeConcertUrls();
    };
  });
  $effect(() => {
    if (!gameData?.host) return;
    // Game-state changes (question, answers, scores, pause, etc.) are sent at
    // once. Keep timer animation out of this effect so it cannot trigger a full
    // JSON serialization and localStorage write on every animation frame.
    const watch = [gameState, question, remotePlayerData, scores, operatorAnswers, concertPayload, concertPaused];
    void watch;
    broadcastOnlineProjector();
  });

  $effect(() => {
    const timerMs = timerStore.current;
    void timerMs;
    if (!gameData?.host) return;
    scheduleOnlineProjectorBroadcast();
  });
</script>

{#if gameData?.host && concertPayload}
  <ConcertOperatorPanel payload={concertPayload} paused={concertPaused} mode={$concertSetup.mode} blocked={concertBlocked} ended={concertEnded} progress={concertProgress} onSeek={(time) => onlineProjectorChannel?.postMessage({ type: "concert-seek", id: concertPayload?.id, time })} onTogglePause={toggleConcertPause} onFinish={finishConcert} />
{/if}

{#if gameData?.host}<div class="game-actions">
  {#if gameState === GameState.PreQuestion || gameState === GameState.AwaitingAnswers || gameState === GameState.AwaitingReady}
    <button class="btn" onclick={() => doHostAction(socket, HostAction.SkipQuestion)}>⏭ Пропустить вопрос</button>
  {/if}
  {#if question && (question.video || question.audio)}
    <button class="btn media-play-operator" onclick={() => { projectorMediaBlocked = false; onlineProjectorChannel?.postMessage({ type: "projector-play-media" }); }}>▶ Воспроизвести медиа</button>
  {/if}
  {#if gameData?.host && gameState !== GameState.Lobby && gameState !== GameState.Finished}
      <button class="btn finish-game" onclick={endGame}>🏁 Завершить игру</button>
    {/if}
    {#if gameData?.host && gameState !== GameState.Lobby && gameState !== GameState.Finished}<button class="btn pause-game" onclick={() => doHostAction(socket, HostAction.TogglePause)}>⏸ {gameState === GameState.Paused ? "Продолжить игру" : "Пауза"}</button>{/if}
  {#if gameData?.host}
    <button class="btn" onclick={() => leave(socket, appState, gameData)}>🏠 Вернуться в главное меню</button>
    <details class="recovery">
      <summary>🛟 Восстановление после сбоя</summary>
      <p>Перейти к вопросу и продолжить игру. Уже набранные баллы сохраняются. Не выбирайте уже оцененный вопрос, если не хотите начислить баллы повторно.</p>
      <div><input class="recovery-input" type="number" min="1" max={gameData?.config.question_count ?? 1} bind:value={recoveryQuestion} /><button class="btn" onclick={() => doHostAction(socket, HostAction.Jump, { question_index: Math.max(0, Number(recoveryQuestion) - 1) })}>Продолжить с вопроса</button></div>
    </details>
  {/if}
</div>{/if}
{#if gameData?.host && gameData?.config.phone_game_mode}<aside class="operator-participants-panel"><div class="operator-mobile-access"><div><h3>📱 Игра с телефонами</h3><p>Код для входа игроков</p><strong class="operator-game-token">{gameData?.token}</strong></div><button class="btn" onclick={openOperatorProjector}>🖥 Включить экран</button><ProjectorFullscreenButton /></div><div><h3>📱 Подключённые участники</h3><strong>{remotePlayerData.length}</strong></div>{#if remotePlayerData.length === 0}<p>Пока никто не подключился.</p>{:else}<div class="operator-participant-list">{#each remotePlayerData as player (player.id)}<div><span>{player.name}</span><b>{scores[player.id] ?? 0}</b></div>{/each}</div>{/if}</aside>{/if}

{#if gameData?.host && !gameData?.config.phone_game_mode}<div class="operator-screen-btn"><button class="btn" onclick={openOperatorProjector} title="Если окно экрана проектора закрыто, оно откроется снова. Если уже открыто — просто выйдет на передний план.">🖥 Включить экран</button><ProjectorFullscreenButton /></div>{/if}

{#if gameData?.host && gameState === GameState.AwaitingAnswers && question}
  <aside class="operator-panel">
    <h3>Ответы участников</h3>
    <p>{operatorAnswers.length} ответов получено</p>
    {#each operatorAnswers as item}
        <div class="operator-answer"><strong>{item.name}</strong><span>{item.answer}</span><small>{Math.round(item.elapsed_ms / 100) / 10} с</small></div>
    {/each}
    <div class="operator-actions">
      <button class="btn next" onclick={() => doHostAction(socket, HostAction.Next)}>⏭ Следующий вопрос</button>
    </div>
  </aside>
{/if}

{#if gameState === GameState.Paused}
  <main class="game-paused-screen"><div class="game-paused-card"><p class="eyebrow">Игра приостановлена</p><h1>ПАУЗА</h1>{#if gameData?.host}<p>Таймер и игровой процесс остановлены.</p><button class="btn next" onclick={() => doHostAction(socket, HostAction.TogglePause)}>▶ Продолжить игру</button>{:else}<p class="phone-pause-message">Пауза. Ожидайте продолжения игры</p>{/if}</div></main>
{:else if gameState === GameState.BlockFinished && blockFinished != null}
  <BlockFinishedView {gameData} concertDoneIds={concertDoneIds} onStartConcert={startConcert} name={blockFinished.name} showCorrectAnswers={blockFinished.show_correct_answers} showIntermediateResults={blockFinished.show_intermediate_results} answers={blockFinished.answers} {players} {scores} rounds={finalTableRounds()} revealItems={blockFinished.reveal_items ?? []} />
{:else if gameState === GameState.Finished && summary != null}
  <FinishedView
    {gameData}
    {summary}
    {showFinalTable}
    onShowFinalTable={() => setFinalTableVisible(true)}
    onHideFinalTable={() => setFinalTableVisible(false)}
  />
{:else if gameData?.host && (gameState === GameState.Starting || gameState === GameState.PhoneRules)}
  <Starting {gameState} {gameData} {timerStore} question={question} />
  <div class="operator-presentation-actions">
    <button class="btn start" onclick={() => doHostAction(socket, HostAction.Next)}>{gameState === GameState.Starting ? "Далее: правила →" : "▶ Начать игру"}</button>
  </div>
{:else if gameData?.host && (gameState === GameState.PreQuestion || gameState === GameState.AwaitingReady)}
  <Starting {gameState} {gameData} {timerStore} question={question} />
{:else if !gameData?.host && (gameState === GameState.Starting || gameState === GameState.PhoneRules || gameState === GameState.PreQuestion || gameState === GameState.AwaitingReady)}
  {@const currentPhoneBlock = question?.block_id ? gameData?.config.blocks?.find((b) => b.id === question?.block_id) : null}
  {@const currentPhoneGroup = currentPhoneBlock?.three_plus_one_groups?.find((g) => g.id === question?.three_plus_one_group_id)}
  {#if currentPhoneBlock?.blitz && (gameState === GameState.PreQuestion || gameState === GameState.AwaitingReady)}
    <main class="phone-waiting-screen"><div class="phone-waiting-card"><p class="eyebrow">СПЕЦИАЛЬНЫЙ ТУР</p><h1>{currentPhoneBlock.name} · ×2</h1><p>Обычный правильный ответ приносит стандартные баллы.</p><p><strong>Можно выбрать ×2</strong>: при правильном ответе получите двойную стоимость вопроса, при ошибке потеряете стоимость одного вопроса.</p><p>Без ставки ошибка не отнимает баллы.</p></div></main>
  {:else if currentPhoneBlock?.three_plus_one && (gameState === GameState.PreQuestion || gameState === GameState.AwaitingReady)}
    <main class="phone-waiting-screen"><div class="phone-waiting-card"><p class="eyebrow">СПЕЦИАЛЬНЫЙ ТУР</p><h1>{currentPhoneBlock.name} · 3 + 1</h1>{#if currentPhoneGroup}<h2>Блок «{currentPhoneGroup.name}»</h2>{/if}<p>Три вопроса образуют блок.</p><p>За каждый правильный ответ начисляются обычные баллы.</p><p><strong>Все 3 правильных → бонус +1 стоимости вопроса.</strong></p><p>Ошибка не отнимает уже заработанные баллы.</p></div></main>
  {:else}
    <main class="phone-waiting-screen"><div class="phone-waiting-card"><p class="eyebrow">Игра начнётся</p><h1>Приготовьтесь</h1><p>Следующий вопрос скоро появится на экране.</p></div></main>
  {/if}
{:else if gameState === GameState.AwaitingAnswers && question != null}
  {#if !gameData?.host && answered}
    <AnsweredView />
  {:else if !gameData?.host}
    <QuestionView {gameData} {question} {timerStore} bind:answered />
  {:else if !answered}
    <QuestionView {gameData} {question} {timerStore} bind:answered />
  {:else if players.length !== 1}
    <AnsweredView />
  {/if}
{:else if gameState === GameState.Marked && gameData?.host}
  <main class="host-next page page--middle page--overflow">
    <div class="host-next-card">
      <p class="host-next-label">Вопрос завершён</p>
      <h1>{question?.text ?? "Вопрос завершён"}</h1>
      <p class="host-next-hint">Ответы проверены, баллы начислены. Нажмите кнопку, когда готовы показать следующий вопрос.</p>
      {#if currentCorrectAnswer && question?.text === currentCorrectAnswer.question_text}<div class="host-next-correct-answer"><span>Правильный ответ</span><strong>{currentCorrectAnswer.correct_answers.join(", ")}</strong>{#if currentCorrectAnswer.reveal_comment_enabled && currentCorrectAnswer.reveal_comment?.trim()}<p>{currentCorrectAnswer.reveal_comment}</p>{/if}</div>{/if}
      <button class="btn next host-next-button" onclick={() => doHostAction(socket, HostAction.Next)}>Следующий вопрос →</button>
      <button class="btn secondary" onclick={endGame}>🏁 Завершить игру</button>
    </div>
  </main>
{:else if gameData?.host}
  <LobbyView {gameData} {gameState} {players} {scores} />
{:else if gameState === GameState.Lobby}
  <Waiting {gameData} />
{:else if gameState === GameState.Marked && currentCorrectAnswer && question?.text === currentCorrectAnswer.question_text}
  <main class="phone-correct-answer" style={currentCorrectAnswer.reveal_image_uuid ? `background-image:linear-gradient(rgba(0,0,0,.32),rgba(0,0,0,.48)),url("${formatImageUrl(gameData?.token, currentCorrectAnswer.reveal_image_uuid)}")` : "background:#111"}>
    <div class="phone-correct-answer-content">{#if question?.ty === QuestionType.TrueFalse || question?.ty === QuestionType.Typer}<h1>{currentCorrectAnswer.correct_answers.join(", ")}</h1>{/if}{#if currentCorrectAnswer.reveal_comment_enabled && currentCorrectAnswer.reveal_comment?.trim()}<p>{currentCorrectAnswer.reveal_comment}</p>{/if}</div>
  </main>
{:else if gameState === GameState.Marked}
  <ScoreView {score} />
{:else}
  <!-- Just dot for the message while waiting for a state -->
  <Loading text="..." />
{/if}

<style>
  .operator-mobile-access{display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap;padding-bottom:.75rem;margin-bottom:.75rem;border-bottom:1px solid var(--surface-light)}.operator-mobile-access h3{margin:.1rem 0}.operator-mobile-access p{margin:.2rem 0;opacity:.75}.operator-game-token{display:inline-block;font-size:1.7rem;letter-spacing:.15em;color:var(--primary)}.operator-participants-panel{position:fixed;right:.75rem;top:4.8rem;z-index:35;width:min(20rem,30vw);max-height:45vh;overflow:hidden;padding:.8rem;background:color-mix(in srgb,var(--surface) 96%,transparent);border:1px solid var(--surface-light);border-radius:.9rem;box-shadow:0 8px 24px rgba(0,0,0,.15);backdrop-filter:blur(8px)}.operator-participants-panel>div:first-child,.operator-participants-panel>div:nth-child(2){display:flex;align-items:center;justify-content:space-between;gap:.5rem}.operator-participants-panel h3{margin:.1rem 0;font-size:.95rem}.operator-participant-list{margin-top:.55rem;max-height:32vh;overflow:auto}.operator-participant-list>div{display:flex;justify-content:space-between;gap:.6rem;padding:.35rem .2rem;border-bottom:1px solid var(--surface-light);font-size:.84rem}.phone-pause-message{font-size:clamp(1.4rem,4vw,2.4rem)!important;font-weight:800;opacity:1!important}.operator-presentation-actions{position:fixed;left:50%;bottom:1rem;transform:translateX(-50%);z-index:50}.operator-presentation-actions .btn{min-width:16rem;font-size:1.1rem}.pause-game{font-weight:800}.game-paused-screen{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1rem;box-sizing:border-box}.game-paused-card{width:min(52rem,100%);padding:3rem;background:var(--surface);border-radius:1.25rem;text-align:center;box-shadow:0 1rem 3rem rgba(0,0,0,.12)}.game-paused-card h1{font-size:clamp(4rem,12vw,9rem);margin:.2em 0}.game-paused-card p{opacity:.75;line-height:1.5}.game-paused-card .btn{margin-top:1rem;min-width:15rem}
  .phone-correct-answer{position:fixed;inset:0;z-index:100;min-height:100dvh;background-size:cover;background-position:center;display:flex;align-items:center;justify-content:center;padding:1.5rem;box-sizing:border-box;color:#fff;text-align:center}.phone-correct-answer-content{width:min(56rem,100%);padding:1.25rem;background:rgba(0,0,0,.28);backdrop-filter:blur(3px);border-radius:1rem;text-shadow:0 2px 8px #000}.phone-correct-answer h1{font-size:clamp(2rem,7vw,5rem);margin:0}.phone-correct-answer p{font-size:clamp(1.1rem,3vw,2rem);margin:1rem 0 0;white-space:pre-line}
  .game-actions{position:sticky;top:0;z-index:40;display:flex;flex-wrap:wrap;gap:.35rem;padding:.35rem;background:color-mix(in srgb,var(--surface) 96%,transparent);backdrop-filter:blur(8px);border-bottom:1px solid var(--surface-light)}.game-actions .btn{font-size:clamp(.68rem,1vw,.9rem);padding:.45rem .55rem;min-width:0;line-height:1.05}.game-actions{position:sticky;top:0;z-index:40;display:flex;flex-wrap:wrap;gap:.35rem;padding:.35rem;background:color-mix(in srgb,var(--surface) 96%,transparent);backdrop-filter:blur(8px);border-bottom:1px solid var(--surface-light)}.game-actions .btn{font-size:clamp(.68rem,1vw,.9rem);padding:.45rem .55rem;min-width:0;line-height:1.05}.operator-actions{display:flex;gap:.6rem;justify-content:center;flex-wrap:wrap;margin-top:.75rem}.operator-actions .next{font-weight:700}.host-next{min-height:100vh;padding:1rem;box-sizing:border-box;display:flex;align-items:center;justify-content:center}
  .host-next-card{width:min(54rem,100%);padding:2.5rem;background:var(--surface);border-radius:1rem;text-align:center}
  .host-next-label{text-transform:uppercase;letter-spacing:.08em;opacity:.7}
  .host-next-card h1{font-size:clamp(2rem,4vw,3.5rem);margin:1rem 0}
  .host-next-hint{opacity:.75;line-height:1.5;max-width:42rem;margin:0 auto 1.5rem}
  .host-next-button{width:100%;padding:1rem;font-size:1.1rem}.host-next-correct-answer{display:flex;flex-direction:column;gap:.4rem;margin:0 auto 1rem;padding:1rem;max-width:42rem;border:1px solid var(--primary);border-radius:.75rem;background:color-mix(in srgb,var(--primary) 10%,var(--surface));text-align:left}.host-next-correct-answer span{font-size:.8rem;font-weight:800;text-transform:uppercase;letter-spacing:.06em;opacity:.75}.host-next-correct-answer strong{font-size:clamp(1.2rem,2.5vw,2rem)}.host-next-correct-answer p{margin:.2rem 0 0;white-space:pre-line}
  .host-next-card .secondary{margin-top:.75rem;width:100%}
  .operator-screen-btn {display:flex;gap:.5rem; position: fixed; right: 1rem; bottom: 1rem; z-index: 40; box-shadow: 0 4px 16px rgba(0,0,0,.35); }
</style>
