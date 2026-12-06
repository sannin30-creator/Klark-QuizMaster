<script lang="ts">
  import { untrack } from "svelte";
  import { currentDialog } from "$stores/dialogStore.svelte.ts";
  import { activeTour, finishTour, navigateToTourScreen, nextStep, prevStep, skipTour, tourState } from "$lib/tutorial/tourStore.svelte";
  import { getTour } from "$lib/tutorial/tours";
  import { SCREEN_NAMES, type TourScreen, type TourStep } from "$lib/tutorial/types";

  // v1.15: interactive tour. The overlay dims the program, leaves a hole around the real element of the current step, shows a card
  // next to it and, for steps with `wait`, continues by itself when the person really does the action.
  let { screen }: { screen: TourScreen | "melody" | "other" | null } = $props();

  type Box = { x: number; y: number; w: number; h: number };
  const HOLE_PAD = 6;
  const CARD_MARGIN = 12;
  const CARD_GAP = 14;
  const WAIT_GRACE_MS = 450;

  const tour = $derived(activeTour());
  const step = $derived(tour ? (tour.steps[tourState.index] ?? null) : null);
  const total = $derived(tour ? tour.steps.length : 0);
  const isLast = $derived(!!tour && tourState.index === total - 1);
  const nextTourName = $derived(tour?.next ? (getTour(tour.next)?.name ?? "") : "");
  const onScreen = $derived(!!step && step.screen === screen);
  // The windows of errors and confirmations of the program lie below this layer, so the tour steps aside while one is open.
  const dialogOpen = $derived(!!currentDialog.value);
  const showing = $derived(!!step && onScreen && !dialogOpen);
  const stepKey = $derived(tour && step ? `${tour.id}:${tourState.index}:${step.id}` : "");
  const interactive = $derived(!!step && (!!step.wait || !!step.interactive));

  let box = $state<Box | null>(null);
  let vw = $state(1280);
  let vh = $state(720);
  let cardW = $state(368);
  let cardH = $state(240);

  // Plain variables (they are not drawn): the last measured box, when the step began, which step already moved on.
  let lastBoxKey = "";
  let enteredAt = 0;
  let scrolledFor = "";
  let advancedFor = "";

  const hole = $derived.by((): Box | null => {
    if (!box || !step || step.passive) return null;
    const x = Math.max(0, box.x - HOLE_PAD);
    const y = Math.max(0, box.y - HOLE_PAD);
    const right = Math.min(vw, box.x + box.w + HOLE_PAD);
    const bottom = Math.min(vh, box.y + box.h + HOLE_PAD);
    return { x, y, w: Math.max(0, right - x), h: Math.max(0, bottom - y) };
  });

  const cardPos = $derived.by((): { x: number; y: number } => {
    if (!step) return { x: 0, y: 0 };
    const clampX = (x: number) => Math.min(Math.max(CARD_MARGIN, x), Math.max(CARD_MARGIN, vw - cardW - CARD_MARGIN));
    const clampY = (y: number) => Math.min(Math.max(CARD_MARGIN, y), Math.max(CARD_MARGIN, vh - cardH - CARD_MARGIN));
    if (step.passive) return { x: clampX(vw - cardW - CARD_MARGIN), y: clampY(vh - cardH - 76) };
    if (!hole) return { x: clampX((vw - cardW) / 2), y: clampY((vh - cardH) / 2) };

    const h = hole;
    const options = {
      bottom: { x: clampX(h.x + h.w / 2 - cardW / 2), y: h.y + h.h + CARD_GAP },
      top: { x: clampX(h.x + h.w / 2 - cardW / 2), y: h.y - cardH - CARD_GAP },
      right: { x: h.x + h.w + CARD_GAP, y: clampY(h.y + h.h / 2 - cardH / 2) },
      left: { x: h.x - cardW - CARD_GAP, y: clampY(h.y + h.h / 2 - cardH / 2) }
    };
    const fits = (o: { x: number; y: number }) =>
      o.x >= CARD_MARGIN && o.y >= CARD_MARGIN && o.x + cardW <= vw - CARD_MARGIN && o.y + cardH <= vh - CARD_MARGIN;
    const preferred = step.placement && step.placement !== "auto" ? step.placement : "bottom";
    const order = [preferred, ...(["bottom", "right", "top", "left"] as const).filter((p) => p !== preferred)] as Array<keyof typeof options>;
    for (const side of order) if (fits(options[side])) return options[side];

    // Nothing fits next to the element (it is very large): the side with the most free room, the card is kept inside the screen.
    const room = { bottom: vh - (h.y + h.h), top: h.y, right: vw - (h.x + h.w), left: h.x };
    const best = (Object.keys(room) as Array<keyof typeof room>).sort((a, b) => room[b] - room[a])[0];
    return { x: clampX(options[best].x), y: clampY(options[best].y) };
  });

  function isVisible(element: Element): boolean {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = getComputedStyle(element);
    return style.visibility !== "hidden" && style.display !== "none";
  }

  /** The first visible element with this tour id (the same id may sit on several rows; hidden ones are ignored). */
  function findTarget(id: string): HTMLElement | null {
    const nodes = document.querySelectorAll(`[data-tour="${id}"]`);
    for (const node of nodes) if (isVisible(node)) return node as HTMLElement;
    return null;
  }

  function checkWait(current: TourStep, key: string) {
    const wait = current.wait;
    if (!wait || advancedFor === key) return;
    // A short pause so the person sees the step even when its condition is already true.
    if (Date.now() - enteredAt < WAIT_GRACE_MS) return;
    let done = false;
    try {
      if (wait.kind === "appear") done = !!findTarget(wait.target);
      else if (wait.kind === "disappear") done = !findTarget(wait.target);
      else if (wait.kind === "until") done = !!wait.test();
    } catch {
      done = false;
    }
    if (done) { advancedFor = key; nextStep(); }
  }

  function measure(current: TourStep, key: string) {
    if (current.target && !current.passive) {
      const element = findTarget(current.target);
      if (element) {
        const rect = element.getBoundingClientRect();
        if (scrolledFor !== key) {
          scrolledFor = key;
          if (rect.top < 0 || rect.bottom > window.innerHeight || rect.left < 0 || rect.right > window.innerWidth) {
            try { element.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" }); } catch { /* old WebView */ }
          }
        }
        const boxKey = `${Math.round(rect.left)}|${Math.round(rect.top)}|${Math.round(rect.width)}|${Math.round(rect.height)}`;
        if (boxKey !== lastBoxKey) {
          lastBoxKey = boxKey;
          box = { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
        }
      } else if (box) {
        // The element is gone (for example a window was closed): the card falls back to the center until it appears again.
        lastBoxKey = "";
        box = null;
      }
    }
    checkWait(current, key);
  }

  // Measuring and waiting for the action of the current step.
  $effect(() => {
    if (!showing || !step) {
      untrack(() => { box = null; lastBoxKey = ""; });
      return;
    }
    const current = step;
    const key = stepKey;
    untrack(() => { box = null; lastBoxKey = ""; enteredAt = Date.now(); scrolledFor = ""; });
    const tick = () => untrack(() => measure(current, key));
    tick();
    const timer = window.setInterval(tick, 120);
    window.addEventListener("resize", tick);
    window.addEventListener("scroll", tick, true);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("resize", tick);
      window.removeEventListener("scroll", tick, true);
    };
  });

  // "Ваш ход": the person clicks the highlighted element. The program handles the click first, then the tour moves on.
  $effect(() => {
    if (!showing || !step) return;
    const wait = step.wait;
    if (!wait || wait.kind !== "click") return;
    const targetId = wait.target ?? step.target;
    if (!targetId) return;
    const key = stepKey;
    const onClick = (event: MouseEvent) => {
      const element = event.target as Element | null;
      if (!element || typeof element.closest !== "function") return;
      if (!element.closest(`[data-tour="${targetId}"]`)) return;
      window.setTimeout(() => {
        if (stepKey === key && advancedFor !== key) { advancedFor = key; nextStep(); }
      }, 80);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  });

  $effect(() => {
    if (!tourState.activeId) advancedFor = "";
  });

  function onKey(event: KeyboardEvent) {
    if (!showing || !step || event.ctrlKey || event.metaKey || event.altKey) return;
    const element = event.target as HTMLElement | null;
    const typing = !!element && (element.tagName === "INPUT" || element.tagName === "TEXTAREA" || element.tagName === "SELECT" || element.isContentEditable);
    if (typing) return;
    if (event.key === "ArrowRight" && !step.wait && !isLast) { event.preventDefault(); nextStep(); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); prevStep(); }
  }

  function primaryAction() {
    if (isLast) finishTour(true);
    else nextStep();
  }
</script>

<svelte:window bind:innerWidth={vw} bind:innerHeight={vh} onkeydown={onKey} />

{#if tour && step}
  {#if showing}
    <div class="tour-layer" class:tour-layer--passive={step.passive}>
      {#if !step.passive}
        {#if hole}
          <!-- Four plates around the hole stop clicks outside the highlighted element. The hole itself is open when the step needs it. -->
          <div class="tour-shield" style={`left:0;top:0;width:100vw;height:${hole.y}px`}></div>
          <div class="tour-shield" style={`left:0;top:${hole.y + hole.h}px;width:100vw;bottom:0`}></div>
          <div class="tour-shield" style={`left:0;top:${hole.y}px;width:${hole.x}px;height:${hole.h}px`}></div>
          <div class="tour-shield" style={`left:${hole.x + hole.w}px;top:${hole.y}px;right:0;height:${hole.h}px`}></div>
          {#if !interactive}
            <div class="tour-shield" style={`left:${hole.x}px;top:${hole.y}px;width:${hole.w}px;height:${hole.h}px`}></div>
          {/if}
          <div class="tour-hole" class:tour-hole--wait={!!step.wait} style={`left:${hole.x}px;top:${hole.y}px;width:${hole.w}px;height:${hole.h}px`}></div>
        {:else}
          <div class="tour-shield tour-shield--full"></div>
        {/if}
      {/if}

      <section
        class="tour-card"
        class:tour-card--passive={step.passive}
        role="dialog"
        aria-live="polite"
        aria-label={`Обучение: ${tour.name}`}
        bind:clientWidth={cardW}
        bind:clientHeight={cardH}
        style={`left:${cardPos.x}px;top:${cardPos.y}px`}
      >
        <p class="tour-kicker">{tour.name} · шаг {tourState.index + 1} из {total}</p>
        <h2 class="tour-title">{step.title}</h2>
        <p class="tour-body">{step.body}</p>

        {#if step.wait}
          <p class="tour-wait"><span aria-hidden="true">👆</span><span>{step.hint ?? "Ваш ход: воспользуйтесь выделенным элементом, и обучение само продолжится."}</span></p>
        {/if}

        <div class="tour-dots" aria-hidden="true">
          {#each tour.steps as _item, i}
            <span class="tour-dot" class:tour-dot--done={i < tourState.index} class:tour-dot--on={i === tourState.index}></span>
          {/each}
        </div>

        <div class="tour-actions">
          <button type="button" class="tour-link" onclick={skipTour}>{isLast ? "Закрыть" : "Пропустить обучение"}</button>
          <div class="tour-buttons">
            {#if tourState.index > 0}<button type="button" class="tour-btn" onclick={prevStep}>Назад</button>{/if}
            {#if step.wait}
              <button type="button" class="tour-btn" onclick={nextStep}>Пропустить этот шаг</button>
            {:else}
              <button type="button" class="tour-btn tour-btn--primary" onclick={primaryAction}>{isLast ? (nextTourName ? `Дальше: ${nextTourName}` : "Завершить") : "Далее"}</button>
            {/if}
          </div>
        </div>
      </section>
    </div>
  {:else if !dialogOpen && screen !== null}
    <!-- The person is on a screen that this step does not belong to (went Back, switched the game, ...). -->
    <div class="tour-pause" role="status">
      <span>🎓 Обучение «{tour.name}» ждёт экран «{SCREEN_NAMES[step.screen ?? tour.screen]}».</span>
      <button type="button" class="tour-btn tour-btn--primary" onclick={() => navigateToTourScreen(step.screen ?? tour.screen)}>Перейти</button>
      <button type="button" class="tour-btn" onclick={skipTour}>Остановить</button>
    </div>
  {/if}
{/if}

<style>
  .tour-layer { position: fixed; inset: 0; z-index: 30000; pointer-events: none; }
  .tour-shield { position: fixed; z-index: 1; pointer-events: auto; background: transparent; }
  .tour-shield--full { inset: 0; background: rgba(4, 8, 12, 0.62); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }
  .tour-hole {
    position: fixed; z-index: 2; pointer-events: none; box-sizing: border-box; border-radius: 0.7rem;
    border: 2px solid var(--primary, #f66828);
    box-shadow: 0 0 0 100vmax rgba(4, 8, 12, 0.72), 0 0 18px color-mix(in srgb, var(--primary, #f66828) 70%, transparent);
    transition: left 0.2s ease, top 0.2s ease, width 0.2s ease, height 0.2s ease;
  }
  .tour-hole--wait { animation: tour-pulse 1.6s ease-in-out infinite; }
  @keyframes tour-pulse {
    0%, 100% { box-shadow: 0 0 0 100vmax rgba(4, 8, 12, 0.72), 0 0 10px color-mix(in srgb, var(--primary, #f66828) 60%, transparent); }
    50% { box-shadow: 0 0 0 100vmax rgba(4, 8, 12, 0.72), 0 0 26px color-mix(in srgb, var(--primary, #f66828) 95%, transparent); }
  }

  .tour-card {
    position: fixed; z-index: 3; pointer-events: auto; box-sizing: border-box;
    width: min(23rem, calc(100vw - 1.5rem)); max-height: calc(100vh - 1.5rem); overflow-y: auto;
    padding: 1rem 1.1rem 0.9rem; border: 1px solid var(--primary, #f66828); border-radius: 0.8rem;
    background: var(--surface, #1c2124); color: var(--text-primary, #fff);
    box-shadow: 0 18px 60px rgba(0, 0, 0, 0.55);
    transition: left 0.22s ease, top 0.22s ease;
  }
  .tour-card--passive { border-color: var(--btn-border-color, #555); }
  .tour-kicker { margin: 0; color: var(--primary, #f66828); font-size: 0.68rem; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; }
  .tour-title { margin: 0.3rem 0 0.45rem; font-size: 1.2rem; line-height: 1.2; }
  .tour-body { margin: 0; font-size: 0.9rem; line-height: 1.5; color: var(--text-secondary, rgba(255, 255, 255, 0.78)); }
  .tour-wait {
    display: flex; gap: 0.5rem; align-items: flex-start; margin: 0.75rem 0 0; padding: 0.55rem 0.7rem;
    border: 1px solid color-mix(in srgb, var(--primary, #f66828) 55%, transparent); border-radius: 0.5rem;
    background: color-mix(in srgb, var(--primary, #f66828) 14%, transparent); font-size: 0.85rem; font-weight: 700; line-height: 1.35;
  }
  .tour-dots { display: flex; flex-wrap: wrap; gap: 0.3rem; margin: 0.85rem 0 0.7rem; }
  .tour-dot { width: 0.42rem; height: 0.42rem; border-radius: 50%; background: color-mix(in srgb, currentColor 22%, transparent); }
  .tour-dot--done { background: color-mix(in srgb, var(--primary, #f66828) 55%, transparent); }
  .tour-dot--on { background: var(--primary, #f66828); transform: scale(1.35); }
  .tour-actions { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; flex-wrap: wrap; }
  .tour-buttons { display: flex; gap: 0.45rem; flex-wrap: wrap; justify-content: flex-end; }
  .tour-link { padding: 0.4rem 0.2rem; border: 0; background: transparent; color: var(--text-secondary, rgba(255, 255, 255, 0.6)); font: inherit; font-size: 0.82rem; cursor: pointer; }
  .tour-link:hover { color: var(--text-primary, #fff); text-decoration: underline; }
  .tour-btn {
    padding: 0.5rem 0.85rem; border: 1px solid var(--btn-border-color, #555); border-radius: 0.5rem;
    background: transparent; color: var(--text-primary, #fff); font: inherit; font-size: 0.85rem; font-weight: 700; cursor: pointer;
  }
  .tour-btn:hover { border-color: var(--primary, #f66828); }
  .tour-btn--primary { border-color: var(--primary, #f66828); background: var(--primary, #f66828); color: #fff; }

  .tour-pause {
    position: fixed; z-index: 30000; left: 50%; bottom: 4.6rem; transform: translateX(-50%);
    display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0.6rem;
    max-width: calc(100vw - 1.5rem); padding: 0.65rem 0.9rem; box-sizing: border-box;
    border: 1px solid var(--primary, #f66828); border-radius: 0.8rem; background: var(--surface, #1c2124); color: var(--text-primary, #fff);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45); font-size: 0.88rem;
  }

  @media (max-width: 40rem) {
    .tour-card { padding: 0.85rem 0.9rem 0.8rem; }
    .tour-title { font-size: 1.05rem; }
  }
  @media (prefers-reduced-motion: reduce) {
    .tour-hole--wait { animation: none; }
    .tour-hole, .tour-card { transition: none; }
  }
</style>
