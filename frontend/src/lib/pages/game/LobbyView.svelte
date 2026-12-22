<!-- Game view when the state is in the "Lobby" -->
<script lang="ts">
  import ProjectorFullscreenButton from "$components/ProjectorFullscreenButton.svelte";
  import { moveToSecondScreen, openOrFocusProjector, projectorUrl } from "$lib/utils/projectorWindow";
  import { slide } from "svelte/transition";

  import { doHostAction } from "$api/actions";
  import {
    type PlayerData,
    type SessionId,
    GameState,
    HostAction
  } from "$api/models";

  import type { GameData } from "$pages/Game.svelte";
  import stateContext from "$lib/context/state";
  import socketContext from "$lib/context/socket";
  import JoinQr from "$components/game/JoinQr.svelte";
  import { errorDialog } from "$stores/dialogStore.svelte.ts";
  import { concertSetup } from "$stores/concertStore";
  import { concertTotal, describeParts, estimateQuiz, formatApproxTime, measureConcert, quizFromPack, type Estimate } from "$lib/utils/gameDuration";

  interface Props {
    gameData: GameData;
    players: PlayerData[];
    scores: Record<SessionId, number>;
    gameState: GameState;
  }

  const { gameData, players, scores, gameState }: Props = $props();

  const appState = stateContext.get();
  const socketState = socketContext.get();

  // Sends the next state action
  async function startGame() {
    try {
      // Открываем экран в том же пользовательском действии, что и запуск игры.
      openProjector();
      await socketState.send({ ty: "HostAction", action: HostAction.Start } as any);
    } catch (e) {
      errorDialog("Не удалось запустить игру", e instanceof Error ? e.message : "Локальное соединение с сервером ещё не готово. Попробуйте ещё раз через секунду.");
    }
  }
  let concertDurations = $state<Record<string, number>>({});
  $effect(() => {
    const setup = $concertSetup;
    let alive = true;
    void measureConcert(setup).then((value) => { if (alive) concertDurations = value; });
    return () => { alive = false; };
  });
  const lobbyEstimate = $derived.by((): Estimate => {
    const config: any = gameData.config;
    const data = quizFromPack(config.questions ?? [], config.blocks ?? [], config.no_block_settings);
    const keys = [...new Set(data.questions.map((q) => q.block ?? "__main__"))];
    const blockOf = (key: string): any => (config.blocks ?? []).find((b: any) => b.id === key) ?? config.no_block_settings;
    return estimateQuiz({
      ...data, mode: config.phone_game_mode ? "phones" : "lobby", speed: config.phone_game_mode === "speed", teams: players.length || 10,
      startSlide: !!config.start_slide_enabled,
      reveal: (key) => !!blockOf(key)?.show_correct_answers,
      intermediate: (key) => !!blockOf(key)?.show_intermediate_results,
      finalResults: config.show_intermediate_results_at_end !== false,
      concertSeconds: $concertSetup.enabled ? concertTotal(concertDurations, keys) : 0
    });
  });
  const estimatedGameTime = $derived(formatApproxTime(lobbyEstimate.seconds));

  function openProjector() {
    try { localStorage.setItem("klark-quizmaster-online-game", JSON.stringify({ gameData, gameState, players, scores, question: null, timerMs: 0, answeredPlayers: [] })); } catch {}
    const opened = openOrFocusProjector(projectorUrl());
    if (opened?.created) void moveToSecondScreen(opened.win);
  }
</script>

<main class="page page--middle page--overflow" transition:slide|global>
  <div class="quiz">
    <h1 class="token">
      {gameData.token}
    </h1>

    <h2 class="name">{gameData.config.name}</h2>
    <p class="desc">{gameData.config.text}</p>

    <JoinQr {gameData} />

    <div class="projector-help"><h3>🖥 Экран игры</h3><p>В Windows откройте <b>Параметры → Система → Дисплей → Несколько дисплеев → Расширить эти экраны</b>. При запуске игры экран откроется автоматически, если вы не включили его заранее. При необходимости перенесите окно на второй экран и нажмите <b>F11</b>.</p></div>




    <div class="game-time-estimate" role="status" title={describeParts(lobbyEstimate)}><div class="game-time-estimate__icon">⏱</div><div><strong>Примерное время игры: {estimatedGameTime}</strong><span>Расчёт учитывает настройки раундов, медиа, показ ответов и таблицы результатов. Фактическое время зависит от темпа ведущего и участников.</span></div></div>

    <div class="btn-row btn-row--fill actions sticky-actions">
      <button class="btn" onclick={openProjector}>🖥 Включить экран</button><ProjectorFullscreenButton />

      {#if gameState === GameState.Marked}
        <button class="btn" onclick={() => doHostAction(socketState, HostAction.Next)}>Далее</button>
      {:else if gameState === GameState.Lobby}
        <button class="btn start" onclick={startGame}>▶ Запустить игру</button>
      {/if}
    </div>

  </div>
</main>

<style>
  .page {
    padding: 1rem;
  }

  .quiz {
    width: 100%;
    max-width: 48rem;
  }

  .actions { margin-bottom: 1rem; }
  .sticky-actions{position:sticky;bottom:3.4rem;z-index:20;padding:.7rem;background:var(--surface);border:1px solid var(--surface-light);border-radius:.75rem;box-shadow:0 -8px 20px rgba(0,0,0,.15);display:flex;flex-wrap:wrap;gap:.5rem}.sticky-actions .btn{flex:1 1 12rem;min-width:0;white-space:normal;min-height:2.9rem}@media(max-width:600px){.sticky-actions{position:sticky;bottom:env(safe-area-inset-bottom,0);display:grid;grid-template-columns:1fr;padding:.55rem}.sticky-actions .btn{width:100%;font-size:1rem;white-space:normal}}
  .start { font-weight: 700; }

  .start { font-weight: 700; }

  .token {
    color: var(--primary);
    font-weight: bold;
    font-size: 3rem;
    margin: 0;
    width: 100%;
  }

  .projector-help{margin:1rem 0;padding:1rem 1.25rem;background:var(--surface-light);border-radius:.8rem;line-height:1.5;text-align:left}.projector-help h3{margin-top:0}.projector-help ol{margin:.5rem 0;padding-left:1.5rem}.projector-help li{margin:.4rem 0}.projector-actions{display:flex;gap:.6rem;flex-wrap:wrap}.desc {
    margin-bottom: 1rem;
  }
.game-time-estimate{display:flex;gap:.8rem;align-items:flex-start;margin:.9rem 0;padding:.85rem 1rem;border:1px solid var(--surface-light);border-radius:.8rem;background:var(--surface-light);text-align:left}.game-time-estimate__icon{font-size:1.35rem;line-height:1}.game-time-estimate strong{display:block}.game-time-estimate span{display:block;margin-top:.25rem;font-size:.86rem;opacity:.7}
</style>
