<!-- v1.9: projector screen of the team game "Угадай мелодию". It only shows what the operator window sends. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { MELODY_CHANNEL, type MelodyProjectorState } from "$lib/utils/melodyProjector";
  import { installThemeFont, normalizeTheme, resolveThemeScreenKind, themeCss, themeScreen, type ThemeScreenKind, type VisualTheme } from "$lib/visualTheme";
  import { decorationMotion, screenTimelineMs } from "$lib/utils/themeMotion";

  let state = $state<MelodyProjectorState | null>(null);
  let theme = $state<VisualTheme | null>(null);
  let channel: BroadcastChannel | null = null;
  // The same background music as in the quiz menus, shown while the game has not started and at the end.
  let music: HTMLAudioElement | undefined = $state();
  let gameVolume = $state(1);

  onMount(() => {
    document.title = "Klark.QuizMaster — Проектор — Угадай мелодию";
    channel = new BroadcastChannel(MELODY_CHANNEL);
    try {
      const saved = Number(localStorage.getItem("klark-quizmaster-game-volume"));
      if (Number.isFinite(saved)) gameVolume = Math.max(0, Math.min(1, saved));
    } catch { /* storage is not available */ }
    channel.onmessage = (event) => {
      if (event.data?.type === "operator-game-volume") gameVolume = Math.max(0, Math.min(1, Number(event.data.volume) || 0));
      if (event.data?.type === "state") {
        state = event.data.state as MelodyProjectorState;
        if ("theme" in event.data) theme = event.data.theme ? normalizeTheme(event.data.theme as VisualTheme) : null;
      }
    };
    channel.postMessage({ type: "state-request" });
    return () => channel?.close();
  });

  $effect(() => { installThemeFont(theme); });

  const musicOn = $derived(!state || state.phase === "lobby" || state.phase === "finished");
  $effect(() => {
    if (!music) return;
    music.volume = Math.max(0, Math.min(1, 0.55 * gameVolume));
    if (musicOn) void music.play().catch(() => { /* the browser waits for a click in this window */ });
    else music.pause();
  });

  const screenKind = $derived<ThemeScreenKind>(
    !state ? "game-intro"
      : state.phase === "playing" || state.phase === "answering" ? "melody-play"
      : state.phase === "reveal" ? "melody-reveal"
      : state.phase === "finished" ? "final"
      : "game-intro"
  );
  const themeKind = $derived(theme ? resolveThemeScreenKind(theme, screenKind) : screenKind);
  const screen = $derived(theme ? themeScreen(theme, themeKind) : null);
  const remaining = $derived(state ? Math.max(0, Math.ceil(state.guessTime - state.elapsed)) : 0);
  const progress = $derived(state && state.guessTime > 0 ? Math.min(1, state.elapsed / state.guessTime) : 0);
  const ranking = $derived(state ? [...state.teams].sort((a, b) => b.score - a.score) : []);
  const medals = ["🥇", "🥈", "🥉"];
</script>

<main class="projector" class:theme-active={!!theme} style={themeCss(theme, themeKind)}>
  <audio bind:this={music} src="/media/Colorful-Flowers(chosic.com).mp3" loop preload="auto" aria-hidden="true"></audio>
  {#if screen?.decorations?.length}
    <div class="theme-decorations" aria-hidden="true">
      {#each screen.decorations as decoration}
        <img class="theme-decoration" use:decorationMotion={{ decoration, timelineMs: screenTimelineMs(screen) }} src={decoration.src} alt="" style={`left:${decoration.x}%;top:${decoration.y}%;width:${decoration.width}%;height:${decoration.height}%;opacity:${decoration.opacity};transform:translate(-50%,-50%) scaleX(${decoration.flipX ? -1 : 1}) rotate(${decoration.rotation}deg);z-index:${decoration.zIndex};`} />
      {/each}
    </div>
  {/if}

  <section class="stage">
    {#if !state}
      <p class="kicker">KLARK.QUIZMASTER</p>
      <h1>Угадай мелодию</h1>
      <p class="sub">Готово к запуску</p>
    {:else if state.phase === "lobby" || state.phase === "ready"}
      <p class="kicker">🎵 {state.packName}</p>
      <h1>{state.phase === "lobby" ? "Игра скоро начнётся" : `Мелодия ${state.round + 1} из ${state.total}`}</h1>
      <p class="sub">{state.phase === "lobby" ? "Приготовьтесь" : "Приготовьтесь слушать"}</p>
    {:else if state.phase === "playing" || state.phase === "answering"}
      <p class="kicker">МЕЛОДИЯ {state.round + 1} ИЗ {state.total}</p>
      <div class="disc" class:disc--spin={state.phase === "playing" && !state.paused} aria-hidden="true">♫</div>
      <div class="timer" aria-label="Осталось секунд">{remaining}</div>
      <div class="bar"><div class="bar__fill" style={`width:${(1 - progress) * 100}%`}></div></div>
      {#if state.maskedTitle}<h1 class="mask">{state.maskedTitle}</h1>{/if}
      {#if state.artistHint}<p class="sub">Исполнитель: <b>{state.artistHint}</b></p>{/if}
      {#if state.textHint}<p class="sub">Подсказка: {state.textHint}</p>{/if}
      {#if state.phase === "answering" && state.buzzedTeamName}
        <div class="buzz">🔔 Отвечает: <b>{state.buzzedTeamName}</b></div>
      {:else if state.paused}
        <div class="buzz buzz--pause">⏸ Пауза</div>
      {/if}
    {:else if state.phase === "reveal" && state.reveal}
      <p class="kicker">МЕЛОДИЯ {state.round + 1} ИЗ {state.total}</p>
      <div class="reveal">
        {#if state.reveal.coverUrl}<img class="cover" src={state.reveal.coverUrl} alt="" />{/if}
        <div class="reveal__text">
          <h1>{state.reveal.title}</h1>
          {#if state.reveal.artist}<p class="sub"><b>{state.reveal.artist}</b>{state.reveal.year ? ` · ${state.reveal.year}` : ""}</p>{/if}
          {#if state.result?.kind === "correct" && state.result.teamName}
            <div class="winner">✅ Угадали: <b>{state.result.teamName}</b> +{state.result.points}</div>
          {:else}
            <div class="winner winner--none">{state.result?.kind === "skipped" ? "Мелодия пропущена" : "Никто не угадал"}</div>
          {/if}
        </div>
      </div>
    {:else if state.phase === "finished"}
      <p class="kicker">ИГРА ЗАВЕРШЕНА</p>
      <h1>Победители</h1>
      <ol class="final">
        {#each ranking as team, index (team.id)}
          <li class:first={index === 0}><span>{medals[index] ?? `${index + 1}.`}</span><b>{team.name}</b><strong>{team.score}</strong></li>
        {/each}
      </ol>
    {/if}
  </section>

  {#if state && state.phase !== "finished" && state.teams.length > 0}
    <footer class="scores">
      {#each state.teams as team (team.id)}
        <div class="score" class:score--out={team.out} class:score--buzz={state.phase === "answering" && team.name === state.buzzedTeamName}><span>{team.name}</span><b>{team.score}</b></div>
      {/each}
    </footer>
  {/if}
</main>

<style>
  .projector { position: fixed; inset: 0; display: flex; flex-direction: column; background: #10131c; color: #fff; overflow: hidden; font-family: var(--quiz-theme-font-ui, system-ui, sans-serif); }
  .projector.theme-active { isolation: isolate; background: var(--quiz-theme-background); background-image: var(--quiz-theme-background-image, none); background-size: var(--quiz-theme-background-fit, cover); background-position: center; background-repeat: no-repeat; color: var(--quiz-theme-text); }
  .theme-decorations { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 1; }
  .theme-decoration { position: absolute; object-fit: contain; }
  .stage { position: relative; z-index: 2; flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1rem; padding: 2rem 4rem; text-align: center; min-height: 0; }
  h1 { margin: 0; font-size: clamp(2rem, 6vw, 5.5rem); line-height: 1.1; overflow-wrap: anywhere; font-family: var(--quiz-theme-font-title, inherit); }
  .kicker { margin: 0; letter-spacing: 0.2em; opacity: 0.75; font-size: clamp(0.9rem, 1.6vw, 1.5rem); font-family: var(--quiz-theme-font-meta, inherit); }
  .sub { margin: 0; font-size: clamp(1.1rem, 2.4vw, 2.2rem); opacity: 0.9; }
  .disc { width: clamp(7rem, 22vh, 15rem); aspect-ratio: 1; border-radius: 50%; display: grid; place-items: center; font-size: clamp(3rem, 10vh, 7rem); background: radial-gradient(circle, var(--quiz-theme-accent, #e0457b) 0 22%, var(--quiz-theme-surface, #1d2333) 23% 100%); border: 0.5rem solid var(--quiz-theme-accent, #e0457b); }
  .disc--spin { animation: spin 3.5s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .timer { font-size: clamp(2.5rem, 8vh, 6rem); font-weight: 800; font-variant-numeric: tabular-nums; }
  .bar { width: min(50rem, 80vw); height: 0.8rem; border-radius: 1rem; background: rgba(255, 255, 255, 0.18); overflow: hidden; }
  .bar__fill { height: 100%; background: var(--quiz-theme-accent, #e0457b); transition: width 0.25s linear; }
  .mask { letter-spacing: 0.18em; font-variant-numeric: tabular-nums; font-size: clamp(1.8rem, 5vw, 4.5rem); }
  .buzz { padding: 0.7rem 2rem; border-radius: 3rem; background: var(--quiz-theme-accent, #e0457b); color: var(--quiz-theme-accent-text, #fff); font-size: clamp(1.4rem, 3vw, 2.6rem); }
  .buzz--pause { background: rgba(255, 255, 255, 0.2); }
  .reveal { display: flex; gap: 3rem; align-items: center; justify-content: center; flex-wrap: wrap; }
  .cover { max-height: 52vh; max-width: 36vw; border-radius: var(--quiz-theme-radius, 1rem); object-fit: cover; box-shadow: 0 1rem 3rem rgba(0, 0, 0, 0.5); }
  .reveal__text { display: grid; gap: 1rem; text-align: left; max-width: 46vw; }
  .winner { font-size: clamp(1.4rem, 3vw, 2.6rem); }
  .winner--none { opacity: 0.8; }
  .final { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.7rem; width: min(46rem, 90vw); }
  .final li { display: grid; grid-template-columns: 4rem 1fr auto; align-items: center; gap: 1rem; padding: 0.8rem 1.4rem; border-radius: var(--quiz-theme-radius, 1rem); background: var(--quiz-theme-surface, rgba(255, 255, 255, 0.1)); font-size: clamp(1.2rem, 2.6vw, 2.4rem); text-align: left; }
  .final li.first { outline: 3px solid var(--quiz-theme-accent, gold); }
  .scores { position: relative; z-index: 2; display: flex; gap: 0.8rem; justify-content: center; flex-wrap: wrap; padding: 1rem 2rem 1.4rem; }
  .score { display: flex; gap: 0.8rem; align-items: baseline; padding: 0.5rem 1.2rem; border-radius: var(--quiz-theme-radius, 0.8rem); background: var(--quiz-theme-surface, rgba(255, 255, 255, 0.12)); font-size: clamp(1rem, 2vw, 1.8rem); }
  .score b { font-size: 1.3em; }
  .score--out { opacity: 0.4; }
  .score--buzz { outline: 3px solid var(--quiz-theme-accent, #e0457b); }
</style>
