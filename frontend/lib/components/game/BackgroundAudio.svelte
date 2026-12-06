<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import type { GameData } from "$pages/Game.svelte";
  import type { GameState, Question } from "$api/models";
  import { formatMediaUrl } from "$api/http";

  interface Props { gameData: GameData; gameState: GameState; question: Question | null; blockFinished: { name:string } | null; }
  let { gameData, gameState, question, blockFinished }: Props = $props();
  const FADE_MS = 3000;
  let player = $state<HTMLAudioElement>();
  let mediaFinished = $state(false);
  let questionMediaKey = $state<string | null>(null);
  let fadeTimer: ReturnType<typeof setInterval> | null = null;

  const source = $derived.by(() => {
    const blocks = gameData.config.blocks ?? [];
    if (blockFinished) {
      const block = blocks.find((b) => b.name === blockFinished.name);
      return block?.answer_audio ?? null;
    }
    const block = question?.block_id ? blocks.find((b) => b.id === question.block_id) : null;
    const round = block ?? gameData.config.no_block_settings;
    if (gameState === "Marked") return round?.answer_audio ?? null;
    return round?.background_audio ?? null;
  });
  const questionMediaUuid = $derived(question?.audio?.uuid ?? question?.video?.uuid ?? null);

  function stopFade() { if (fadeTimer !== null) clearInterval(fadeTimer); fadeTimer = null; }
  function fadeTo(target: number, pauseAtEnd = false) {
    const p = player; if (!p) return;
    stopFade();
    const start = p.volume;
    const started = performance.now();
    const clamped = Math.max(0, Math.min(1, target));
    fadeTimer = setInterval(() => {
      const progress = Math.min(1, (performance.now() - started) / FADE_MS);
      p.volume = start + (clamped - start) * progress;
      if (progress >= 1) { stopFade(); if (pauseAtEnd) p.pause(); }
    }, 50);
  }

  function resumeBackground() {
    if (!player || !source || gameState === "Finished" || gameState === "Paused") return;
    player.volume = 0;
    player.play().catch(() => {});
    fadeTo(source.volume);
  }

  onMount(() => {
    const ended = () => { mediaFinished = true; resumeBackground(); };
    const mediaEnded = () => { mediaFinished = true; resumeBackground(); };
    const mediaStarted = () => { mediaFinished = false; if (player) fadeTo(0, true); };
    const resume = () => { if (!questionMediaUuid) resumeBackground(); };
    window.addEventListener("quiz-question-media-ended", mediaEnded);
    window.addEventListener("quiz-question-media-started", mediaStarted);
    window.addEventListener("quiz-resume-audio", resume);
    return () => {
      window.removeEventListener("quiz-question-media-ended", mediaEnded);
      window.removeEventListener("quiz-question-media-started", mediaStarted);
      window.removeEventListener("quiz-resume-audio", resume);
    };
  });

  $effect(() => {
    const s = source;
    const state = gameState;
    const mediaKey = questionMediaUuid;
    if (!player || !s || state === "Lobby" || state === "Finished" || state === "Paused") {
      player?.pause();
      return;
    }
    if (mediaKey !== questionMediaKey) {
      questionMediaKey = mediaKey;
      mediaFinished = mediaKey === null;
      if (mediaKey !== null) fadeTo(0, true);
    }
    const url = formatMediaUrl(gameData.token, s.uuid);
    if (!player.src.endsWith(url)) {
      player.src = url; player.load();
    }
    player.loop = true;
    if (mediaKey !== null && !mediaFinished) {
      fadeTo(0, true);
    } else {
      player.volume = Math.max(0, Math.min(1, s.volume));
      player.play().catch(() => console.debug("Автовоспроизведение фоновой музыки заблокировано браузером"));
    }
  });

  onDestroy(() => { stopFade(); player?.pause(); });
</script>
<audio bind:this={player} aria-hidden="true"></audio>
