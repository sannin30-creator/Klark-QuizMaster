<script lang="ts">
  import type { Guide } from "$lib/guides";

  let { guide, open = $bindable(false) }: { guide: Guide; open?: boolean } = $props();

  let index = $state(0);
  let visited = $state<Record<number, boolean>>({ 0: true });
  let dialog = $state<HTMLElement | null>(null);

  const total = $derived(guide.steps.length);
  const step = $derived(guide.steps[index]);
  const isLast = $derived(index === total - 1);
  const percent = $derived(Math.round(((index + 1) / total) * 100));

  function go(next: number) {
    index = Math.max(0, Math.min(total - 1, next));
    visited[index] = true;
    dialog?.querySelector(".guide-content")?.scrollTo({ top: 0 });
  }

  function close() { open = false; }

  function onKey(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === "Escape") { event.preventDefault(); close(); }
    else if (event.key === "ArrowRight" || event.key === "PageDown") { event.preventDefault(); go(index + 1); }
    else if (event.key === "ArrowLeft" || event.key === "PageUp") { event.preventDefault(); go(index - 1); }
  }

  // Every time the guide is opened it starts from the first step.
  $effect(() => {
    if (open) { index = 0; visited = { 0: true }; queueMicrotask(() => dialog?.focus()); }
  });
</script>

<svelte:window onkeydown={onKey} />

{#if open}
  <div class="guide-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section class="guide-dialog" role="dialog" aria-modal="true" aria-labelledby="guide-title" tabindex="-1" bind:this={dialog}>
      <header class="guide-header">
        <div>
          <h2 id="guide-title">📘 {guide.title}</h2>
          <p>{guide.subtitle}</p>
        </div>
        <button type="button" class="guide-close" onclick={close} aria-label="Закрыть инструкцию" title="Закрыть (Esc)">✕</button>
      </header>

      <div class="guide-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent} aria-label="Прогресс чтения инструкции">
        <div class="guide-progress-fill" style={`width:${percent}%`}></div>
      </div>

      <div class="guide-body">
        <nav class="guide-nav" aria-label="Шаги инструкции">
          {#each guide.steps as item, i}
            <button type="button" class="guide-nav-item" class:active={i === index} class:done={visited[i] && i !== index} onclick={() => go(i)} aria-current={i === index ? "step" : undefined}>
              <span class="guide-nav-num">{visited[i] && i !== index ? "✓" : i + 1}</span>
              <span class="guide-nav-title"><span aria-hidden="true">{item.icon}</span> {item.title}</span>
            </button>
          {/each}
        </nav>

        <article class="guide-content" aria-live="polite">
          <p class="guide-kicker">Шаг {index + 1} из {total}</p>
          <h3><span aria-hidden="true">{step.icon}</span> {step.title}</h3>
          <p class="guide-lead">{step.lead}</p>

          {#if step.where}<p class="guide-where"><span>Где это найти</span><b>{step.where}</b></p>{/if}

          <h4>Как это сделать</h4>
          <ol class="guide-steps">
            {#each step.steps as line}<li>{line}</li>{/each}
          </ol>

          {#if step.tips?.length}
            <div class="guide-callout guide-tips">
              <h4>💡 Полезно знать</h4>
              <ul>{#each step.tips as tip}<li>{tip}</li>{/each}</ul>
            </div>
          {/if}

          {#if step.warning}
            <div class="guide-callout guide-warning"><h4>⚠️ Частая ошибка</h4><p>{step.warning}</p></div>
          {/if}

          {#if isLast}
            <div class="guide-callout guide-checklist">
              <h4>✅ {guide.checklistTitle}</h4>
              <ul>{#each guide.checklist as item}<li><span aria-hidden="true">☐</span> {item}</li>{/each}</ul>
            </div>
          {/if}
        </article>
      </div>

      <footer class="guide-footer">
        <span class="guide-hint">Листайте клавишами ← →, закрыть — Esc</span>
        <div class="guide-buttons">
          <button type="button" class="btn" onclick={() => go(index - 1)} disabled={index === 0}>← Назад</button>
          {#if isLast}
            <button type="button" class="btn btn--primary primary" onclick={close}>Понятно, закрыть</button>
          {:else}
            <button type="button" class="btn btn--primary primary" onclick={() => go(index + 1)}>Далее →</button>
          {/if}
        </div>
      </footer>
    </section>
  </div>
{/if}

<style>
  .guide-backdrop{position:fixed;inset:0;z-index:20000;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(10,14,22,.6);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px)}
  .guide-dialog{display:flex;flex-direction:column;width:min(62rem,100%);max-height:min(46rem,100%);box-sizing:border-box;overflow:hidden;border:1px solid var(--btn-border-color,rgba(0,0,0,.18));border-radius:1rem;background:var(--surface,#fff);color:var(--text-primary,#172033);box-shadow:0 28px 80px rgba(0,0,0,.45);outline:none}
  .guide-header{display:flex;align-items:flex-start;justify-content:space-between;gap:1rem;padding:1.1rem 1.3rem .8rem}
  .guide-header h2{margin:0;font-size:1.35rem}
  .guide-header p{margin:.25rem 0 0;opacity:.75;font-size:.95rem}
  .guide-close{flex:none;width:2.2rem;height:2.2rem;border:1px solid var(--btn-border-color,rgba(0,0,0,.2));border-radius:50%;background:transparent;color:inherit;font-size:1rem;cursor:pointer}
  .guide-close:hover{background:color-mix(in srgb,var(--primary,#2563eb) 14%,transparent)}
  .guide-progress{height:.28rem;background:color-mix(in srgb,var(--primary,#2563eb) 14%,transparent)}
  .guide-progress-fill{height:100%;background:var(--primary,#2563eb);transition:width .25s ease}
  .guide-body{display:grid;grid-template-columns:15.5rem 1fr;min-height:0;flex:1}
  .guide-nav{display:flex;flex-direction:column;gap:.25rem;padding:.8rem;overflow-y:auto;border-right:1px solid var(--btn-border-color,rgba(0,0,0,.12));background:color-mix(in srgb,var(--primary,#2563eb) 4%,transparent)}
  .guide-nav-item{display:flex;align-items:center;gap:.6rem;width:100%;padding:.55rem .6rem;border:1px solid transparent;border-radius:.65rem;background:transparent;color:inherit;font:inherit;font-size:.92rem;text-align:left;cursor:pointer}
  .guide-nav-item:hover{background:color-mix(in srgb,var(--primary,#2563eb) 10%,transparent)}
  .guide-nav-item.active{border-color:var(--primary,#2563eb);background:color-mix(in srgb,var(--primary,#2563eb) 14%,transparent);font-weight:700}
  .guide-nav-num{flex:none;display:inline-flex;align-items:center;justify-content:center;width:1.6rem;height:1.6rem;border-radius:50%;background:color-mix(in srgb,var(--primary,#2563eb) 18%,transparent);font-size:.8rem;font-weight:800}
  .guide-nav-item.active .guide-nav-num{background:var(--primary,#2563eb);color:#fff}
  .guide-nav-item.done .guide-nav-num{background:#2f9e5b;color:#fff}
  .guide-content{min-height:0;overflow-y:auto;padding:1.1rem 1.5rem 1.3rem;line-height:1.5}
  .guide-kicker{margin:0;color:var(--primary,#2563eb);font-size:.8rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase}
  .guide-content h3{margin:.25rem 0 .5rem;font-size:1.45rem}
  .guide-content h4{margin:1rem 0 .4rem;font-size:1rem}
  .guide-lead{margin:0 0 .7rem;font-size:1.02rem}
  .guide-where{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin:.2rem 0 .3rem;font-size:.9rem}
  .guide-where span{padding:.15rem .5rem;border-radius:999px;background:color-mix(in srgb,var(--primary,#2563eb) 14%,transparent);font-size:.75rem;font-weight:800;text-transform:uppercase;letter-spacing:.04em}
  .guide-steps{margin:0;padding-left:1.4rem}
  .guide-steps li{margin:.3rem 0;padding-left:.2rem}
  .guide-steps li::marker{color:var(--primary,#2563eb);font-weight:800}
  .guide-callout{margin-top:1rem;padding:.7rem .9rem;border-radius:.75rem;border:1px solid transparent}
  .guide-callout h4{margin:0 0 .35rem}
  .guide-callout ul{margin:0;padding-left:1.2rem}
  .guide-callout li{margin:.25rem 0}
  .guide-callout p{margin:0}
  .guide-tips{background:color-mix(in srgb,#2f9e5b 12%,transparent);border-color:color-mix(in srgb,#2f9e5b 32%,transparent)}
  .guide-warning{background:color-mix(in srgb,#e0902b 14%,transparent);border-color:color-mix(in srgb,#e0902b 38%,transparent)}
  .guide-checklist{background:color-mix(in srgb,var(--primary,#2563eb) 9%,transparent);border-color:color-mix(in srgb,var(--primary,#2563eb) 28%,transparent)}
  .guide-checklist ul{list-style:none;padding-left:0}
  .guide-footer{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.75rem 1.3rem;border-top:1px solid var(--btn-border-color,rgba(0,0,0,.12))}
  .guide-hint{font-size:.8rem;opacity:.6}
  .guide-buttons{display:flex;gap:.6rem}
  @media (max-width:760px){
    .guide-body{grid-template-columns:1fr}
    .guide-nav{flex-direction:row;overflow-x:auto;overflow-y:hidden;border-right:0;border-bottom:1px solid var(--btn-border-color,rgba(0,0,0,.12))}
    .guide-nav-item{width:auto;flex:none}
    .guide-nav-title{display:none}
    .guide-nav-item.active .guide-nav-title{display:inline}
    .guide-hint{display:none}
    .guide-footer{justify-content:flex-end}
  }
  @media (max-height:640px){
    .guide-header{padding:.7rem 1rem .5rem}
    .guide-content{padding:.8rem 1rem 1rem}
    .guide-content h3{font-size:1.2rem}
  }
</style>
