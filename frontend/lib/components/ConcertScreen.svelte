<!-- v1.7: the projector's picture while a concert number is running. -->
<script lang="ts">
  import { getConcertMedia, type ConcertPayload } from "$stores/concertStore";

  interface Props {
    payload: ConcertPayload;
    paused?: boolean;
    /** 0..1, the common volume of the game */
    volume?: number;
    /** The video or the music has finished */
    onended?: () => void;
    /** The browser refused to start the sound / the sound started */
    onblocked?: () => void;
    onplaying?: () => void;
    /** v1.14.4: the channel to the operator window: the screen reports the position and obeys "concert-seek" */
    channel?: BroadcastChannel | null;
  }

  let { payload, paused = false, volume = 1, onended, onblocked, onplaying, channel = null }: Props = $props();

  let videoElement: HTMLVideoElement | undefined = $state();
  let audioElement: HTMLAudioElement | undefined = $state();
  let blocked = $state(false);
  let failed = $state(false);

  // The files come from the shared cache (the blob: URL of the operator window is not reliable here); the URL from the
  // payload is only the fallback for a projector that lives in the same window.
  let local = $state<{ id: string; video: string | null; audio: string | null; image: string | null; settled: boolean }>({ id: "", video: null, audio: null, image: null, settled: false });
  $effect(() => {
    const id = payload.id;
    const keys = payload.keys;
    let cancelled = false;
    const created: string[] = [];
    local = { id, video: null, audio: null, image: null, settled: !keys };
    if (!keys) return;
    const load = async (key: string | null) => {
      if (!key) return null;
      for (let attempt = 0; attempt < 40 && !cancelled; attempt++) {
        const blob = await getConcertMedia(key);
        if (blob) { const url = URL.createObjectURL(blob); created.push(url); return url; }
        await new Promise((resolve) => setTimeout(resolve, Math.min(600, 100 * (attempt + 1))));
      }
      return null;
    };
    void Promise.all([load(keys.video), load(keys.audio), load(keys.image)]).then(([video, audio, image]) => {
      if (!cancelled) local = { id, video, audio, image, settled: true };
    });
    return () => { cancelled = true; setTimeout(() => created.forEach((url) => URL.revokeObjectURL(url)), 1000); };
  });
  const videoSrc = $derived(local.id === payload.id && local.settled ? (local.video ?? payload.videoUrl) : null);
  const audioSrc = $derived(local.id === payload.id && local.settled ? (local.audio ?? payload.audioUrl) : null);
  const imageSrc = $derived(local.id === payload.id && local.settled ? (local.image ?? payload.imageUrl) : null);

  const media = $derived<HTMLMediaElement | undefined>(payload.videoUrl ? videoElement : payload.audioUrl ? audioElement : undefined);
  const hasVideo = $derived(!!payload.videoUrl);

  async function tryPlay() {
    if (!media || paused) return;
    try {
      media.volume = Math.max(0, Math.min(1, volume));
      await media.play();
      blocked = false;
      onplaying?.();
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") return; // a new load interrupted the start: it will be repeated
      // The browser may not start sound in a window that the person has not clicked yet.
      blocked = true;
      onblocked?.();
    }
  }

  $effect(() => {
    // starts the new number, follows pause/resume and the volume
    if (!media) return;
    media.volume = Math.max(0, Math.min(1, volume));
    if (paused) media.pause();
    else void tryPlay();
  });

  let lastReport = 0;
  function report(force = false) {
    if (!media || !channel) return;
    const now = Date.now();
    if (!force && now - lastReport < 250) return;
    lastReport = now;
    const duration = Number.isFinite(media.duration) ? media.duration : 0;
    channel.postMessage({ type: "concert-progress", id: payload.id, current: media.currentTime || 0, duration });
  }

  $effect(() => {
    if (!media || !channel) return;
    const element = media;
    const target = channel;
    const onTime = () => report();
    const onMeta = () => report(true);
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (data?.type !== "concert-seek" || data.id !== payload.id) return;
      const duration = Number.isFinite(element.duration) ? element.duration : Infinity;
      element.currentTime = Math.max(0, Math.min(duration, Number(data.time) || 0));
      report(true);
    };
    element.addEventListener("timeupdate", onTime);
    element.addEventListener("loadedmetadata", onMeta);
    element.addEventListener("durationchange", onMeta);
    target.addEventListener("message", onMessage);
    report(true);
    return () => {
      element.removeEventListener("timeupdate", onTime);
      element.removeEventListener("loadedmetadata", onMeta);
      element.removeEventListener("durationchange", onMeta);
      target.removeEventListener("message", onMessage);
    };
  });

  function startByClick() {
    blocked = false;
    void tryPlay();
  }
</script>

<main class="concert-screen" class:concert-screen--video={!!payload.videoUrl}>
  {#if payload.videoUrl}
    <!-- svelte-ignore a11y_media_has_caption -->
    {#if videoSrc}<video bind:this={videoElement} class="concert-video" src={videoSrc} playsinline preload="auto" onended={() => onended?.()} onerror={() => (failed = true)}></video>{/if}
  {:else}
    {#if imageSrc}<img class="concert-image" src={imageSrc} alt={payload.title || ""} />{/if}
    {#if audioSrc}<audio bind:this={audioElement} src={audioSrc} preload="auto" onended={() => onended?.()} onerror={() => (failed = true)}></audio>{/if}
    {#if payload.title.trim()}
      <div class="concert-title" class:concert-title--over={!!payload.imageUrl}>
        <p class="concert-kicker">🎤 КОНЦЕРТНЫЙ НОМЕР</p>
        <h1>{payload.title}</h1>
      </div>
    {/if}
  {/if}

  {#if failed}<div class="concert-badge">⚠ Не удалось воспроизвести файл</div>{/if}
  {#if paused}<div class="concert-badge">⏸ Пауза</div>{/if}
  {#if blocked}<button type="button" class="concert-start" onclick={startByClick}>▶ Нажмите, чтобы запустить звук</button>{/if}
</main>

<style>
  .concert-screen { position: fixed; inset: 0; z-index: 9999; display: flex; align-items: center; justify-content: center; background: #000; color: #fff; overflow: hidden; }
  .concert-video { width: 100%; height: 100%; object-fit: contain; background: #000; }
  .concert-image { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
  .concert-title { position: relative; text-align: center; padding: 2rem 3rem; max-width: 90vw; }
  .concert-title--over { position: absolute; left: 0; right: 0; bottom: 0; max-width: none; padding: 1.5rem 3rem 2.5rem; background: linear-gradient(transparent, rgba(0, 0, 0, 0.8)); }
  .concert-kicker { margin: 0 0 0.6rem; letter-spacing: 0.2em; opacity: 0.8; font-size: clamp(0.9rem, 1.6vw, 1.4rem); }
  .concert-title h1 { margin: 0; font-size: clamp(2rem, 6vw, 5rem); line-height: 1.1; overflow-wrap: anywhere; }
  .concert-badge { position: absolute; top: 1.2rem; right: 1.5rem; padding: 0.4rem 1rem; border-radius: 2rem; background: rgba(0, 0, 0, 0.65); font-size: 1.2rem; }
  .concert-start { position: absolute; bottom: 2rem; left: 50%; transform: translateX(-50%); padding: 0.9rem 1.6rem; border: none; border-radius: 0.8rem; font-size: 1.3rem; cursor: pointer; background: var(--primary, #4a7); color: #fff; }
</style>
