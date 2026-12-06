import { writable } from "svelte/store";

/** The game family chosen on the first slide. null = not chosen yet (the choice slide is shown). */
export type GameKind = "quiz" | "melody";
export const gameKind = writable<GameKind | null>(null);
