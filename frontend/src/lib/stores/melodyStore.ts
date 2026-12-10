import { writable } from "svelte/store";
import { createMelodyDefaults, type MelodyPack } from "$lib/utils/melodyFormat";
import { createPackDefaults, type MelodyPackV2 } from "$lib/utils/melodyPackV2";

/** The pack that is being edited. It stays in memory while the program is open, so leaving the editor loses nothing. */
export const melodyPack = writable<MelodyPack>(createMelodyDefaults());

/** v1.15: the pack with rounds (туры) that is being edited in the new editor. */
export const melodyPackV2 = writable<MelodyPackV2>(createPackDefaults());
