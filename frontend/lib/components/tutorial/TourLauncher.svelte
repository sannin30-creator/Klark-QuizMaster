<script lang="ts">
  import { untrack } from "svelte";
  import { confirmDialog } from "$stores/dialogStore.svelte.ts";
  import { isTourDone, isTourNew, listTours, markOffered, resetTourProgress, setOffersOff, startTour, tourState } from "$lib/tutorial/tourStore.svelte";
  import type { Tour, TourScreen } from "$lib/tutorial/types";

  // v1.15: the "Обучение" button (list of tours with what is already passed), the one-time offer of the tour of the
  // current screen and the automatic start of "Начало работы" the very first time the program is opened.
  let { screen }: { screen: TourScreen | "melody" | "other" | null } = $props();

  const tours: Tour[] = listTours();
  let offerId = $state<string | null>(null);

  const anyNew = $derived(tours.some((tour) => isTourNew(tour.id)));
  const offered = $derived(offerId ? (tours.find((tour) => tour.id === offerId) ?? null) : null);
  // The offer belongs to the screen it was made on and never covers a running tour.
  const offerVisible = $derived(!!offered && offered.screen === screen && !tourState.activeId && !tourState.chooserOpen);
  // No tours while a game is running, and the "Угадай мелодию" screens have no tours yet.
  const available = $derived(screen !== null && screen !== "other" && screen !== "melody");

  $effect(() => {
    const current = screen;
    const active = tourState.activeId;
    const offersOff = tourState.progress.offersOff;
    if (!current || current === "melody" || current === "other" || active) return;

    let timer: number | undefined;
    if (current === "kind" && isTourNew("start")) {
      // The first launch: the tour of the beginning starts by itself (it can be skipped with one click).
      timer = window.setTimeout(() => { if (!tourState.activeId) startTour("start"); }, 700);
    } else if (!offersOff) {
      const candidate = tours.find((tour) => tour.screen === current && tour.id !== "start" && isTourNew(tour.id));
      if (candidate) {
        timer = window.setTimeout(() => {
          if (tourState.activeId) return;
          untrack(() => { offerId = candidate.id; });
          markOffered(candidate.id);
        }, 900);
      }
    }
    return () => { if (timer !== undefined) window.clearTimeout(timer); };
  });

  async function choose(tour: Tour) {
    // Opening the tour moves the program to another screen: ask first when the person is in the middle of work.
    const leavingWork = screen !== null && screen !== "kind" && screen !== "home" && screen !== tour.screen;
    if (leavingWork) {
      const ok = await confirmDialog("Открыть экскурсию?", `Обучение «${tour.name}» откроет другой экран. Несохранённые настройки текущего экрана могут пропасть.`);
      if (!ok) return;
    }
    startTour(tour.id);
  }

  function toggleChooser() { tourState.chooserOpen = !tourState.chooserOpen; }

  function onWindowClick(event: MouseEvent) {
    if (!tourState.chooserOpen) return;
    const element = event.target as Element | null;
    if (element && typeof element.closest === "function" && element.closest(".tour-launcher-wrap")) return;
    tourState.chooserOpen = false;
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === "Escape" && tourState.chooserOpen) tourState.chooserOpen = false;
  }
</script>

<svelte:window onclick={onWindowClick} onkeydown={onKey} />

{#if available}
  <div class="tour-launcher-wrap">
    {#if tourState.chooserOpen}
      <section class="tour-chooser" aria-label="Выбрать экскурсию">
        <h2>🎓 Экскурсии</h2>
        <p class="tour-chooser-lead">Обучение подсвечивает настоящие кнопки и ждёт, пока вы их нажмёте.</p>
        <ul>
          {#each tours as tour (tour.id)}
            <li>
              <button type="button" class="tour-item" onclick={() => choose(tour)}>
                <span class="tour-item-head">
                  <b>{tour.name}</b>
                  {#if isTourDone(tour.id)}<span class="tour-badge tour-badge--done">✓ Пройдено</span>
                  {:else if isTourNew(tour.id)}<span class="tour-badge">Новое</span>{/if}
                </span>
                <small>{tour.summary}</small>
                <small class="tour-item-meta">{tour.steps.length} шагов</small>
              </button>
            </li>
          {/each}
        </ul>
        <button type="button" class="tour-reset" onclick={resetTourProgress} title="Забыть, что вы уже видели, и снова предлагать экскурсии на каждом экране">Начать заново</button>
      </section>
    {/if}

    {#if offerVisible && offered}
      <section class="tour-offer" role="status">
        <p class="tour-offer-title">🎓 Есть обучение: «{offered.name}»</p>
        <p class="tour-offer-text">{offered.summary}</p>
        <div class="tour-offer-actions">
          <button type="button" class="tour-offer-btn tour-offer-btn--primary" onclick={() => { const id = offered?.id; offerId = null; if (id) startTour(id); }}>Начать</button>
          <button type="button" class="tour-offer-btn" onclick={() => (offerId = null)}>Не сейчас</button>
          <button type="button" class="tour-offer-link" onclick={() => { offerId = null; setOffersOff(true); }}>Больше не предлагать</button>
        </div>
      </section>
    {/if}

    <button type="button" class="tour-launcher" data-tour="tour-launcher" onclick={toggleChooser} aria-expanded={tourState.chooserOpen} title="Интерактивное обучение: экскурсии по программе">
      <span aria-hidden="true">🎓</span><span>Обучение</span>{#if anyNew}<i class="tour-new-dot" aria-label="Есть новые экскурсии"></i>{/if}
    </button>
  </div>
{/if}

<style>
  .tour-launcher {
    position: fixed; z-index: 9999; right: 7.4rem; bottom: 0.8rem; height: 2.65rem; padding: 0 0.95rem;
    display: inline-flex; align-items: center; gap: 0.4rem; box-sizing: border-box;
    border: 1px solid var(--btn-border-color); border-radius: 999px; background: var(--surface); color: var(--text-primary);
    font: inherit; font-size: 0.85rem; font-weight: 700; cursor: pointer;
  }
  .tour-launcher:hover { border-color: var(--primary); }
  .tour-new-dot { width: 0.55rem; height: 0.55rem; border-radius: 50%; background: var(--primary); }

  .tour-chooser, .tour-offer {
    position: fixed; z-index: 10000; right: 0.8rem; box-sizing: border-box; width: min(24rem, calc(100vw - 1.6rem));
    border: 1px solid var(--btn-border-color); border-radius: 0.9rem; background: var(--surface); color: var(--text-primary);
    box-shadow: 0 14px 44px rgba(0, 0, 0, 0.4);
  }
  .tour-chooser { bottom: 4.4rem; max-height: calc(100vh - 6rem); overflow-y: auto; padding: 0.9rem; }
  .tour-chooser h2 { margin: 0; font-size: 1.1rem; }
  .tour-chooser-lead { margin: 0.25rem 0 0.7rem; font-size: 0.82rem; opacity: 0.72; }
  .tour-chooser ul { margin: 0; padding: 0; list-style: none; display: grid; gap: 0.45rem; }
  .tour-item {
    display: grid; gap: 0.2rem; width: 100%; padding: 0.6rem 0.75rem; text-align: left; box-sizing: border-box;
    border: 1px solid var(--btn-border-color); border-radius: 0.65rem; background: transparent; color: inherit; font: inherit; cursor: pointer;
  }
  .tour-item:hover { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 8%, transparent); }
  .tour-item-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
  .tour-item small { opacity: 0.72; line-height: 1.35; }
  .tour-item-meta { font-size: 0.72rem; opacity: 0.55 !important; }
  .tour-badge { padding: 0.1rem 0.45rem; border-radius: 999px; background: var(--primary); color: #fff; font-size: 0.68rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; }
  .tour-badge--done { background: #2f9e5b; }
  .tour-reset { margin-top: 0.7rem; padding: 0.3rem 0; border: 0; background: transparent; color: inherit; font: inherit; font-size: 0.8rem; opacity: 0.7; text-decoration: underline; cursor: pointer; }

  .tour-offer { bottom: 4.4rem; padding: 0.85rem 0.95rem; }
  .tour-offer-title { margin: 0; font-weight: 800; }
  .tour-offer-text { margin: 0.3rem 0 0.7rem; font-size: 0.85rem; opacity: 0.78; line-height: 1.4; }
  .tour-offer-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
  .tour-offer-btn { padding: 0.45rem 0.8rem; border: 1px solid var(--btn-border-color); border-radius: 0.5rem; background: transparent; color: inherit; font: inherit; font-size: 0.85rem; font-weight: 700; cursor: pointer; }
  .tour-offer-btn--primary { border-color: var(--primary); background: var(--primary); color: #fff; }
  .tour-offer-link { margin-left: auto; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; font-size: 0.75rem; opacity: 0.6; text-decoration: underline; cursor: pointer; }
</style>
