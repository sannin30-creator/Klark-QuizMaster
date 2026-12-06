<script lang="ts">
  import { loadProgress } from "$stores/loadProgress";

  let now = $state(Date.now());
  $effect(() => {
    if (!$loadProgress) return;
    const timer = setInterval(() => { now = Date.now(); }, 500);
    return () => clearInterval(timer);
  });

  const percent = $derived(Math.round(($loadProgress?.value ?? 0) * 100));
  const seconds = $derived(Math.max(0, Math.round((now - ($loadProgress?.startedAt ?? now)) / 1000)));
</script>

{#if $loadProgress}
  <div class="load-progress-backdrop" role="alertdialog" aria-modal="true" aria-live="polite" aria-labelledby="load-progress-title">
    <div class="load-progress-card">
      <div class="load-progress-spinner" aria-hidden="true"></div>
      <h2 id="load-progress-title">{$loadProgress.title}</h2>
      <div class="load-progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}>
        <div class="load-progress-fill" style={`width:${percent}%`}></div>
      </div>
      <div class="load-progress-row"><span>{$loadProgress.label}</span><strong>{percent}%</strong></div>
      {#if $loadProgress.detail}<p class="load-progress-detail">{$loadProgress.detail}</p>{/if}
      <p class="load-progress-hint">Большие паки с видео и музыкой загружаются дольше — программа не зависла{seconds >= 3 ? ` (прошло ${seconds} с)` : ""}.</p>
    </div>
  </div>
{/if}

<style>
  .load-progress-backdrop{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(10,14,22,.55);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}
  .load-progress-card{width:min(32rem,100%);box-sizing:border-box;padding:1.4rem 1.5rem 1.2rem;border:1px solid var(--btn-border-color,rgba(255,255,255,.2));border-radius:1rem;background:var(--surface,#fff);color:var(--text-primary,#172033);box-shadow:0 24px 70px rgba(0,0,0,.4);text-align:center}
  .load-progress-card h2{margin:.6rem 0 1rem;font-size:1.25rem}
  .load-progress-spinner{width:2.2rem;height:2.2rem;margin:0 auto;border:.28rem solid color-mix(in srgb,var(--primary,#2563eb) 22%,transparent);border-top-color:var(--primary,#2563eb);border-radius:50%;animation:load-progress-spin 1s linear infinite}
  .load-progress-bar{height:.9rem;overflow:hidden;border-radius:999px;background:color-mix(in srgb,var(--primary,#2563eb) 16%,transparent)}
  .load-progress-fill{height:100%;border-radius:999px;background:var(--primary,#2563eb);transition:width .25s ease}
  .load-progress-row{display:flex;justify-content:space-between;gap:1rem;margin-top:.55rem;font-size:.95rem}
  .load-progress-detail{margin:.35rem 0 0;font-size:.85rem;opacity:.75}
  .load-progress-hint{margin:.9rem 0 0;font-size:.8rem;opacity:.65}
  @keyframes load-progress-spin{to{transform:rotate(360deg)}}
  @media (prefers-reduced-motion:reduce){.load-progress-spinner{animation:none}}
</style>
