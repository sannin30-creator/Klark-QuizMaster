<script lang="ts">
  // Test run of one quiz question from the editor on the real projector screen
  import { onDestroy, onMount } from "svelte";
  import GameProjector from "$lib/pages/GameProjector.svelte";
  import { GameState, QuestionType, type Question } from "$api/models";
  import { createData } from "$stores/createStore";
  import { imageStore } from "$stores/imageStore";
  import { mediaStore } from "$stores/mediaStore";

  let { question, onClose }: { question: Question; onClose: () => void } = $props();
  const cache = new Map<string, string>();
  function url(uuid: string): string {
    let found = cache.get(uuid);
    if (!found) {
      const file = $imageStore.find((item) => String(item.uuid) === uuid) ?? $mediaStore.find((item) => item.uuid === uuid);
      if (!file) return "";
      cache.set(uuid, (found = URL.createObjectURL(file.blob)));
    }
    return found;
  }
  let snapshot = $state.raw<any>(null);
  let timer: ReturnType<typeof setInterval> | null = null;
  let stamp = 0;

  function show(gameState: GameState) {
    if (timer) clearInterval(timer);
    const q = $state.snapshot(question) as any;
    const total = q.answer_time >= 1000 ? q.answer_time : (q.answer_time || 20) * 1000;
    const correct: string[] = q.ty === QuestionType.TrueFalse ? [q.answer ? "Верно" : "Неверно"]
      : q.ty === QuestionType.Typer ? q.answers
      : (q.answers ?? []).filter((answer: any) => answer.correct).map((answer: any) => answer.value);
    snapshot = {
      syncAt: ++stamp,
      gameData: { token: "preview", host: false, config: $createData },
      gameState, question: q, players: [], scores: {}, timerMs: total, answeredPlayers: [], hostRoundReveal: null,
      currentCorrectAnswer: gameState === GameState.Marked ? { question_text: q.text, correct_answers: correct, reveal_image_uuid: q.reveal_image?.uuid ?? null, reveal_comment_enabled: q.reveal_comment_enabled, reveal_comment: q.reveal_comment } : null,
      showFinalTable: false, finalTableRounds: []
    };
    if (gameState === GameState.AwaitingAnswers) timer = setInterval(() => {
      snapshot = { ...snapshot, syncAt: ++stamp, timerMs: Math.max(0, snapshot.timerMs - 250) };
      if (!snapshot.timerMs && timer) clearInterval(timer);
    }, 250);
  }
  onMount(() => show(GameState.PreQuestion));
  onDestroy(() => { if (timer) clearInterval(timer); cache.forEach((value) => URL.revokeObjectURL(value)); });
</script>

<svelte:window onkeydown={(event) => event.key === "Escape" && onClose()} />
<div class="preview">
  <div class="screen">{#if snapshot}<GameProjector preview={{ snapshot, url }} />{/if}</div>
  <div class="bar-row">
    <button class="btn" type="button" onclick={() => show(GameState.PreQuestion)}>1. Вопрос</button>
    <button class="btn" type="button" onclick={() => show(GameState.AwaitingAnswers)}>2. Приём ответов</button>
    <button class="btn" type="button" onclick={() => show(GameState.Marked)}>3. Ответ</button>
    <button class="btn" type="button" onclick={onClose}>✕ Закрыть (Esc)</button>
  </div>
</div>

<style>
  .preview { position: fixed; inset: 0; z-index: 10003; display: flex; flex-direction: column; background: var(--app-background); }
  .screen { flex: 1; min-height: 0; overflow: hidden; }
  .bar-row { display: flex; justify-content: center; gap: 0.6rem; flex-wrap: wrap; padding: 0.6rem; }
</style>
