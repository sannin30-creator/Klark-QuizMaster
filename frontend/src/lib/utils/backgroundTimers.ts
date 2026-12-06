/**
 * Background-safe timers.
 *
 * Browsers (and WebView2) throttle setTimeout/setInterval in windows that are
 * hidden, minimised or completely covered by another window: first to 1 Hz and,
 * after a few minutes, to roughly once per minute. During a quiz the operator
 * window is very often covered by the projector window, so game timers, projector
 * snapshots and heartbeats could stall and the projector appeared to "fall off".
 *
 * Timers that live in a dedicated Web Worker are not throttled this way. This
 * module replaces window.setTimeout/setInterval with worker-backed versions for
 * delays of MIN_WORKER_DELAY_MS and above. The callbacks still run on the main
 * thread, so application code does not change. Very short delays (setTimeout 0,
 * animation helpers) stay native, string handlers stay native, and if the worker
 * cannot be created or fails, everything falls back to the native timers.
 */

type TimerEntry = {
  handler: (...args: unknown[]) => void;
  args: unknown[];
  delay: number;
  repeat: boolean;
  /** Time of the last run, used to drop bursts of queued interval ticks. */
  last: number;
  /** Native handle, set only when the entry runs on a native timer (fallback). */
  native: number | null;
};

const MIN_WORKER_DELAY_MS = 20;
// Worker timer ids start far above the ids handed out by native timers, so
// clearTimeout/clearInterval can tell the two kinds apart.
const ID_BASE = 1_000_000_000;

const WORKER_SOURCE = `
const handles = new Map();
self.onmessage = (event) => {
  const message = event.data;
  if (!message) return;
  if (message.cmd === "start") {
    const id = message.id;
    const previous = handles.get(id);
    if (previous !== undefined) { clearInterval(previous); clearTimeout(previous); }
    if (message.repeat) {
      handles.set(id, setInterval(() => self.postMessage(id), message.delay));
    } else {
      handles.set(id, setTimeout(() => { handles.delete(id); self.postMessage(id); }, message.delay));
    }
  } else if (message.cmd === "stop") {
    const handle = handles.get(message.id);
    if (handle !== undefined) { clearInterval(handle); clearTimeout(handle); handles.delete(message.id); }
  }
};
`;

export function installBackgroundSafeTimers(): boolean {
  if (typeof window === "undefined" || typeof Worker === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return false;
  }
  const host = window as Window & { __klarkBackgroundTimers?: boolean };
  if (host.__klarkBackgroundTimers) return true;

  const nativeSetTimeout = window.setTimeout.bind(window);
  const nativeSetInterval = window.setInterval.bind(window);
  const nativeClearTimeout = window.clearTimeout.bind(window);
  const nativeClearInterval = window.clearInterval.bind(window);

  let worker: Worker;
  try {
    worker = new Worker(URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" })));
  } catch {
    return false;
  }

  const entries = new Map<number, TimerEntry>();
  let nextId = ID_BASE;
  let workerFailed = false;

  const runNative = (id: number, entry: TimerEntry) => {
    if (entry.repeat) {
      entry.native = nativeSetInterval(() => entry.handler(...entry.args), entry.delay);
    } else {
      entry.native = nativeSetTimeout(() => {
        entries.delete(id);
        entry.handler(...entry.args);
      }, entry.delay);
    }
  };

  worker.onmessage = (event: MessageEvent<number>) => {
    const id = event.data;
    const entry = entries.get(id);
    if (!entry || entry.native !== null) return;
    if (entry.repeat) {
      // A busy main thread can queue several ticks. Native intervals never
      // pile up, so drop ticks that arrive in a burst right after a run.
      const now = performance.now();
      if (now - entry.last < entry.delay * 0.5) return;
      entry.last = now;
    } else {
      entries.delete(id);
    }
    entry.handler(...entry.args);
  };

  worker.onerror = () => {
    if (workerFailed) return;
    workerFailed = true;
    // Never leave a pending game timer hanging: continue it on native timers.
    for (const [id, entry] of entries) {
      if (entry.native === null) runNative(id, entry);
    }
  };

  const schedule = (repeat: boolean) =>
    (handler: TimerHandler, timeout?: number, ...args: unknown[]): number => {
      const delay = Math.max(0, Number(timeout) || 0);
      if (typeof handler !== "function" || delay < MIN_WORKER_DELAY_MS || workerFailed) {
        return repeat ? nativeSetInterval(handler, timeout, ...args) : nativeSetTimeout(handler, timeout, ...args);
      }
      const id = ++nextId;
      const entry: TimerEntry = {
        handler: handler as (...callArgs: unknown[]) => void,
        args,
        delay,
        repeat,
        last: performance.now(),
        native: null
      };
      entries.set(id, entry);
      try {
        worker.postMessage({ cmd: "start", id, delay, repeat });
      } catch {
        runNative(id, entry);
      }
      return id;
    };

  const clear = (nativeClear: (id?: number) => void) =>
    (id?: number): void => {
      if (typeof id === "number" && id > ID_BASE) {
        const entry = entries.get(id);
        if (!entry) return;
        entries.delete(id);
        if (entry.native !== null) {
          nativeClear(entry.native);
        } else {
          try { worker.postMessage({ cmd: "stop", id }); } catch { /* worker already gone */ }
        }
        return;
      }
      nativeClear(id);
    };

  window.setTimeout = schedule(false) as unknown as typeof window.setTimeout;
  window.setInterval = schedule(true) as unknown as typeof window.setInterval;
  window.clearTimeout = clear(nativeClearTimeout) as unknown as typeof window.clearTimeout;
  window.clearInterval = clear(nativeClearInterval) as unknown as typeof window.clearInterval;
  host.__klarkBackgroundTimers = true;
  return true;
}
