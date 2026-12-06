<!-- Game view when the state is in the "Lobby" -->
<script lang="ts">
  import { slide } from "svelte/transition";
  import { doHostAction } from "$api/actions";
  import { GameState, HostAction } from "$api/models";

  import type { GameData } from "$pages/Game.svelte";
  import { formatTime } from "$lib/utils/utils";
  import socketContext from "$lib/context/socket";
  import type { TimerStore } from "$lib/stores/timerStore.svelte";
  import type { Question } from "$api/models";
  import { formatImageUrl } from "$lib/api/http";

  interface Props {
    gameState: GameState;
    gameData: GameData;
    timerStore: TimerStore;
    question: Question | null;
  }

  const { gameState, timerStore, gameData, question }: Props = $props();

  const socket = socketContext.get();
  const timeMs = $derived(timerStore.current);
  const startSlideImageUrl = $derived(gameData.config.start_slide_image ? formatImageUrl(gameData.token, gameData.config.start_slide_image.uuid) : null);
  const introImageUrl = $derived.by(() => {
    if (!question?.block_id) return null;
    const block = gameData.config.blocks?.find((item) => item.id === question.block_id);
    return block?.intro_image ? formatImageUrl(gameData.token, block.intro_image.uuid) : null;
  });

  // Sends the next state action
  const next = () => doHostAction(socket, HostAction.Next);

  // Sends the host cancel action
  const reset = () => doHostAction(socket, HostAction.Reset);
function countQuestions(data: GameData) { return data.config.question_count ?? "—"; }
function questionTime(data: GameData) {
  const times = (data.config.blocks ?? []).map((block) => Math.round(block.answer_time / 1000));
  return times.length && times.every((value) => value === times[0]) ? times[0] : 15;
}
function formatSeconds(value: number) { return Math.round(value); }
</script>

<main class="page page--overflow" transition:slide|global>
  <div class="quiz" class:has-intro-image={!!introImageUrl || (gameState === GameState.Starting && !!startSlideImageUrl)} style={(gameState === GameState.Starting && startSlideImageUrl) ? `--intro-image:url("${startSlideImageUrl}")` : (introImageUrl ? `--intro-image:url("${introImageUrl}")` : "")}>
    {#if introImageUrl || (gameState === GameState.Starting && startSlideImageUrl)}<div class="intro-backdrop" aria-hidden="true"></div>{/if}
    {#if timeMs > 1000}
      <span class="time" transition:slide>{formatTime(timeMs)}</span>
    {/if}

    {#if gameState === GameState.Starting && gameData.config.start_slide_enabled !== false}
      <h1 class="start-title">{gameData.config.name}</h1>
      <p class="text">{gameData.config.start_slide_text || "Приготовьтесь, викторина скоро начнётся."}</p>
      <div class="summary">
        <span>Вопросов: <b>{countQuestions(gameData)}</b></span>
        <span>Туров: <b>{gameData.config.blocks?.length ?? 0}</b></span>
        <span>Время на вопрос: <b>{(gameData.config.blocks?.length ?? 0) > 0 ? "по настройкам туров" : `${formatSeconds(questionTime(gameData))} сек.`}</b></span>
        <span>Промежуточные результаты: <b>{gameData.config.show_intermediate_results_at_end === false ? "нет" : "да"}</b></span>
      </div>
    {:else if gameState === GameState.Starting}
      <p class="text">Приготовьтесь, викторина скоро начнётся.</p>
    {:else}
      {#if question?.block_id}
        {@const block = gameData.config.blocks?.find((item) => item.id === question.block_id)}
        {#if block}<h2 class="round-title">{block.name}</h2>{#if block.intro_text}<p class="intro">{block.intro_text}</p>{/if}{/if}
      {/if}
      <p class="text">Приготовьтесь отвечать</p>
    {/if}
  </div>

  <div class="bottom">
    <p class="token">{gameData.token}</p>

    {#if gameData.host}
      {#if gameState === GameState.Starting}
        <button class="btn btn--surface" onclick={reset}>Отмена</button>
      {/if}
      <button class="btn btn--surface" onclick={next}>Пропустить</button>
    {/if}
  </div>
</main>

<style>
  .quiz {
    position: relative;
    isolation: isolate;
    display: flex;
    flex-flow: column;
    justify-content: center;
    align-items: center;
    flex: auto;
    text-align: center;

    padding: 1rem;
    background: linear-gradient(
      to bottom right,
      var(--starting-start),
      var(--starting-end)
    );
  }

  .intro-backdrop{position:absolute;inset:0;z-index:-1;background-image:linear-gradient(90deg,rgba(0,0,0,.5),rgba(0,0,0,.22) 55%,rgba(0,0,0,.42)),var(--intro-image);background-size:cover;background-position:center}.quiz.has-intro-image .intro{max-width:min(70rem,88%);padding:1.2rem 1.6rem;background:linear-gradient(90deg,rgba(0,0,0,.5),rgba(0,0,0,.16));backdrop-filter:blur(4px);border-radius:1rem;color:#fff}.quiz.has-intro-image .round-title,.quiz.has-intro-image .text,.quiz.has-intro-image .start-title{color:#fff;text-shadow:0 2px 5px rgba(0,0,0,.5)}

  .time {
    font-size: 5rem;

    color: #fff;
    text-shadow: 0 3px 1px var(--starting-start-shadow);
  }

  .start-title{font-size:clamp(2rem,5vw,4rem);margin-bottom:1rem}.summary{display:flex;flex-wrap:wrap;justify-content:center;gap:.6rem;margin:1rem 0 1.5rem}.summary span{padding:.6rem .8rem;background:rgba(255,255,255,.12);border-radius:.5rem}.round-title{font-size:2rem;margin-bottom:.5rem}.intro{max-width:50rem;font-size:1.15rem;opacity:.85;margin-bottom:1rem}
  .text {
    font-size: 1.25rem;

    margin-bottom: 1rem;
    color: var(--starting-start-text);
  }

  .bottom {
    width: 100%;
    background-color: var(--surface);
    padding: 0.5rem;
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-top: 5px solid var(--surface-light);
    padding-left: 1rem;
    gap: 1rem;
  }

  .token {
    color: #fff;
    font-weight: bold;
    font-size: 1.5rem;
  }
</style>
