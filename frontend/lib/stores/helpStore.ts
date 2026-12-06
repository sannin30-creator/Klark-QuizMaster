import { writable } from "svelte/store";

export const activeHelp = writable<string | null>(null);
let closeTimer: ReturnType<typeof setTimeout> | null = null;

export function showHelp(id: string) {
  if (closeTimer !== null) clearTimeout(closeTimer);
  activeHelp.set(id);
  closeTimer = setTimeout(() => {
    activeHelp.set(null);
    closeTimer = null;
  }, 3000);
}

export function closeHelp() {
  if (closeTimer !== null) clearTimeout(closeTimer);
  closeTimer = null;
  activeHelp.set(null);
}

export function toggleHelp(id: string) {
  let current: string | null = null;
  activeHelp.subscribe((value) => (current = value))();
  if (current === id) {
    if (closeTimer !== null) clearTimeout(closeTimer);
    closeTimer = null;
    activeHelp.set(null);
  } else {
    showHelp(id);
  }
}
