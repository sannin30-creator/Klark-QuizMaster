import { writable, get } from "svelte/store";

/**
 * Progress of a long operation that blocks the screen, for example loading a game pack (.quizler).
 * The overlay (LoadProgress.svelte) shows it, so the operator can see that the program works and has not frozen.
 */
export interface LoadProgressState {
  title: string;
  /** 0..1 */
  value: number;
  /** What is happening right now. */
  label: string;
  /** Optional hint such as "3 of 12 files". */
  detail?: string;
  startedAt: number;
}

export const loadProgress = writable<LoadProgressState | null>(null);

export function progressStart(title: string, label = "Подготовка…") {
  loadProgress.set({ title, value: 0, label, startedAt: Date.now() });
}

/** Moves the bar forward (never back) and lets the browser paint before the next heavy step. */
export async function progressSet(value: number, label?: string, detail?: string): Promise<void> {
  loadProgress.update((state) => state ? { ...state, value: Math.max(state.value, Math.min(1, value)), label: label ?? state.label, detail } : state);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export function progressDone() {
  if (get(loadProgress)) loadProgress.update((state) => state ? { ...state, value: 1, label: "Готово" } : state);
  setTimeout(() => loadProgress.set(null), 250);
}
