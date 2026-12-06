<script lang="ts">
  import { slide } from "svelte/transition";
  import { HostAction } from "$api/models";
  import { doHostAction } from "$api/actions";
  import type { GameData } from "$pages/Game.svelte";
  import type { PlayerData, SessionId } from "$api/models";
  import socketContext from "$lib/context/socket";
  import { formatImageUrl } from "$lib/api/http";
  import { onMount } from "svelte";

  type RevealItem = { question_text: string; question_image_uuid: string | null; reveal_image_uuid: string | null; reveal_audio_uuid: string | null; reveal_video_uuid: string | null; reveal_comment_enabled: boolean; reveal_comment: string; reveal_comment_duration: number; options: string[]; correct_answers: string[] };
  interface Props { gameData: GameData; name: string; showCorrectAnswers: boolean; showIntermediateResults: boolean; answers: string[]; players: PlayerData[]; scores: Record<SessionId, number>; revealItems?: RevealItem[]; }
  const { gameData, name, showCorrectAnswers, showIntermediateResults, answers, players, scores, revealItems = [] }: Props = $props();
  const standings = $derived([...players].sort((a, b) => (scores[a.id] ?? 0) - (scores[b.id] ?? 0)));
  const socket = socketContext.get();
  const next = () => doHostAction(socket, HostAction.Next);
  let revealIndex = $state(0);
  let revealed = $state(false);
  let commentVisible = $state(false);
  let revealChannel: BroadcastChannel | null = null;
  const current = $derived(revealItems[revealIndex] ?? null);
  const questionImageUrl = $derived(current?.question_image_uuid ? formatImageUrl(gameData.token, current.question_image_uuid) : null);
  const revealImageUrl = $derived(current?.reveal_image_uuid ? formatImageUrl(gameData.token, current.reveal_image_uuid) : null);

  function broadcastReveal() { revealChannel?.postMessage({ type: "round-reveal", name, index: revealIndex, revealed }); }
  function continueGame() { next(); }
  onMount(() => {
    revealChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("klark-quizmaster-online-game") : null;
    broadcastReveal();
    return () => revealChannel?.close();
  });
  $effect(() => { revealIndex; revealed; broadcastReveal(); });
  $effect(() => {
    revealIndex; showCorrectAnswers; revealItems.length;
    commentVisible = false;
    if (!revealed || !current?.reveal_comment_enabled || !current.reveal_comment.trim()) return;
    commentVisible = true;
    const timer = setTimeout(() => { commentVisible = false; }, Math.max(1, current.reveal_comment_duration ?? 5) * 1000);
    return () => clearTimeout(timer);
  });
  $effect(() => {
    revealIndex; showCorrectAnswers; revealItems.length;
    if (!showCorrectAnswers || !current || revealed) return;
    const timer = setTimeout(() => { revealed = true; }, 3000);
    return () => clearTimeout(timer);
  });
  function revealNext() {
    commentVisible = false;
    if (!showCorrectAnswers || revealItems.length === 0) { continueGame(); return; }
    if (!revealed) { revealed = true; return; }
    if (revealIndex < revealItems.length - 1) { revealIndex += 1; revealed = false; return; }
    continueGame();
  }
</script>

<main class="page page--middle page--overflow" transition:slide|global>
  {#if showCorrectAnswers && current}
    <div class="card reveal-card">
      <p class="label">{name}</p>
      <h1>Правильные ответы</h1>
      <p class="hint">Вопрос {revealIndex + 1} / {revealItems.length}</p>
      {#if questionImageUrl}<img class="question-image" src={questionImageUrl} alt="Иллюстрация вопроса" />{/if}
      <div class="question-text">{current.question_text}</div>
      <section class="reveal">
        {#if current.options.length}
          {#each current.options as option, i}
            <div class:correct={revealed && current.correct_answers.includes(option)} class="option">
              <b>{String.fromCharCode(65 + i)}.</b> {option}
            </div>
          {/each}
        {:else}
          {#each current.correct_answers as answer}
            <div class:correct={revealed} class="text-answer">{answer}</div>
          {/each}
        {/if}
        {#if revealed && revealImageUrl}<img class="reveal-image" src={revealImageUrl} alt="Изображение правильного ответа" />{/if}
        {#if commentVisible && current.reveal_comment_enabled && current.reveal_comment.trim()}<div class="reveal-comment-display">{current.reveal_comment}</div>{/if}
      </section>
      <button class="btn next" onclick={revealNext}>{revealIndex < revealItems.length - 1 ? "Следующий вопрос →" : "Завершить тур →"}</button>
    </div>
  {:else}
    <div class="finished-only">
      <h1>{name} — Тур завершён</h1>
    </div>
  {/if}
</main>

<style>
  .page{min-height:100vh;padding:1rem}.card{width:min(60rem,100%);background:var(--surface);border-radius:1rem;padding:2rem;text-align:center}.finished-only{min-height:100vh;display:flex;align-items:center;justify-content:center;text-align:center}.finished-only h1{font-size:clamp(2.5rem,6vw,5.5rem);margin:0}.reveal-card{margin:0 auto}.label{opacity:.7;text-transform:uppercase;letter-spacing:.08em}h1{font-size:clamp(2rem,5vw,4rem);margin:.5rem 0 1.5rem}.hint{opacity:.7;font-size:.9rem}.intermediate{margin:1.5rem auto;text-align:left;max-width:44rem}.intermediate h2,.reveal h2{text-align:center}.standings{list-style:none;padding:0;margin:1rem 0;display:flex;flex-direction:column;gap:.5rem}.standings li{display:flex;justify-content:space-between;padding:.75rem 1rem;background:var(--surface-light);border-radius:.5rem;opacity:0;animation:reveal .55s ease forwards;animation-delay:var(--reveal-delay)}.reveal{max-width:58rem;margin:1rem auto}.question-image{max-width:100%;max-height:32vh;object-fit:contain;border-radius:.75rem}.question-text{font-size:clamp(1.4rem,3vw,2.4rem);margin:1rem auto}.revealed-answer{padding:1rem;background:var(--surface-light);border-radius:1rem;text-align:left}.revealed-label{text-transform:uppercase;letter-spacing:.08em;opacity:.7;margin-bottom:.6rem}.option{padding:.7rem 1rem;margin:.4rem 0;border-radius:.6rem;background:var(--surface)}.option.correct{background:var(--primary);color:#fff;animation:correct-flash .85s ease-in-out 2}.text-answer.correct{background:var(--primary);color:#fff;animation:correct-flash .85s ease-in-out 2}@keyframes correct-flash{0%,100%{opacity:1}50%{opacity:.35}}.text-answer{font-size:1.3rem;padding:.6rem}.reveal-comment-display{margin-top:1rem;padding:.9rem 1rem;border-radius:.8rem;background:rgba(255,255,255,.08);backdrop-filter:blur(8px);line-height:1.45;font-size:1rem}.reveal-image{display:block;max-width:100%;max-height:35vh;object-fit:contain;margin:1rem auto;border-radius:.75rem}.next{width:100%;padding:1rem;margin-top:1rem}.hidden-message{padding:1rem;background:var(--surface-light);border-radius:.6rem}@keyframes reveal{from{opacity:0;transform:translateY(.5rem)}to{opacity:1;transform:none}}
</style>
