<script lang="ts">
  import { findMedia } from "$stores/mediaStore";
  import type { Question } from "$api/models";
  import { onDestroy, untrack } from "svelte";

  interface Props { question: Question | null; paused?: boolean; }
  let { question, paused = false }: Props = $props();
  let url = $state<string | null>(null);
  let kind = $state<"audio" | "video" | null>(null);
  let mediaError = $state("");
  let mediaBlocked = $state(false);
  let playAttempted = false;
  let mediaElement = $state<HTMLMediaElement | null>(null);

  function refresh() {
    const previousUrl = url;
    url = null;
    kind = null;
    mediaError = "";
    mediaBlocked = false;
    playAttempted = false;
    if (!question) return;
    const ref = question.video ?? question.audio;
    const media = ref ? findMedia(ref.uuid) : undefined;
    if (!media) {
      if (ref) mediaError = "Медиафайл не найден в загруженной викторине.";
      return;
    }
    url = URL.createObjectURL(media.blob);
    kind = question.video ? "video" : "audio";
    if (previousUrl) setTimeout(() => { try { URL.revokeObjectURL(previousUrl); } catch {} }, 1000);
  }

  function handleError(event?: Event) {
    event?.stopPropagation();
    const element = event?.currentTarget as HTMLMediaElement | null;
    const code = element?.error?.code;
    const ref = kind === "video" ? question?.video : question?.audio;
    const stored = ref ? findMedia(ref.uuid) : undefined;
    const reason = code === 3 ? "данные медиафайла повреждены или кодек не поддерживается" : code === 4 ? "формат или кодек не поддерживается браузером" : "проверьте файл и его формат";
    mediaError = `Не удалось воспроизвести медиафайл: ${reason}. Управление игрой продолжает работать.`;
    recordDiagnostic("media", "ERROR", "Ошибка медиаресурса локального файла", mediaError, { mediaType: kind ?? "unknown", mediaUuid: ref?.uuid ?? null, mediaName: stored?.name ?? null, mediaMime: stored?.mime ?? null, mediaSize: stored?.size ?? null, mediaErrorCode: code ?? null });
  }

  function started(event: Event) {
    event.stopPropagation();
    // A question media element always has priority over background tracks.
    document.querySelectorAll<HTMLAudioElement>('audio[data-quiz-audio="background"]').forEach((other) => { if (other !== mediaElement) other.pause(); });
    window.dispatchEvent(new CustomEvent("quiz-question-media-started"));
  }

  function ended(event: Event) {
    event.stopPropagation();
    // Audio is a question soundtrack: it may loop, but it never ends the
    // question early. The timer controls when it stops. Video alone uses the
    // ended event to start the answer timer.
    if (kind === "video") window.dispatchEvent(new CustomEvent("quiz-question-media-ended"));
  }

  function tryPlay(event?: Event) {
    event?.stopPropagation();
    const element = (event?.currentTarget as HTMLMediaElement | null) ?? mediaElement;
    if (!element || playAttempted) return;
    const ref = kind === "video" ? question?.video : question?.audio;
    if (ref) element.volume = Math.max(0, Math.min(1, ref.volume));
    playAttempted = true;
    mediaBlocked = false;
    void element.play().then(() => { mediaBlocked = false; }).catch(() => {
      // Do not spin/retry continuously: repeated play/load attempts can make
      // Chromium noticeably unresponsive with large local video files.
      setTimeout(() => {
        if (!mediaElement || mediaElement !== element) return;
        void element.play().catch(() => {
          mediaBlocked = true;
          mediaError = kind === "video"
            ? "Автозапуск видео заблокирован браузером. Нажмите кнопку запуска."
            : "Автозапуск аудио заблокирован браузером.";
        });
      }, 350);
    });
  }

  $effect(() => {
    question?.id;
    question?.audio?.uuid;
    question?.video?.uuid;
    untrack(refresh);
  });

  function manualPlay() {
    playAttempted = false;
    mediaError = "";
    mediaBlocked = false;
    tryPlay();
  }

  $effect(() => {
    const element = mediaElement;
    if (!element) return;
    if (paused) {
      element.pause();
    } else if (playAttempted && element.currentTime < (element.duration || Infinity)) {
      void element.play().catch(() => {});
    }
  });

  // Revoke with a delay: the element can still be using the blob while Svelte tears it down, which logged
  // MediaLoadInvalidURI errors and could interrupt the video.
  onDestroy(() => { const finalUrl = url; if (finalUrl) setTimeout(() => { try { URL.revokeObjectURL(finalUrl); } catch {} }, 2000); });
</script>

{#if mediaError}<div class="media-error" role="status">⚠ {mediaError}</div>{/if}
{#if url && kind === "audio"}
  <audio bind:this={mediaElement} data-quiz-audio="question" data-media-uuid={question?.audio?.uuid ?? ""} data-media-name={findMedia(question?.audio?.uuid)?.name ?? ""} data-media-mime={findMedia(question?.audio?.uuid)?.mime ?? ""} data-media-size={findMedia(question?.audio?.uuid)?.size ?? ""} class="media media-hidden-audio" autoplay preload="metadata" src={url} onplay={started} onended={ended} onerror={handleError} onloadedmetadata={tryPlay} oncanplay={tryPlay}></audio>
{:else if url && kind === "video"}
  <div class="video-wrap">
    <video bind:this={mediaElement} data-media-uuid={question?.video?.uuid ?? ""} data-media-name={findMedia(question?.video?.uuid)?.name ?? ""} data-media-mime={findMedia(question?.video?.uuid)?.mime ?? ""} data-media-size={findMedia(question?.video?.uuid)?.size ?? ""} class="video" autoplay preload="metadata" playsinline src={url} onplay={started} onended={ended} onerror={handleError} onloadedmetadata={tryPlay} oncanplay={tryPlay}><track kind="captions" /></video>
    {#if mediaBlocked}<button type="button" class="media-play" onclick={manualPlay}>▶ Запустить видео</button>{/if}
  </div>
{/if}

<style>
  .media{width:100%;margin:.5rem 0}.media-hidden-audio{display:none}.video-wrap{position:relative;width:100%;height:100%}.video{width:100%;height:100%;max-height:none;object-fit:contain;background:#000;border-radius:.5rem;display:block}.media-play{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:4;padding:.8rem 1.1rem;font-weight:800}.media-error{position:relative;z-index:1;pointer-events:none;margin:.5rem 0;padding:.65rem;background:rgba(180,40,40,.12);border-radius:.5rem;font-size:.82rem}
</style>
