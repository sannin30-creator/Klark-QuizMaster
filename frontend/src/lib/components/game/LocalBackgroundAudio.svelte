<script lang="ts">
  import type { QuizBlock } from "$api/models";
  import { findMedia } from "$stores/mediaStore";
  import { onDestroy, onMount } from "svelte";

  interface Props { block: QuizBlock | null; answerPhase?: boolean; paused?: boolean; questionMediaActive?: boolean; questionMediaKey?: string | null; }
  let { block, answerPhase = false, paused = false, questionMediaActive = false, questionMediaKey = null }: Props = $props();

  const FADE_MS = 3000;
  let player = $state<HTMLAudioElement>();
  let url = $state<string | null>(null);
  let activeUuid = $state<string | null>(null);
  let fadeTimer: ReturnType<typeof setInterval> | null = null;
  let mediaFinished = $state(false);
  let lastQuestionMediaKey = $state<string | null>(null);

  const sourceUuid = $derived(answerPhase ? (block?.answer_audio?.uuid ?? null) : (block?.background_audio?.uuid ?? null));
  const sourceVolume = $derived(answerPhase ? (block?.answer_audio?.volume ?? 1) : (block?.background_audio?.volume ?? 1));

  function stopFade() {
    if (fadeTimer !== null) clearInterval(fadeTimer);
    fadeTimer = null;
  }

  function fadeTo(target: number, pauseAtEnd = false) {
    const p = player;
    if (!p) return;
    stopFade();
    const start = p.volume;
    const started = performance.now();
    const clamped = Math.max(0, Math.min(1, target));
    fadeTimer = setInterval(() => {
      const progress = Math.min(1, (performance.now() - started) / FADE_MS);
      p.volume = start + (clamped - start) * progress;
      if (progress >= 1) {
        stopFade();
        if (pauseAtEnd) p.pause();
      }
    }, 50);
  }

  function loadSource(uuid: string | null) {
    if (activeUuid === uuid) return;
    stopFade();
    const previousUrl = url;
    activeUuid = uuid;
    const media = uuid ? findMedia(uuid) : undefined;
    const nextUrl = media ? URL.createObjectURL(media.blob) : null;
    url = nextUrl;
    if (player) {
      player.pause();
      try { player.currentTime = 0; } catch {}
      // Detach the previous resource before it is revoked. Revoking a blob URL
      // while Firefox is still reading metadata can produce MediaLoadInvalidURI.
      player.removeAttribute("src");
      player.load();
      if (nextUrl) player.src = nextUrl;
      player.loop = true;
      player.preload = "metadata";
      player.load();
    }
    if (previousUrl) setTimeout(() => { try { URL.revokeObjectURL(previousUrl); } catch {} }, 1500);
  }

  function claimBackgroundAudio() {
    document.querySelectorAll<HTMLAudioElement>('audio[data-quiz-audio="background"]').forEach((other) => {
      if (other !== player) other.pause();
    });
  }

  function resumeFromQuestionMedia() {
    if (!player || !url || paused || mediaFinished) return;
    claimBackgroundAudio();
    player.volume = 0;
    player.play().catch(() => {});
    fadeTo(sourceVolume);
  }

  function onQuestionMediaEnded() {
    mediaFinished = true;
    resumeFromQuestionMedia();
  }

  function onQuestionMediaStarted() {
    mediaFinished = false;
    if (player && !paused && url) fadeTo(0, true);
  }

  onMount(() => {
    window.addEventListener("quiz-question-media-ended", onQuestionMediaEnded);
    window.addEventListener("quiz-question-media-started", onQuestionMediaStarted);
    const resume = () => resumeFromQuestionMedia();
    window.addEventListener("quiz-resume-audio", resume);
    return () => {
      window.removeEventListener("quiz-question-media-ended", onQuestionMediaEnded);
      window.removeEventListener("quiz-question-media-started", onQuestionMediaStarted);
      window.removeEventListener("quiz-resume-audio", resume);
    };
  });

  $effect(() => {
    const uuid = sourceUuid;
    const volume = Math.max(0, Math.min(1, sourceVolume));
    const isPaused = paused;
    const mediaActive = questionMediaActive;
    const mediaKey = questionMediaKey;
    if (mediaKey !== lastQuestionMediaKey) {
      lastQuestionMediaKey = mediaKey;
      mediaFinished = mediaKey === null;
    }
    loadSource(uuid);
    if (!player || !url || isPaused) {
      player?.pause();
      return;
    }
    if (mediaActive && !mediaFinished) {
      // Fade out once; do not repeatedly restart/pause the audio element while
      // the question media is loading.
      if (!player.paused) fadeTo(0, true);
      return;
    }
    if (mediaFinished) {
      player.volume = 0;
      player.play().catch(() => {});
      fadeTo(volume);
    } else {
      claimBackgroundAudio();
      player.volume = volume;
      player.play().catch(() => {});
    }
  });

  onDestroy(() => {
    stopFade();
    if (player) {
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
    if (url) setTimeout(() => { try { URL.revokeObjectURL(url!); } catch {} }, 250);
  });
</script>

<audio bind:this={player} data-quiz-audio="background" aria-hidden="true" onerror={() => console.error("Ошибка воспроизведения фоновой музыки")}></audio>
