<script lang="ts">
  import type { GameData } from "$pages/Game.svelte";
  import type { Question } from "$api/models";
  import { formatMediaUrl } from "$api/http";
  interface Props { gameData: GameData; question: Question; paused?: boolean; }
  let { gameData, question, paused = false }: Props = $props();
  let audio: HTMLAudioElement | undefined = $state();
  let video: HTMLVideoElement | undefined = $state();
  let playbackError = $state(false);
  let autoplayBlocked = $state(false);
  function tryPlay(element: HTMLMediaElement | undefined) {
    if (!element) return;
    void element.play().then(() => { autoplayBlocked = false; }).catch(() => {
      setTimeout(() => { void element.play().then(() => { autoplayBlocked = false; }).catch(() => { autoplayBlocked = true; }); }, 250);
    });
  }
  $effect(() => { playbackError = false; autoplayBlocked = false; if (!audio) return; if (paused) audio.pause(); else if (question.audio) { audio.volume = question.audio.volume; tryPlay(audio); } });
  $effect(() => { if (!video) return; if (paused) video.pause(); else if (question.video) { video.volume = question.video.volume; tryPlay(video); } });
  function started() { window.dispatchEvent(new CustomEvent("quiz-question-media-started")); }
  function ended() { window.dispatchEvent(new CustomEvent("quiz-question-media-ended")); }
  function failed(event?: Event) {
    event?.stopPropagation();
    playbackError = true;
  }
</script>
{#if question.audio}
  <audio bind:this={audio} class="question-media question-audio-hidden" autoplay preload="auto" playsinline onloadedmetadata={() => tryPlay(audio)} oncanplay={() => tryPlay(audio)} onplay={started} onended={ended} onerror={failed} src={formatMediaUrl(gameData.token, question.audio.uuid)}></audio>
{:else if question.video}
  <video bind:this={video} class="question-video" autoplay preload="auto" playsinline onloadedmetadata={() => tryPlay(video)} oncanplay={() => tryPlay(video)} onplay={started} onended={ended} onerror={failed} src={formatMediaUrl(gameData.token, question.video.uuid)}><track kind="captions" /></video>
{/if}
{#if autoplayBlocked}<button class="media-play" onclick={() => tryPlay(video ?? audio)}>▶ Запустить медиа</button>{/if}
{#if playbackError}<p class="media-error">Не удалось воспроизвести этот медиафайл. Проверьте формат MP3/WAV/OGG или MP4 (H.264) и попробуйте снова.</p>{/if}
<style>
.question-media { width:calc(100% - 2rem); margin:0 1rem; }.question-audio-hidden { display:none; }
.media-play{margin:.25rem 1rem;padding:.65rem 1rem}.media-error{margin:.25rem 1rem;padding:.6rem;background:var(--surface-light);border-radius:.4rem;font-size:.82rem}.question-video { width:calc(100% - 2rem); max-height:45vh; margin:0 1rem; object-fit:contain; background:#000; }
</style>
