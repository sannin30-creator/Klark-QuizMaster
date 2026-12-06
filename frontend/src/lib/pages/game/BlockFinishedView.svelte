<script lang="ts">
  import { slide } from "svelte/transition";
  import { HostAction } from "$api/models";
  import { doHostAction } from "$api/actions";
  import type { GameData } from "$pages/Game.svelte";
  import type { PlayerData, SessionId } from "$api/models";
  import stateContext from "$lib/context/state";
  import socketContext from "$lib/context/socket";
  import IntermediateResultsTable from "$components/IntermediateResultsTable.svelte";
  import { formatImageUrl } from "$lib/api/http";
  import { concertSetup, findConcertBreak } from "$stores/concertStore";
  import ConcertStartButton from "$components/ConcertStartButton.svelte";

  interface Props {
    gameData: GameData;
    name: string;
    showCorrectAnswers: boolean;
    showIntermediateResults: boolean;
    answers: string[];
    players: PlayerData[];
    scores: Record<SessionId, number>;
    rounds?: { name: string; scores: number[] }[];
    concertDoneIds?: string[];
    onStartConcert?: (blockId: string) => void;
    revealItems?: { question_text: string; question_image_uuid: string | null; reveal_image_uuid: string | null; reveal_comment_enabled: boolean; reveal_comment: string; correct_answers: string[] }[];
  }

  const { gameData, name, showCorrectAnswers, showIntermediateResults, answers, players, scores, rounds = [], revealItems = [], concertDoneIds = [], onStartConcert }: Props = $props();
  const appState = stateContext.get();
  const socket = socketContext.get();
  // v1.7: a concert number planned after this tour. "По команде оператора": a separate button starts it, "Продолжить" skips it.
  // "Автоматически": "Продолжить" starts the number first and the game goes on when it ends.
  const concertBreak = $derived.by(() => {
    $concertSetup; // re-read when the setup changes
    const block = (gameData.config.blocks ?? []).find((item) => item.name === name || name.startsWith(`${item.name} ·`));
    return block && !concertDoneIds.includes(block.id) ? findConcertBreak(block.id) : null;
  });
  const startConcert = () => { if (concertBreak) onStartConcert?.(concertBreak.blockId); };
  // v1.14.3: while a planned number has not been started, the next tour does not begin
  const concertRequired = $derived(!!concertBreak && $concertSetup.mode === "manual");
  const next = () => {
    if (concertRequired) return;
    if (concertBreak && $concertSetup.mode === "auto") { startConcert(); return; }
    doHostAction(socket, HostAction.Next);
  };
  const finishedBlock = $derived(gameData.config.blocks?.find((block) => block.name === name || name.startsWith(`${block.name} ·`)) ?? null);
  const finishedBlockImage = $derived(finishedBlock?.intro_image?.uuid ? formatImageUrl(gameData.token, finishedBlock.intro_image.uuid) : null);
  const finishedBlockNumber = $derived(Math.max(1, (gameData.config.blocks ?? []).findIndex((block) => block.name === name || name.startsWith(`${block.name} ·`)) + 1));
</script>

<main class="page page--middle page--overflow" transition:slide|global>
  <div class="card">
    <p class="label">Тур завершён</p>
    <h1>{name}</h1>

    {#if showIntermediateResults}
      <IntermediateResultsTable
        participants={players.map((player) => ({ id: player.id, name: player.name, score: scores[player.id] ?? 0 }))}
        {rounds}
        participantLabel="Имя участника"
        subtitle={`После тура «${name}»`}
      />
    {/if}

    {#if showCorrectAnswers}
      <h2>Правильные ответы</h2>
      {#if revealItems.length}
        <div class="revealed-items">
          {#each revealItems as item, index}
            <section class="revealed-item" style={item.reveal_image_uuid ? `background-image:linear-gradient(rgba(0,0,0,.34),rgba(0,0,0,.48)),url("${formatImageUrl(gameData.token, item.reveal_image_uuid)}")` : ""}>
              <p class="revealed-question">{item.question_text}</p>
              <h2>{item.correct_answers.join(", ") || answers[index] || "Ответ не задан"}</h2>
              {#if item.reveal_comment_enabled && item.reveal_comment?.trim()}<p class="revealed-comment">{item.reveal_comment}</p>{/if}
            </section>
          {/each}
          <section class="revealed-item revealed-finish-slide" style={finishedBlockImage ? `background-image:linear-gradient(rgba(0,0,0,.34),rgba(0,0,0,.48)),url("${finishedBlockImage}")` : ""}>
            <h1>Тур {finishedBlockNumber}. {name}. Тур завершён</h1>
            {#if gameData.host}{#if concertRequired && concertBreak}<ConcertStartButton title={concertBreak.title} onclick={startConcert} />{/if}<button class="btn next" onclick={next} disabled={concertRequired} title={concertRequired ? "Сначала запустите концертный номер" : ""}>Продолжить →</button>{:else}<p>Ожидайте продолжения игры…</p>{/if}
          </section>
        </div>
      {:else}
        <ol class="answers">{#each answers as answer}<li>{answer}</li>{/each}</ol>
      {/if}
    {/if}


    {#if gameData.host}
      {#if concertRequired && concertBreak}<ConcertStartButton title={concertBreak.title} onclick={startConcert} />{/if}
      <button class="btn next" onclick={next} disabled={concertRequired} title={concertRequired ? "Сначала запустите концертный номер" : ""}>Продолжить →</button>
    {:else}
      <p>Ожидайте продолжения игры…</p>
    {/if}
  </div>
</main>

<style>
  .page { min-height:100vh; padding:1rem; }
  .card { width:min(52rem,100%); background:var(--surface); border-radius:1rem; padding:2rem; text-align:center; }
  .label { opacity:.7; text-transform:uppercase; letter-spacing:.08em; }
  h1 { font-size:clamp(2rem,5vw,4rem); margin:.5rem 0 1.5rem; }
  .revealed-items{position:fixed;inset:0;z-index:100;overflow-y:auto;display:flex;flex-direction:column;gap:0;max-width:none;margin:0;background:#111;scroll-snap-type:y mandatory}.revealed-item{height:100dvh;min-height:100dvh;padding:1.5rem;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.8rem;box-sizing:border-box;border-radius:0;scroll-snap-align:start;background-size:cover;background-position:center;background-color:var(--surface-light);color:#fff;text-align:center;text-shadow:0 2px 8px #000}.revealed-item h2{font-size:clamp(1.5rem,4vw,2.8rem);margin:0}.revealed-finish-slide h1{font-size:clamp(2.2rem,7vw,5rem);margin:0}.revealed-finish-slide .next{width:min(32rem,100%);margin-top:1rem}.revealed-question{font-size:1rem;margin:0}.revealed-comment{font-size:clamp(1rem,2vw,1.35rem);white-space:pre-line;max-width:52rem;margin:0;padding:.7rem 1rem;background:rgba(0,0,0,.3);border-radius:.7rem}
  .answers { text-align:left; max-width:44rem; margin:1rem auto 1.5rem; display:flex; flex-direction:column; gap:.6rem; }
  .answers li { padding:.8rem 1rem; background:var(--surface-light); border-radius:.5rem; }
  .hidden-message { padding:1rem; background:var(--surface-light); border-radius:.6rem; }
  .hint { opacity:.7; font-size:.9rem; }
  .next { width:100%; padding:1rem; margin-top:1rem; }
</style>
