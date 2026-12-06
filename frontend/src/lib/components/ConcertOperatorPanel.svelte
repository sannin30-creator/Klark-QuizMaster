<!-- v1.7: operator's controls while a concert number is running (the picture itself is shown on the projector). -->
<script lang="ts">
  import type { ConcertMode, ConcertPayload } from "$stores/concertStore";

  interface Props {
    payload: ConcertPayload;
    paused: boolean;
    mode: ConcertMode;
    /** The projector reported that the browser blocked the sound */
    blocked?: boolean;
    ended?: boolean;
    onTogglePause: () => void;
    onFinish: () => void;
    /** A small floating card instead of a full-screen cover: the operator keeps working (e.g. counting sheets) underneath */
    compact?: boolean;
    finishLabel?: string;
    /** Position reported by the projector, in seconds */
    progress?: { current: number; duration: number } | null;
    onSeek?: (time: number) => void;
  }

  let { payload, paused, mode, blocked = false, ended = false, onTogglePause, onFinish, compact = false, progress = null, onSeek, finishLabel = "⏭ Завершить номер и продолжить игру" }: Props = $props();
  const hasMedia = $derived(!!payload.videoUrl || !!payload.audioUrl);
  let dragging = $state(false);
  let dragValue = $state(0);
  const duration = $derived(progress && progress.duration > 0 ? progress.duration : 0);
  const current = $derived(dragging ? dragValue : Math.min(progress?.current ?? 0, duration || Infinity));
  const clock = (seconds: number) => {
    const total = Math.max(0, Math.floor(seconds));
    const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  };
</script>

<main class="concert-operator" class:concert-operator--compact={compact}>
  <div class="concert-operator__card">
    <p class="concert-operator__kicker">🎤 КОНЦЕРТНЫЙ НОМЕР</p>
    <h1>{payload.title || "Концертный номер"}</h1>
    <p class="concert-operator__status">
      {#if ended}Видео или музыка закончились.{:else if paused}Номер на паузе.{:else if hasMedia}Номер идёт на экране проектора.{:else}На экране проектора показано название номера.{/if}
    </p>
    {#if mode === "auto" && hasMedia && !ended}<p class="concert-operator__hint">Когда видео или музыка закончатся, игра продолжится сама. Можно завершить номер раньше.</p>{/if}
    {#if blocked}<p class="concert-operator__warn">Браузер не запустил звук на экране проектора. Нажмите кнопку «▶» в окне проектора.</p>{/if}

    {#if hasMedia}
      <div class="concert-operator__timeline">
        <input type="range" min="0" max={duration || 1} step="0.1" value={current} disabled={!duration} aria-label="Позиция в треке"
          oninput={(e) => { dragging = true; dragValue = Number(e.currentTarget.value); }}
          onchange={(e) => { onSeek?.(Number(e.currentTarget.value)); dragging = false; }} />
        <div class="concert-operator__times">
          <span>{duration ? clock(current) : "–:––"} / {duration ? clock(duration) : "–:––"}</span>
          <span>{duration ? `осталось ${clock(duration - current)}` : "считаем длину…"}</span>
        </div>
      </div>
    {/if}
    <div class="concert-operator__actions">
      {#if hasMedia}<button type="button" class="btn" onclick={onTogglePause}>{paused ? "▶ Продолжить" : "⏸ Пауза"}</button>{/if}
      <button type="button" class="btn start" onclick={onFinish}>{finishLabel}</button>
    </div>
  </div>
</main>

<style>
  .concert-operator { position: fixed; inset: 0; z-index: 900; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.85); }
  .concert-operator__timeline { margin: 0.8rem 0 0.2rem; }
  .concert-operator__timeline input { width: 100%; accent-color: #db2777; }
  .concert-operator__times { display: flex; justify-content: space-between; gap: 1rem; font-size: 0.9rem; opacity: 0.85; font-variant-numeric: tabular-nums; }
  .concert-operator--compact { inset: auto 1rem 1rem auto; background: transparent; display: block; pointer-events: none; z-index: 900; }
  .concert-operator--compact .concert-operator__card { width: min(24rem, 90vw); padding: 1rem; pointer-events: auto; box-shadow: 0 6px 24px rgba(0,0,0,.5); }
  .concert-operator--compact h1 { font-size: 1.2rem; }
  .concert-operator__card { width: min(44rem, 92vw); padding: 2rem; border-radius: 1rem; background: var(--app-background); border: 1px solid var(--surface-light); text-align: center; display: grid; gap: 0.9rem; }
  .concert-operator__kicker { margin: 0; letter-spacing: 0.15em; opacity: 0.7; }
  h1 { margin: 0; overflow-wrap: anywhere; }
  .concert-operator__status, .concert-operator__hint { margin: 0; opacity: 0.85; }
  .concert-operator__warn { margin: 0; color: var(--text-error, #d33); }
  .concert-operator__actions { display: flex; gap: 0.7rem; justify-content: center; flex-wrap: wrap; }
</style>
