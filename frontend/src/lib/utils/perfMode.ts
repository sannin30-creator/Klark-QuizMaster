/**
 * Performance mode for weak computers.
 *
 *  - "auto": the light mode is switched on automatically on weak machines
 *            (4 or fewer logical processors, or 4 GB of memory or less) and in Firefox;
 *  - "lite": light mode is always on;
 *  - "full": all visual effects are always on.
 *
 * The light mode keeps every animation, theme layer, video and screen of the
 * game. It only switches off effects that are expensive for the GPU and add
 * little visually: backdrop blur behind panels and the animated glow filter.
 * The choice is stored in localStorage, so the projector windows (same origin)
 * follow the operator window, including while the game is running.
 */
export type PerfMode = "auto" | "lite" | "full";

export const PERF_MODE_KEY = "klark-quizmaster-perf-mode";
const LITE_CLASS = "perf-lite";

export function readPerfMode(): PerfMode {
  try {
    const value = localStorage.getItem(PERF_MODE_KEY);
    if (value === "auto" || value === "lite" || value === "full") return value;
  } catch { /* storage unavailable */ }
  return "auto";
}

/** Firefox draws blurred backgrounds (backdrop-filter) over video and animation much slower than Chromium. */
export function isFirefox(): boolean {
  return typeof navigator !== "undefined" && /\bFirefox\/\d+/.test(navigator.userAgent || "");
}

export function isWeakDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  // Firefox does not report deviceMemory, so a slow machine cannot be recognised there; use the light profile by
  // default (it can be switched to full effects with the button in the corner).
  if (isFirefox()) return true;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = Number(nav.hardwareConcurrency);
  const memory = Number(nav.deviceMemory);
  const fewCores = Number.isFinite(cores) && cores > 0 && cores <= 4;
  const littleMemory = Number.isFinite(memory) && memory > 0 && memory <= 4;
  return fewCores || littleMemory;
}

export function isLiteActive(mode: PerfMode = readPerfMode()): boolean {
  return mode === "lite" || (mode === "auto" && isWeakDevice());
}

export function applyPerfMode(mode: PerfMode = readPerfMode()): boolean {
  const lite = isLiteActive(mode);
  if (typeof document !== "undefined") document.documentElement.classList.toggle(LITE_CLASS, lite);
  return lite;
}

export function setPerfMode(mode: PerfMode): boolean {
  try { localStorage.setItem(PERF_MODE_KEY, mode); } catch { /* storage unavailable */ }
  return applyPerfMode(mode);
}

export function nextPerfMode(mode: PerfMode): PerfMode {
  return mode === "auto" ? "lite" : mode === "lite" ? "full" : "auto";
}

export function initPerfMode(): void {
  applyPerfMode();
  if (typeof window === "undefined") return;
  window.addEventListener("storage", (event) => {
    if (event.key === PERF_MODE_KEY) applyPerfMode();
  });
}
