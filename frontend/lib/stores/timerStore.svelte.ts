export interface TimerStore {
  /** Get the remaining time in milliseconds. */
  readonly current: number;
  /** Start a timer with a new duration. */
  start(duration: number): void;
  /** Reset the timer and cancel any pending tick. */
  reset(): void;
}

/**
 * A monotonic-clock timer for the operator UI and projector synchronization.
 *
 * The displayed timer only needs tens-of-milliseconds precision. Updating a
 * Svelte $state value on every animation frame caused the entire reactive chain
 * (including projector snapshots) to run up to 60 times per second. We now
 * publish at 20 Hz while still calculating elapsed time from performance.now(),
 * so timer accuracy does not depend on callback scheduling or machine speed.
 */
export function createTimerStore(): TimerStore {
  let publishedTimeMs = $state(0);
  let remainingMs = 0;
  let lastUpdateTime = 0;
  let timerHandle: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;

  function stopScheduledTick() {
    if (timerHandle !== null) clearTimeout(timerHandle);
    timerHandle = null;
  }

  function scheduleTick(currentGeneration: number) {
    timerHandle = setTimeout(() => tick(currentGeneration), 50);
  }

  function tick(currentGeneration: number) {
    timerHandle = null;
    if (currentGeneration !== generation || remainingMs <= 0) return;

    const now = performance.now();
    remainingMs = Math.max(0, remainingMs - (now - lastUpdateTime));
    lastUpdateTime = now;
    publishedTimeMs = remainingMs;

    if (remainingMs > 0) scheduleTick(currentGeneration);
  }

  function start(duration: number) {
    generation += 1;
    stopScheduledTick();
    remainingMs = Math.max(0, Number.isFinite(duration) ? duration : 0);
    publishedTimeMs = remainingMs;
    lastUpdateTime = performance.now();
    if (remainingMs > 0) scheduleTick(generation);
  }

  function reset() {
    generation += 1;
    stopScheduledTick();
    remainingMs = 0;
    publishedTimeMs = 0;
    lastUpdateTime = performance.now();
  }

  return {
    get current() {
      return publishedTimeMs;
    },
    start,
    reset
  };
}
