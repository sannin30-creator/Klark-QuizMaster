import type { Tour, TourProgress, TourScreen } from "./types";
import { getTour, tours } from "./tours";

const STORAGE_KEY = "klark-quizmaster-tours-v1";

function emptyProgress(): TourProgress {
  return { done: {}, offered: {}, offersOff: false };
}

function loadProgress(): TourProgress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyProgress();
    const parsed = JSON.parse(raw);
    return {
      done: parsed && typeof parsed.done === "object" && parsed.done ? parsed.done : {},
      offered: parsed && typeof parsed.offered === "object" && parsed.offered ? parsed.offered : {},
      offersOff: !!parsed?.offersOff
    };
  } catch {
    return emptyProgress();
  }
}

function saveProgress() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ done: tourState.progress.done, offered: tourState.progress.offered, offersOff: tourState.progress.offersOff }));
  } catch { /* progress is only a convenience */ }
}

/** Reactive state of the tour. Fields are changed in place (an exported $state object can not be re-assigned). */
export const tourState = $state<{ activeId: string | null; index: number; progress: TourProgress; chooserOpen: boolean }>({
  activeId: null,
  index: 0,
  progress: loadProgress(),
  chooserOpen: false
});

let navigator: ((screen: TourScreen) => void) | null = null;

/** App.svelte registers the function that really opens a screen (home, create, teams, ...). */
export function registerTourNavigator(fn: ((screen: TourScreen) => void) | null) {
  navigator = fn;
}

export function navigateToTourScreen(screen: TourScreen) {
  navigator?.(screen);
}

export function activeTour(): Tour | null {
  return tourState.activeId ? getTour(tourState.activeId) : null;
}

export function isTourDone(id: string): boolean {
  return !!tourState.progress.done[id];
}

export function isTourNew(id: string): boolean {
  return !tourState.progress.done[id] && !tourState.progress.offered[id];
}

export function markOffered(id: string) {
  tourState.progress.offered[id] = true;
  saveProgress();
}

export function setOffersOff(value: boolean) {
  tourState.progress.offersOff = value;
  saveProgress();
}

/** Starts a tour from its first step. The program opens the screen of the tour itself. */
export function startTour(id: string, index = 0) {
  const tour = getTour(id);
  if (!tour) return;
  tourState.chooserOpen = false;
  tourState.progress.offered[id] = true;
  saveProgress();
  navigateToTourScreen(tour.steps[index]?.screen ?? tour.screen);
  tourState.activeId = id;
  tourState.index = Math.max(0, Math.min(index, tour.steps.length - 1));
}

export function nextStep() {
  const tour = activeTour();
  if (!tour) return;
  if (tourState.index >= tour.steps.length - 1) { finishTour(); return; }
  tourState.index += 1;
}

export function prevStep() {
  if (tourState.index > 0) tourState.index -= 1;
}

/** Closes the tour without marking it as passed. */
export function skipTour() {
  tourState.activeId = null;
  tourState.index = 0;
}

/** The last step: marks the tour as passed and, when `chain` is set, starts the tour that follows it. */
export function finishTour(chain = false) {
  const tour = activeTour();
  if (!tour) return;
  tourState.progress.done[tour.id] = true;
  saveProgress();
  const followUp = chain && tour.next ? tour.next : null;
  tourState.activeId = null;
  tourState.index = 0;
  if (followUp) startTour(followUp);
}

/** "Начать заново": forget what was seen, offer the tours again. */
export function resetTourProgress() {
  tourState.progress.done = {};
  tourState.progress.offered = {};
  tourState.progress.offersOff = false;
  saveProgress();
}

export function listTours(): Tour[] {
  return tours;
}
