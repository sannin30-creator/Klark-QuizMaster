import { writable } from "svelte/store";
import { createMelodyDefaults, type MelodyPack } from "$lib/utils/melodyFormat";

/** The pack that is being edited. It stays in memory while the program is open, so leaving the editor loses nothing. */
export const melodyPack = writable<MelodyPack>(createMelodyDefaults());
