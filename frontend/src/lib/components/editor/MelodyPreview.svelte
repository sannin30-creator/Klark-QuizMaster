<script lang="ts">
  // Test run of one question from the editor: the real engine and the real projector screen, without teams and points
  import { onDestroy, onMount } from "svelte";
  import MelodyProjector from "$lib/pages/MelodyProjector.svelte";
  import { MelodyRoundsEngine } from "$lib/utils/melodyRounds";
  import { buildProjectorState, type MelodyProjectorState } from "$lib/utils/melodyProjector";
  import { melodyTourThemes, tourThemeId } from "$lib/utils/melodyTourThemes";
  import { builtInThemes, normalizeTheme, prepareThemeForGame, readSavedThemes, type VisualTheme } from "$lib/visualTheme";
  import { reverseAudioBlob } from "$lib/utils/melodyReverse";
  import { loudnessGain } from "$lib/utils/loudness";
  import { melodyPackV2 } from "$stores/melodyStore";
  import { mediaStore } from "$stores/mediaStore";

  let { itemId, onClose }: { itemId: string; onClose: () => void } = $props();
  type Stage = "ready" | "playing" | "reveal";
  let stage = $state<Stage>("ready");
  let view = $state.raw<MelodyProjectorState | null>(null);
  let theme = $state.raw<VisualTheme | null>(null);
  let engine: MelodyRoundsEngine | null = null;
  let audio: HTMLAudioElement | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let urls: string[] = [];
  let run = 0;

  const urlOf = (uuid?: string | null) => {
    const media = uuid ? $mediaStore.find((entry) => entry.uuid === uuid) : null;
    if (!media) return null;
    const url = URL.createObjectURL(media.blob);
    urls.push(url);
    return url;
  };
  function clear() {
    run++;
    if (timer) clearInterval(timer);
    audio?.pause();
    audio = null;
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls = [];
  }
  function refresh() {
    if (!engine) return;
    const state = engine.snapshot();
    view = buildProjectorState(state, $melodyPackV2.name, urlOf(state.song?.cover), { introImage: null, revealImage: urlOf(state.extra?.revealImage), question: stage === "reveal" ? null : urlOf(state.extra?.questionImage), video: null });
  }
  async function show(next: Stage) {
    clear();
    const token = run;
    stage = next;
    const pack = $state.snapshot($melodyPackV2) as typeof $melodyPackV2;
    const rounds = pack.rounds.flatMap((round) => round.groups.flatMap((group) => group.items.filter((item) => item.id === itemId).map((item) => ({ ...round, intro_text: "", intro_image: null, groups: [{ ...group, items: [item] }] }))));
    engine = new MelodyRoundsEngine({ ...pack, rounds }, [{ id: "a", name: "Команда" }]);
    engine.start();
    for (let i = 0; i < 4 && ["intro", "rules", "turn"].includes(engine.snapshot().phase); i++) engine.proceed();
    if (engine.snapshot().phase === "board") engine.pickCell(itemId);
    if (next !== "ready") engine.play();
    if (engine.snapshot().phase === "bets") engine.placeBets({ a: Number(rounds[0]?.settings.max_notes) || 7 });
    if (next === "reveal") { engine.buzz("a"); engine.judge(true); if (engine.snapshot().phase !== "reveal") engine.skip(); }
    const state = engine.snapshot();
    const wanted = state.extra?.themeId || tourThemeId(state.extra?.mechanic);
    const chosen = [...builtInThemes(), ...melodyTourThemes(), ...readSavedThemes()].find((entry) => entry.id === wanted);
    try { theme = chosen ? normalizeTheme(await prepareThemeForGame(chosen)) : null; } catch { theme = null; }
    if (token !== run) return;
    refresh();
    const reveal = next === "reveal" ? state.extra?.revealAudio : null;
    let media = $mediaStore.find((entry) => entry.uuid === (reveal ?? state.song?.audio));
    if (next === "ready" || !media) return;
    let blob: Blob = media.blob;
    if (next === "playing" && state.extra?.mechanic === "reverse") blob = await reverseAudioBlob(blob);
    const gain = await loudnessGain(blob);
    if (token !== run) return;
    const url = URL.createObjectURL(blob);
    urls.push(url);
    const player = (audio = new Audio(url));
    let volume = 1;
    try { volume = Number(localStorage.getItem("klark-quizmaster-game-volume") ?? 1); } catch { /* no storage */ }
    player.volume = Math.max(0, Math.min(1, volume * gain));
    player.onloadedmetadata = () => {
      player.currentTime = reveal ? (state.extra?.revealStart ?? 0) : next === "playing" ? (state.song?.start_seconds ?? 0) : 0;
      if (next !== "playing") return;
      engine?.setGuessTime(player.duration);
      timer = setInterval(() => { const ended = engine?.tick(0.25); if (ended) { player.pause(); if (timer) clearInterval(timer); } refresh(); }, 250);
    };
    void player.play().catch(() => {});
  }
  onMount(() => void show("ready"));
  onDestroy(clear);
</script>

<svelte:window onkeydown={(event) => event.key === "Escape" && onClose()} />
<div class="preview">
  <div class="screen"><MelodyProjector preview={{ state: view, theme }} /></div>
  <div class="bar-row">
    <button class="btn" class:btn--primary={stage === "ready"} type="button" onclick={() => show("ready")}>1. Вопрос</button>
    <button class="btn" class:btn--primary={stage === "playing"} type="button" onclick={() => show("playing")}>2. Играет</button>
    <button class="btn" class:btn--primary={stage === "reveal"} type="button" onclick={() => show("reveal")}>3. Ответ</button>
    <button class="btn" type="button" onclick={onClose}>✕ Закрыть (Esc)</button>
  </div>
</div>

<style>
  .preview { position: fixed; inset: 0; z-index: 10003; display: flex; flex-direction: column; background: var(--app-background); }
  .screen { flex: 1; min-height: 0; overflow: hidden; }
  .bar-row { display: flex; justify-content: center; gap: 0.6rem; flex-wrap: wrap; padding: 0.6rem; }
</style>
