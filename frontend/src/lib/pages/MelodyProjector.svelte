<!-- v1.9: projector screen of the team game "Угадай мелодию". It only shows what the operator window sends. -->
<script lang="ts">
  import { fitStage } from "$lib/utils/fitStage";
  import Lottie from "$lib/components/Lottie.svelte";
  import FinalResultsTable from "$components/FinalResultsTable.svelte";
  import { onMount } from "svelte";
  import { MELODY_CHANNEL, type MelodyProjectorState } from "$lib/utils/melodyProjector";
  import { installThemeFont, normalizeTheme, resolveThemeScreenKind, themeCss, themeScreen, type ThemeScreenKind, type VisualTheme } from "$lib/visualTheme";
  import IntermediateResultsTable from "$components/IntermediateResultsTable.svelte";
  import ConcertScreen from "$components/ConcertScreen.svelte";
  import type { ConcertPayload } from "$stores/concertStore";
  import { tourOfTheme } from "$lib/utils/melodyTourThemes";
  import { decorationMotion, screenTimelineMs } from "$lib/utils/themeMotion";

  // `preview`: the test run in the pack editor gives the screen directly, without the channel and the menu music
  let { preview = null }: { preview?: { state: MelodyProjectorState | null; theme: VisualTheme | null } | null } = $props();
  let state = $state<MelodyProjectorState | null>(null);

  let theme = $state<VisualTheme | null>(null);
  let channel: BroadcastChannel | null = null;
  // The same background music as in the quiz menus, shown while the game has not started and at the end.
  let music: HTMLAudioElement | undefined = $state();
  let gameVolume = $state(1);

  $effect(() => { if (preview) { state = preview.state; theme = preview.theme; } });

  onMount(() => {
    if (preview) return;
    document.title = "Klark.QuizMaster — Проектор — Угадай мелодию";
    channel = new BroadcastChannel(MELODY_CHANNEL);
    try {
      const saved = Number(localStorage.getItem("klark-quizmaster-game-volume"));
      if (Number.isFinite(saved)) gameVolume = Math.max(0, Math.min(1, saved));
    } catch { /* storage is not available */ }
    channel.onmessage = (event) => {
      if (event.data?.type === "operator-game-volume") gameVolume = Math.max(0, Math.min(1, Number(event.data.volume) || 0));
      if (event.data?.type === "melody-video-sync" && clipEl) {
        const { time, playing } = event.data as { time: number; playing: boolean };
        if (Number.isFinite(time) && Math.abs(clipEl.currentTime - time) > 0.4) clipEl.currentTime = time;
        if (playing && clipEl.paused && !clipEl.ended) void clipEl.play().catch(() => {});
        if (!playing && !clipEl.paused) clipEl.pause();
      }
      if (event.data?.type === "state") {
        state = event.data.state as MelodyProjectorState;
        if ("theme" in event.data) theme = event.data.theme ? normalizeTheme(event.data.theme as VisualTheme) : null;
      }
    };
    channel.postMessage({ type: "state-request" });
    return () => channel?.close();
  });

  $effect(() => { installThemeFont(theme); });

  const concert = $derived((state as (MelodyProjectorState & { concert?: (ConcertPayload & { paused: boolean }) | null }) | null)?.concert ?? null);
  const splash = $derived((state as (MelodyProjectorState & { splashUrl?: string | null }) | null)?.splashUrl ?? null);
  let operatorPlays = $state(false);
  $effect(() => {
    const channel = new BroadcastChannel("klark-quizmaster-music");
    let timer: ReturnType<typeof setTimeout> | undefined;
    channel.onmessage = (event) => {
      if (event.data !== "playing") return;
      operatorPlays = true;
      clearTimeout(timer);
      timer = setTimeout(() => (operatorPlays = false), 1600);
    };
    return () => { clearTimeout(timer); channel.close(); };
  });
  const ownTrack = $derived(!!(state as { menuTrackUrl?: string } | null)?.menuTrackUrl);
  // the melody of the pack is more important than the program's own: the operator window stops its one
  const musicOn = $derived(!preview && !concert && (ownTrack || !operatorPlays) && (!state || state.phase === "lobby"));
  $effect(() => {
    if (!musicOn || !ownTrack) return;
    const channel = new BroadcastChannel("klark-quizmaster-music");
    channel.postMessage("own");
    const timer = setInterval(() => channel.postMessage("own"), 500);
    return () => { clearInterval(timer); channel.close(); };
  });
  $effect(() => {
    if (!music) return;
    music.volume = Math.max(0, Math.min(1, 0.55 * gameVolume));
    if (musicOn) void music.play().catch(() => { /* the browser waits for a click in this window */ });
    else music.pause();
  });

  const screenKind = $derived<ThemeScreenKind>(
    !state ? "game-intro"
      : state.paused ? "pause"
      : state.phase === "round_end" ? "results"
      : state.phase === "playing" || state.phase === "answering" ? "melody-play"
      : state.phase === "reveal" ? "melody-reveal"
      : state.phase === "finished" ? "final"
      : state.phase === "rules" ? "menu"
    : "game-intro"
  );
  const themeKind = $derived(theme ? resolveThemeScreenKind(theme, screenKind) : screenKind);
  const screen = $derived(theme ? themeScreen(theme, themeKind) : null);
  const painted = $derived.by(() => {
    const menu = theme?.screens?.menu;
    if (!theme || screen?.background_image || !menu?.background_image) return theme;
    return { ...theme, screens: { ...theme.screens, [themeKind]: { ...(screen ?? menu), background_image: menu.background_image, background_fit: menu.background_fit } } } as VisualTheme;
  });
  const background = $derived(painted?.screens?.[themeKind]?.background_image ?? "");
  let clipEl: HTMLVideoElement | undefined = $state();
  const clipOn = $derived(!!state?.videoUrl && (state.phase === "playing" || state.phase === "answering" || state.phase === "reveal"));
  /** The caption of the clip: the hint or the answer. Without any text there is no caption at all. */
  const clipLines = $derived.by((): string[] => {
    if (!state) return [];
    if (state.phase === "reveal") {
      const lines = state.reveal ? [state.reveal.title, [state.reveal.artist, state.reveal.year].filter(Boolean).join(" · ")] : [];
      if (state.result?.kind === "correct" && state.result.teamName) lines.push(`✅ ${state.result.teamName} +${state.result.points}`);
      return lines.filter(Boolean);
    }
    return [state.rounds?.promptBefore ?? "", state.maskedTitle, state.artistHint ? `Исполнитель: ${state.artistHint}` : "", state.textHint ? `Подсказка: ${state.textHint}` : ""].filter(Boolean);
  });
  const remaining = $derived(state ? Math.max(0, Math.ceil(state.guessTime - state.elapsed)) : 0);
  const progress = $derived(state && state.guessTime > 0 ? Math.min(1, state.elapsed / state.guessTime) : 0);
  const ranking = $derived(state ? [...state.teams].sort((a, b) => b.score - a.score) : []);
  const medals = ["🥇", "🥈", "🥉"];
</script>

<main class="projector" class:theme-active={!!theme} data-tour={tourOfTheme(theme)} style={themeCss(painted, themeKind)}>
  {#key background}{#if background.startsWith("data:video/")}<video class="theme-video" autoplay muted loop playsinline src={background}></video>{/if}{/key}
  <audio bind:this={music} src={(state as { menuTrackUrl?: string } | null)?.menuTrackUrl ?? "/media/Colorful-Flowers(chosic.com).mp3"} loop preload="auto" aria-hidden="true"></audio>
  {#if screen?.decorations?.length}
    <div class="theme-decorations" aria-hidden="true">
      {#each screen.decorations as decoration}
        <img class="theme-decoration" use:decorationMotion={{ decoration, timelineMs: screenTimelineMs(screen) }} src={decoration.src} alt="" style={`left:${decoration.x}%;top:${decoration.y}%;width:${decoration.width}%;height:${decoration.height}%;opacity:${decoration.opacity};transform:translate(-50%,-50%) scaleX(${decoration.flipX ? -1 : 1}) rotate(${decoration.rotation}deg);z-index:${decoration.zIndex};`} />
      {/each}
    </div>
  {/if}

  {#if concert}
    <ConcertScreen payload={concert} paused={concert.paused} volume={gameVolume} {channel}
      onended={() => channel?.postMessage({ type: "concert-ended", id: concert?.id })}
      onblocked={() => channel?.postMessage({ type: "concert-blocked" })}
      onplaying={() => channel?.postMessage({ type: "concert-playing" })} />
  {/if}

  {#if state?.paused && clipOn}
    <div class="pause-over"><p class="kicker">ИГРА ПРИОСТАНОВЛЕНА</p><h1>ПАУЗА</h1><p class="sub">Ожидайте продолжения игры</p></div>
  {/if}

  {#if splash}
    <div class="splash"><img src={splash} alt="" /></div>
  {/if}

  <section class="stage" use:fitStage>
    {#if !state}
      <p class="kicker">KLARK.QUIZMASTER</p>
      <h1>Угадай мелодию</h1>
      <p class="sub">Готово к запуску</p>
    {:else if state.phase === "intro" && state.rounds}
      <p class="kicker">ТУР {state.rounds.roundIndex + 1} ИЗ {state.rounds.roundCount}</p>
      <h1>{state.rounds.roundName}</h1>
      {#if state.rounds.introImageUrl}<img class="intro-image" src={state.rounds.introImageUrl} alt="" />{/if}
      {#if state.rounds.introText}<p class="sub intro-text">{state.rounds.introText}</p>{/if}
    {:else if state.phase === "rules" && state.rounds}
      <p class="kicker">ТУР {state.rounds.roundIndex + 1} ИЗ {state.rounds.roundCount} · {state.rounds.mechanicTitle.toUpperCase()}</p>
      <h1>Правила тура</h1>
      <p class="sub intro-text">{state.rounds.rulesText}</p>
      <p class="sub">Вопросов в туре: <b>{state.rounds.questionCount}</b></p>
    {:else if state.phase === "round_end" && state.rounds}
      {#if state.rounds.introImageUrl}<img class="intro-image" class:intro-image--small={!!state.results} src={state.rounds.introImageUrl} alt="" />{/if}
      {#if state.results}
        <div class="results-wrap"><IntermediateResultsTable participants={state.results.participants} rounds={state.results.rounds} participantLabel={state.results.label ?? "Название команды"} subtitle={`После тура «${state.rounds.roundName}»`} /></div>
      {:else}
        <p class="kicker">ИТОГИ ЭТАПА</p>
        <p class="stage-number">ТУР {state.rounds.roundIndex + 1}</p>
        <h1>{state.rounds.roundName}</h1>
        <p class="stage-label">ЗАВЕРШЁН</p>
      {/if}
    {:else if state.phase === "bets" && state.rounds?.notes}
      <p class="kicker">{state.rounds.roundName.toUpperCase()} · СТАВКИ</p>
      <h1>За сколько нот вы узнаете песню?</h1>
      <p class="sub intro-text">{state.rounds.promptBefore}</p>
      <p class="sub">Ставка: от <b>{state.rounds.notes.minNotes}</b> до <b>{state.rounds.notes.maxNotes}</b> нот</p>
    {:else if state.phase === "notes" && state.rounds?.notes}
      <div class="piano" aria-hidden="true">{#each Array.from({ length: 14 }) as _, key}<i style="animation-delay: {((key * 5) % 14) * 0.17}s"></i>{/each}</div>
      <p class="kicker">{state.rounds.roundName.toUpperCase()} · ПОПЫТКА {state.rounds.notes.attemptNumber} ИЗ {state.rounds.notes.bets.length}</p>
      <h1>Играет {state.rounds.notes.attemptBet} {state.rounds.notes.attemptBet === 1 ? "нота" : state.rounds.notes.attemptBet < 5 ? "ноты" : "нот"}</h1>
      <p class="sub intro-text">{state.rounds.promptBefore}</p>
      <p class="sub">Отвечает: <b>{state.rounds.notes.attemptTeamName}</b></p>
      <ul class="bets">{#each state.rounds.notes.bets as entry, index}<li class:bets--now={index + 1 === state.rounds.notes.attemptNumber}>{entry.teamName}: {entry.bet}</li>{/each}</ul>
    {:else if state.phase === "turn" && state.rounds?.turn}
      <p class="kicker">{state.rounds.roundName.toUpperCase()} · МАРАФОН</p>
      <h1>Играет: {state.rounds.turn.teamName}</h1>
      <p class="sub">Время на ход: <b>{state.rounds.turn.timeSeconds} сек.</b> Останавливайте игру, когда узнаете песню.</p>
    {:else if state.phase === "turn_end" && state.rounds?.turn}
      <p class="kicker">{state.rounds.roundName.toUpperCase()} · ХОД ЗАВЕРШЁН</p>
      <h1>{state.rounds.turn.teamName}: угадано {state.rounds.turn.correct}</h1>
      <p class="sub">+{state.rounds.turn.points} баллов</p>
    {:else if state.phase === "board" && state.rounds?.board}
      <p class="kicker">{state.rounds.roundName.toUpperCase()}{state.rounds.board.chooserName ? ` · ВЫБИРАЕТ: ${state.rounds.board.chooserName.toUpperCase()}` : ""}</p>
      <div class="board">
        {#each state.rounds.board.categories as category}
          <div class="board-row">
            <div class="board-cat">{category.name}</div>
            <div class="board-cells">{#each category.cells as used}<span class="note" class:note--used={used}>{used ? "" : "♪"}</span>{/each}</div>
          </div>
        {/each}
      </div>
    {:else if state.phase === "lobby" || state.phase === "ready"}
      <p class="kicker">🎵 {state.rounds ? state.rounds.roundName : state.packName}</p>
      <h1>{state.phase === "lobby" ? "Игра скоро начнётся" : state.rounds ? (state.rounds.categoryName || `Вопрос ${state.rounds.questionIndex + 1} из ${state.rounds.questionCount}`) : `Мелодия ${state.round + 1} из ${state.total}`}</h1>
      {#if state.phase === "ready" && state.rounds?.categoryName}<p class="sub">Цена вопроса: <b>{state.rounds.price}</b></p>{/if}
      {#if state.phase === "ready" && state.rounds?.mechanic === "notes_bet" && state.rounds.promptBefore}<p class="sub intro-text">{state.rounds.promptBefore}</p>{/if}
      <p class="sub">{state.phase === "lobby" ? "Приготовьтесь" : "Приготовьтесь слушать"}</p>
    {:else if state.paused && !clipOn}
      <p class="kicker">ИГРА ПРИОСТАНОВЛЕНА</p>
      <h1 class="pause-title">ПАУЗА</h1>
      <p class="sub">Ожидайте продолжения игры</p>
    {:else if clipOn && state.videoUrl}
      <div class="clip">
        <video bind:this={clipEl} class="clip__video" src={state.videoUrl} muted playsinline preload="auto"><track kind="captions" /></video>
        {#if state.phase !== "reveal"}
          <div class="clip__chip">
            {#if state.phase === "answering" && state.buzzedTeamName}🔔 {state.buzzedTeamName}{:else if state.paused}⏸ Пауза{:else}⏱ {remaining}{/if}
          </div>
        {/if}
        {#if clipLines.length}
          <div class="clip__caption">{#each clipLines as line, i}<p class:clip__main={i === 0}>{line}</p>{/each}</div>
        {/if}
      </div>
    {:else if state.phase === "playing" || state.phase === "answering"}
      <p class="kicker">{state.rounds ? `${state.rounds.roundName.toUpperCase()} · ВОПРОС ${state.rounds.questionIndex + 1} ИЗ ${state.rounds.questionCount}` : `МЕЛОДИЯ ${state.round + 1} ИЗ ${state.total}`}</p>
      {#if state.rounds?.questionImage}
        <img class="qimg" src={state.rounds.questionImage} alt="" />
      {:else}
        {@const tour = tourOfTheme(theme)}
        {@const sounding = state.phase === "playing" && !state.paused}
        <Lottie name={tour === "reverse" ? "cassette" : tour === "artist" ? "singer" : tour === "marathon" ? "walk" : tour === "notes_bet" || tour === "missing_word" ? "note" : "vinyl"} playing={sounding} />
        <Lottie name="waves" playing={sounding} />
      {/if}
      <div class="timer" aria-label="Осталось секунд">{remaining}</div>
      <div class="bar"><div class="bar__fill" style={`width:${(1 - progress) * 100}%`}></div></div>
      {#if state.rounds?.categoryName}<p class="sub">{state.rounds.categoryName} · <b>{state.rounds.price}</b></p>{/if}
      {#if state.rounds?.mechanic === "reverse"}<p class="sub">⏪ Песня звучит задом наперёд. Что это за песня?</p>{/if}
      {#if state.rounds?.turn}<p class="sub">Играет: <b>{state.rounds.turn.teamName}</b> · угадано: <b>{state.rounds.turn.correct}</b></p>{/if}
      {#if state.rounds?.hasGap}
        <p class="song-text">{state.rounds.promptBefore}<span class="gap">{state.rounds.gapMask}</span>{state.rounds.promptAfter}</p>
      {:else if state.rounds?.promptBefore}
        <p class="sub">{state.rounds.promptBefore}</p>
      {/if}
      {#if state.maskedTitle}<h1 class="mask">{state.maskedTitle}</h1>{/if}
      {#if state.artistHint}<p class="sub">Исполнитель: <b>{state.artistHint}</b></p>{/if}
      {#if state.textHint}<p class="sub">Подсказка: {state.textHint}</p>{/if}
      {#if state.phase === "answering" && state.buzzedTeamName}
        <div class="buzz">🔔 Отвечает: <b>{state.buzzedTeamName}</b></div>
      {:else if state.paused}
        <div class="buzz buzz--pause">⏸ Пауза</div>
      {/if}
    {:else if state.phase === "reveal" && (state as { answerHidden?: boolean }).answerHidden}
      <h1>Ответ скоро…</h1>
    {:else if state.phase === "reveal" && state.reveal}
      <p class="kicker">{state.rounds ? `${state.rounds.roundName.toUpperCase()} · ВОПРОС ${state.rounds.questionIndex + 1} ИЗ ${state.rounds.questionCount}` : `МЕЛОДИЯ ${state.round + 1} ИЗ ${state.total}`}</p>
      <div class="reveal">
        {#if state.reveal.coverUrl}<img class="cover" src={state.reveal.coverUrl} alt="" />{/if}
        <div class="reveal__text">
          {#if state.rounds?.hasGap}
            <p class="song-text">{state.rounds.promptBefore}<span class="gap gap--word" class:gap--blink={state.rounds.blink}>{state.reveal.title}</span>{state.rounds.promptAfter}</p>
          {:else}
            {#if state.rounds?.mechanic === "reverse"}<p class="sub">▶ А теперь как надо</p>{/if}
            <h1>{state.reveal.title}</h1>
            {#if state.reveal.artist}<p class="sub"><b>{state.reveal.artist}</b>{state.reveal.year ? ` · ${state.reveal.year}` : ""}</p>{/if}
            {#if state.rounds?.lyrics}<p class="sub lyrics">{state.rounds.lyrics}</p>{/if}
        {#if state.rounds?.comment}<p class="sub fact">💡 {state.rounds.comment}</p>{/if}
          {/if}
          {#if state.result?.kind === "correct" && state.result.teamName}
            <Lottie name="confetti" />
            <div class="winner">✅ <b>{state.result.teamName}</b> +{state.result.points}</div>
          {:else}
            <div class="winner winner--none">Никто не угадал</div>
          {/if}
        </div>
      </div>
    {:else if state.phase === "finished"}
      {#if state.results}
        <FinalResultsTable participants={state.results?.participants ?? state.teams} rounds={state.results?.rounds ?? []} participantLabel={state.results?.label ?? "Название команды"} title="Итоги игры" progressiveReveal={true} />
      {:else}
        <p class="kicker">ИГРА ЗАВЕРШЕНА</p>
        <h1>Победители</h1>
        <ol class="final">{#each state.teams as team, index (team.id)}<li class:first={index === 0}><span>{medals[index] ?? `${index + 1}.`}</span><b>{team.name}</b><strong>{team.score}</strong></li>{/each}</ol>
      {/if}
    {/if}
  </section>

</main>

<style>
  .projector { position: fixed; inset: 0; display: flex; flex-direction: column; background: #10131c; color: #fff; overflow: hidden; font-family: var(--quiz-theme-font-ui, system-ui, sans-serif); }
  .projector.theme-active { isolation: isolate; background: var(--quiz-theme-background); background-image: var(--quiz-theme-background-image, none); background-size: var(--quiz-theme-background-fit, cover); background-position: center; background-repeat: no-repeat; color: var(--quiz-theme-text); }
  .theme-decorations { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 1; }
  .theme-decoration { position: absolute; object-fit: contain; }
  .pause-over { position: fixed; inset: 0; z-index: 9; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: .4rem; background: rgba(0, 0, 0, .45); backdrop-filter: blur(8px); color: var(--quiz-theme-text, #fff); }
  .pause-over h1, .pause-title { font-size: clamp(5rem, 14vw, 11rem); margin: .1em; }
  .results-wrap { width: min(92vw, 1400px); max-height: 88vh; overflow: auto; }
  .intro-image--small { max-height: 22vh; }
  .splash { position: fixed; inset: 0; z-index: 8; background: #000; }
  .splash img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .qimg { max-width: min(70vw, 900px); max-height: 38vh; object-fit: contain; border-radius: 1rem; box-shadow: 0 1rem 3rem #0008; }
  .clip { position: fixed; inset: 0; z-index: 6; background: #000; }
  .clip__video { width: 100%; height: 100%; object-fit: contain; display: block; }
  .clip__chip { position: absolute; top: 2vh; right: 2vw; padding: .4rem .9rem; border-radius: 999px; background: rgba(0, 0, 0, .45); backdrop-filter: blur(10px); color: #fff; font-size: clamp(1.1rem, 2vw, 1.8rem); font-weight: 700; }
  .clip__caption { position: absolute; left: 5vw; right: 5vw; bottom: 3vh; margin-inline: auto; width: max-content; max-width: 90vw; max-height: 40vh; overflow: auto; box-sizing: border-box; padding: clamp(.7rem, 1.4vw, 1.5rem); border: var(--quiz-video-overlay-border-width, 1px) solid color-mix(in srgb, var(--quiz-video-overlay-border, #fff) var(--quiz-video-overlay-border-opacity, 28%), transparent); border-radius: var(--quiz-video-overlay-radius, 18px); background: color-mix(in srgb, var(--quiz-video-overlay-bg, #000) var(--quiz-video-overlay-opacity, 38%), transparent); backdrop-filter: blur(var(--quiz-video-overlay-blur, 14px)); box-shadow: 0 1rem 32px rgba(0, 0, 0, .28); text-align: center; color: var(--quiz-video-overlay-text, #fff); }
  .clip__caption p { margin: .15rem 0; font-size: clamp(1rem, 2vw, 1.8rem); line-height: 1.2; }
  .clip__caption .clip__main { font-size: clamp(1.3rem, 3vw, 2.6rem); font-weight: 700; }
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
  .board { display: grid; gap: 0.7rem; width: min(92vw, 88rem); }
  .board-row { display: grid; grid-template-columns: minmax(14rem, 30%) 1fr; gap: 0.8rem; align-items: center; }
  .board-cat { padding: 0.8rem 1.1rem; border-radius: 0.8rem; background: color-mix(in srgb, var(--quiz-theme-accent, #e0457b) 22%, transparent); font-size: clamp(1.1rem, 2.4vw, 2.2rem); font-weight: 800; text-align: left; }
  .board-cells { display: flex; gap: 0.7rem; flex-wrap: wrap; }
  .note { display: grid; place-items: center; width: clamp(3.2rem, 7vw, 6rem); aspect-ratio: 1.3; border-radius: 0.8rem; background: var(--quiz-theme-accent, #e0457b); color: #fff; font-size: clamp(1.6rem, 3.6vw, 3.2rem); box-shadow: 0 0.3rem 1rem rgba(0, 0, 0, 0.3); }
  .note--used { background: transparent; box-shadow: none; border: 2px dashed color-mix(in srgb, currentColor 25%, transparent); }
  .bets { list-style: none; display: flex; gap: 0.8rem; flex-wrap: wrap; justify-content: center; margin: 0; padding: 0; font-size: clamp(1rem, 2vw, 1.8rem); }
  .bets li { padding: 0.3rem 0.9rem; border-radius: 999px; background: color-mix(in srgb, currentColor 12%, transparent); }
  .bets--now { background: var(--quiz-theme-accent, #e0457b) !important; color: #fff; font-weight: 800; }
  .standings { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; width: min(80vw, 46rem); }
  .standings li { display: grid; grid-template-columns: 3rem 1fr auto; align-items: center; gap: 1rem; padding: 0.7rem 1.2rem; border-radius: 0.8rem; background: color-mix(in srgb, currentColor 10%, transparent); font-size: clamp(1.2rem, 2.6vw, 2.4rem); text-align: left; }
  .standings li:first-child { background: var(--quiz-theme-accent, #e0457b); color: #fff; }
  .standings .place { font-weight: 800; opacity: 0.8; }
  .intro-image { max-width: min(60vw, 60rem); max-height: 40vh; object-fit: contain; border-radius: 1rem; }
  .intro-text { max-width: 60rem; white-space: pre-line; line-height: 1.35; }
  .lyrics { white-space: pre-line; font-style: italic; }
  .song-text { margin: 0; max-width: 70rem; font-size: clamp(1.6rem, 4.2vw, 3.6rem); line-height: 1.3; white-space: pre-line; font-family: var(--quiz-theme-font-title, inherit); }
  .gap { display: inline-block; padding: 0 0.4em; border-bottom: 0.12em solid var(--quiz-theme-accent, #e0457b); letter-spacing: 0.12em; color: var(--quiz-theme-accent, #e0457b); }
  .gap--word { letter-spacing: normal; border-bottom-color: transparent; font-weight: 800; animation: word-appear 0.2s linear both; }
  .gap--blink { animation: word-blink 5s linear both; }
  @keyframes word-blink {
    0%, 60% { opacity: 0; }
    64% { opacity: 1; }
    68% { opacity: 0.15; }
    72% { opacity: 1; }
    76% { opacity: 0.15; }
    80% { opacity: 1; }
    84% { opacity: 0.15; }
    88%, 100% { opacity: 1; }
  }
  @keyframes word-appear { from { opacity: 0; } to { opacity: 1; } }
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
  /* The titles of the tours look as in the quiz */
  .kicker { letter-spacing: .22em; font-weight: 800; }
  .stage-number { margin: 0; font-size: clamp(1.25rem, 3vw, 2.7rem); font-weight: 750; letter-spacing: .1em; color: #ffd58a; }
  .stage h1 { text-wrap: balance; line-height: 1.02; }
  .stage-label { margin: 0; font-size: clamp(1rem, 2.5vw, 2rem); font-weight: 900; letter-spacing: .28em; }
  /* Pictures fill the whole screen, the text stands over them at the bottom */
  .stage:has(.intro-image:not(.intro-image--small), .qimg, .cover) { justify-content: flex-end; }
  .intro-image:not(.intro-image--small), .qimg, .cover { position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; object-fit: contain; border-radius: 0; background: #000; z-index: 0; }
  .stage:has(.intro-image:not(.intro-image--small), .qimg, .cover) :global(:not(img):is(h1, h2, p, .sub, .winner, .timer, .bar)) { position: relative; z-index: 1; }
  .stage:has(.intro-image:not(.intro-image--small), .qimg, .cover) :global(:is(h1, h2, p)) { background: #000a; color: #fff; backdrop-filter: blur(8px); border-radius: 0.8rem; padding: 0.2em 0.8em; margin: 0.15em auto; }
  .clip__video { width: 100%; height: 100%; object-fit: contain; }
  /* The piano plays by itself while the notes sound */
  .piano { display: flex; gap: 0.4vw; justify-content: center; }
  .piano i { width: 3.6vw; height: 22vh; border-radius: 0 0 0.6vw 0.6vw; background: linear-gradient(#ddd, #fff); box-shadow: 0 1.2vh 0 #999, 0 2vh 3vh #0009; animation: press 2.38s ease-in-out infinite; }
  @keyframes press { 0%, 14%, 100% { transform: none; } 7% { transform: translateY(1.2vh); background: #ffd58a; } }
  .theme-video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; z-index: 0; pointer-events: none; }
  .theme-video ~ .stage { position: relative; z-index: 1; }
</style>
