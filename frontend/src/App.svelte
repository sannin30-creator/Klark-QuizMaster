<script lang="ts">
  import SystemCheck from "$lib/components/SystemCheck.svelte";
  import UpdateButton from "$lib/components/UpdateButton.svelte";
  import { onMount } from "svelte";
  import { AppStateType, createAppState } from "$stores/state.svelte";
  import stateContext from "$lib/context/state";
  import socketContext from "$lib/context/socket";
  import { createSocketState } from "$lib/stores/socket.svelte";
  import { APP_VERSION } from "$lib/constants";
  import { gameKind } from "$stores/gameKind";
  import GlobalDialog from "$components/GlobalDialog.svelte";
  import ResourceAuthModal from "$components/editor/ResourceAuthModal.svelte";
  import { isDeveloperSecret } from "$lib/resourceAuth";
  import LoadProgress from "$lib/components/LoadProgress.svelte";
  import TourOverlay from "$components/tutorial/TourOverlay.svelte";
  import TourLauncher from "$components/tutorial/TourLauncher.svelte";
  import { registerTourNavigator } from "$lib/tutorial/tourStore.svelte";
  import type { TourScreen } from "$lib/tutorial/types";
  import { isLiteActive, nextPerfMode, readPerfMode, setPerfMode, type PerfMode } from "$lib/utils/perfMode";

  const appStore = createAppState();
  const appState = $derived(appStore.current);

  // v1.6: the game screen used to receive `appState.gameData` as a live value. When the operator left the game (or the
  // session was replaced) that value became undefined for one more update BEFORE the screen was removed, and the game
  // views failed with "t.gameData is undefined" (seen in the logs of 1.0.98, 1.2.5 and 1.5). The last real game data
  // is kept and given to the screen until it is gone.
  let lastGameData: any = undefined;
  const stableGameData = $derived.by(() => {
    const current: any = appState;
    if (current.ty === AppStateType.Game && current.gameData) lastGameData = current.gameData;
    return current.ty === AppStateType.Game ? (current.gameData ?? lastGameData) : lastGameData;
  });
  // Context values must be registered synchronously during component initialization.
  // The socket store itself is lazy and opens WebSocket only when a screen actually uses it.
  const socketState = createSocketState(appStore);
  stateContext.set(appStore);
  socketContext.set(socketState);

  let lightTheme = $state(false);
  let perfMode = $state<PerfMode>(readPerfMode());
  const perfLite = $derived(isLiteActive(perfMode));
  const perfModeTitle = $derived(perfMode === "auto"
    ? `Производительность: авто (${perfLite ? "лёгкий режим включён" : "полные эффекты"}). Нажмите, чтобы переключить`
    : perfMode === "lite" ? "Производительность: лёгкий режим (без размытия фона). Нажмите, чтобы переключить" : "Производительность: полные эффекты. Нажмите, чтобы переключить");
  function cyclePerfMode() { perfMode = nextPerfMode(perfMode); setPerfMode(perfMode); }
  let loadedPage = $state<any>(null);
  // Which screen `loadedPage` is. The game screen must NEVER be created without game data (see the template).
  let loadedPageType = $state<AppStateType | null>(null);

  function chooseMelody() { gameKind.set("melody"); }
  let loadingPage = $state(false);
  let pageLoadSequence = 0;
  let pageError = $state<string | null>(null);
  let projectorPage = $state<any>(null);
  let startupAccepted = $state(false);
  let startupChecking = $state(true);
  let menuMusic: HTMLAudioElement | null = null;
  let menuMusicBlocked = $state(false);
  let gameVolume = $state(1);
  let developerModal = $state(false);
  let developerError = $state("");
  let developerAccess = $state(typeof localStorage !== "undefined" && sessionStorage.getItem("klark-developer-access") === "1");

  async function submitDeveloper(value: { secondName: string }) {
    if (!(await isDeveloperSecret(value.secondName))) { developerError = "Служебный код разработчика указан неверно. Доступ разработчика не предоставлен."; return; }
    try { sessionStorage.setItem("klark-developer-access", "1"); } catch {}
    developerAccess = true; developerModal = false; developerError = "";
  }

  function setGameVolume(value: number) {
    gameVolume = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1));
    try { localStorage.setItem("klark-quizmaster-game-volume", String(gameVolume)); } catch {}
    try { window.dispatchEvent(new CustomEvent("klark-game-volume-changed", { detail: gameVolume })); } catch {}
    const message = { type: "operator-game-volume", volume: gameVolume };
    try { const ch = new BroadcastChannel("klark-quizmaster-team-game"); ch.postMessage(message); ch.close(); } catch {}
    try { const ch = new BroadcastChannel("klark-quizmaster-online-game"); ch.postMessage(message); ch.close(); } catch {}
    try { const ch = new BroadcastChannel("klark-quizmaster-melody"); ch.postMessage(message); ch.close(); } catch {}
  }

  function broadcastCurrentGameVolume() {
    const message = { type: "operator-game-volume", volume: gameVolume };
    try { const ch = new BroadcastChannel("klark-quizmaster-team-game"); ch.postMessage(message); ch.close(); } catch {}
    try { const ch = new BroadcastChannel("klark-quizmaster-online-game"); ch.postMessage(message); ch.close(); } catch {}
  }

  const isProjectorWindow = new URLSearchParams(window.location.search).has("projector");

  // While a background melody plays here, the projector window stays silent
  $effect(() => {
    if (isProjectorWindow) return;
    const channel = new BroadcastChannel("klark-quizmaster-music");
    const tell = () => { if ([...document.querySelectorAll("audio")].some((player) => player.loop && !player.paused)) channel.postMessage("playing"); };
    document.addEventListener("play", tell, true);
    channel.onmessage = (event) => { if (event.data === "own") stopMenuMusic(false); };
    const timer = setInterval(tell, 500);
    return () => { document.removeEventListener("play", tell, true); clearInterval(timer); channel.close(); };
  });

  function startMenuMusic() {
    if (!menuMusic || isProjectorWindow) return;
    menuMusic.loop = true;
    // Menu music keeps its designed base level (55%), but the operator
    // master volume slider applies to it as well.
    menuMusic.volume = 0.55 * gameVolume;
    void menuMusic.play().then(() => { menuMusicBlocked = false; }).catch(() => { menuMusicBlocked = true; });
  }

  $effect(() => {
    // The master volume control must affect menu music immediately too.
    if (menuMusic) menuMusic.volume = 0.55 * gameVolume;
  });

  function stopMenuMusic(reset = true) {
    if (!menuMusic) return;
    menuMusic.pause();
    if (reset) { try { menuMusic.currentTime = 0; } catch {} }
  }

  function closeAuxiliaryWindows() {
    // Notify projector popups before the operator window or local server closes.
    for (const channelName of ["klark-quizmaster-online-game", "klark-quizmaster-team-game"]) {
      try { const channel = new BroadcastChannel(channelName); channel.postMessage({ type: "close" }); channel.close(); } catch {}
    }
    // Storage events provide a fallback when BroadcastChannel is unavailable.
    try { localStorage.setItem("klark-quizmaster-online-game-close", String(Date.now())); } catch {}
    try { localStorage.setItem("klark-quizmaster-team-game-close", String(Date.now())); } catch {}
  }

  function applyTheme(light: boolean) {
    lightTheme = light;
    document.body.classList.toggle("light-theme", light);
    document.documentElement.dataset.theme = light ? "light" : "dark";
    try { localStorage.setItem("klark-quizmaster-theme", light ? "light" : "dark"); } catch {}
  }

  function toggleTheme() { applyTheme(!lightTheme); }

  async function rejectStartup() {
    try { await fetch("/api/shutdown", { method: "POST", keepalive: true }); } catch {}
    startupAccepted = false;
    document.body.innerHTML = '<div style="font-family:Arial,sans-serif;padding:3rem;text-align:center;background:#111;color:#fff;min-height:100vh;box-sizing:border-box"><h1>Klark.QuizMaster закрыт</h1><p>Вы не приняли условия использования.</p></div>';
  }

  async function loadPageFor(type: AppStateType) {
    const requestId = ++pageLoadSequence;
    loadingPage = true;
    pageError = null;
    try {
      let nextPage: any = null;
      if (type === AppStateType.Teams) {
        const module = await import("$pages/Teams.svelte");
        nextPage = module.default;
      } else if (type === AppStateType.PhoneHost) {
        const module = await import("$pages/PhoneHost.svelte");
        nextPage = module.default;
      } else if (type === AppStateType.Create) {
        const module = await import("$pages/Create.svelte");
        nextPage = module.default;
      } else if (type === AppStateType.Visuals) {
        const module = await import("$pages/Visuals.svelte");
        nextPage = module.default;
      } else if (type === AppStateType.Analytics) {
        const module = await import("$pages/Analytics.svelte");
        nextPage = module.default;
      } else if (type === AppStateType.Connect) {
        const module = await import("$pages/Connect.svelte");
        nextPage = module.default;
      } else if (type === AppStateType.MelodyPhones) {
        const module = await import("$pages/MelodyPhones.svelte");
        nextPage = module.default;
      } else if (type === AppStateType.MelodyTeams) {
        const module = await import("$pages/MelodyTeams.svelte");
        nextPage = module.default;
      } else if (type === AppStateType.MelodyCreate) {
        const module = await import("$pages/MelodyCreate.svelte");
        nextPage = module.default;
      } else if (type === AppStateType.Game) {
        // Load the mobile-game module only when a game actually starts. The
        // loading state hides the previous screen, and markup guards gameData.
        const module = await import("$pages/Game.svelte");
        nextPage = module.default;
      }
      // A slower import from the previous screen must never replace the page the
      // operator selected most recently (including after returning Home).
      if (requestId !== pageLoadSequence) return;
      loadedPage = nextPage;
      loadedPageType = nextPage ? type : null;
    } catch (error) {
      if (requestId !== pageLoadSequence) return;
      console.error("Не удалось загрузить экран", error);
      pageError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      loadedPage = null;
    } finally {
      if (requestId === pageLoadSequence) loadingPage = false;
    }
  }

  function go(type: AppStateType) {
    // Start menu music while we are still inside the user click gesture.
    // Starting it after lazy-loading Teams/PhoneHost is often blocked by browser autoplay policy.
    if (type === AppStateType.Teams || type === AppStateType.PhoneHost || type === AppStateType.MelodyTeams || type === AppStateType.MelodyPhones) startMenuMusic();
    else stopMenuMusic();
    if (type === AppStateType.Teams) appStore.setTeams();
    else if (type === AppStateType.PhoneHost) appStore.setPhoneHost();
    else if (type === AppStateType.Create) appStore.setCreate();
    else if (type === AppStateType.Visuals) appStore.setVisuals();
    else if (type === AppStateType.Analytics) appStore.setAnalytics();
    else if (type === AppStateType.Connect) appStore.setConnect();
    else if (type === AppStateType.MelodyCreate) appStore.setMelodyCreate();
    else if (type === AppStateType.MelodyTeams) appStore.setMelodyTeams();
    else if (type === AppStateType.MelodyPhones) appStore.setMelodyPhones();
  }

  // Screens can change the application state themselves (for example,
  // PhoneHost switches to Game after Initialize). Keep the dynamically
  // loaded component synchronized with that state.
  $effect(() => {
    const type = appState.ty;
    if (type === AppStateType.Home) {
      // Invalidate any pending lazy import after returning to the home screen.
      pageLoadSequence += 1;
      loadingPage = false;
      loadedPage = null;
      return;
    }
    void loadPageFor(type);
  });

  $effect(() => {
    const type = appState.ty;
    if (type !== AppStateType.Teams && type !== AppStateType.PhoneHost && type !== AppStateType.MelodyTeams && type !== AppStateType.MelodyPhones) stopMenuMusic();
  });

  function home() {
    pageLoadSequence += 1;
    loadingPage = false;
    stopMenuMusic();
    appStore.setHome();
    loadedPage = null;
    projectorPage = null;
    pageError = null;
  }

  // v1.15: interactive tour. The screen the person is on, as the tour understands it (it is not shown on projector/phone pages).
  const tourScreen = $derived.by((): TourScreen | "melody" | "other" | null => {
    if (startupChecking || !startupAccepted) return null;
    switch (appState.ty) {
      case AppStateType.Home: return $gameKind === null ? "kind" : $gameKind === "quiz" ? "home" : "melody";
      case AppStateType.Create: return "create";
      case AppStateType.Teams: return "teams";
      case AppStateType.PhoneHost: return "phones";
      case AppStateType.Visuals: return "visuals";
      case AppStateType.MelodyCreate: return "melodyCreate";
      default: return "other";
    }
  });

  // The tour opens the screen of its step by itself (from the list of tours, from "Перейти", at the end of the previous tour).
  function tourNavigate(screen: TourScreen) {
    if (tourScreen === screen) return;
    if (screen === "kind") { home(); gameKind.set(null); return; }
    if (screen === "melodyCreate") { gameKind.set("melody"); home(); go(AppStateType.MelodyCreate); return; }
    gameKind.set("quiz");
    home();
    if (screen === "home") return;
    go(screen === "create" ? AppStateType.Create : screen === "teams" ? AppStateType.Teams : screen === "phones" ? AppStateType.PhoneHost : AppStateType.Visuals);
  }
  registerTourNavigator(tourNavigate);

  onMount(() => {
    const onBeforeUnload = () => closeAuxiliaryWindows();
    window.addEventListener("beforeunload", onBeforeUnload);
    const startHandler = () => startMenuMusic();
    const stopHandler = () => stopMenuMusic();
    window.addEventListener("klark-menu-music-start", startHandler);
    window.addEventListener("klark-menu-music-stop", stopHandler);
    const params = new URLSearchParams(window.location.search);
    const isProjector = params.get("projector") === "1" || params.get("projector") === "game" || params.get("projector") === "teams" || params.get("projector") === "melody";
    // Presence for the standalone server: while this operator page is open the server keeps running; when it is closed the
    // server ends by itself (no Klark.QuizMaster process stays in Task Manager). Projector and phone pages do not count.
    let stopPresence = () => {};
    const isMelodyPhone = !!params.get("melody");
    if (!isProjector && !params.get("join") && !isMelodyPhone) {
      const pageId = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).slice(0, 48);
      const ping = () => { void fetch(`/api/page-ping?id=${encodeURIComponent(pageId)}`, { cache: "no-store", keepalive: true }).catch(() => {}); };
      const bye = () => { try { navigator.sendBeacon(`/api/page-bye?id=${encodeURIComponent(pageId)}`); } catch {} };
      ping();
      const presenceTimer = window.setInterval(ping, 10_000);
      window.addEventListener("pagehide", bye);
      stopPresence = () => { window.clearInterval(presenceTimer); window.removeEventListener("pagehide", bye); };
    }
    try {
      const savedVolume = Number(localStorage.getItem("klark-quizmaster-game-volume"));
      if (Number.isFinite(savedVolume)) gameVolume = Math.max(0, Math.min(1, savedVolume));
    } catch {}
    broadcastCurrentGameVolume();
    let savedTheme = "dark";
    try { savedTheme = localStorage.getItem("klark-quizmaster-theme") ?? "dark"; } catch {}
    applyTheme(!isProjector && savedTheme === "light");
    startupChecking = false;
    startupAccepted = isProjector || !!params.get("join") || isMelodyPhone;

    // Projector is loaded only when explicitly requested. This keeps the normal
    // operator startup independent from the large game/projector module graph.
    if (isMelodyPhone) {
      void import("$pages/MelodyPhone.svelte").then((module) => { projectorPage = module.default; });
      return;
    }
    if (params.get("projector") === "melody") {
      void import("$pages/MelodyProjector.svelte").then((module) => { projectorPage = module.default; });
      return;
    }
    if (params.get("projector") === "game") {
      void import("$pages/GameProjector.svelte").then((module) => { projectorPage = module.default; });
      return;
    }
    if (params.get("projector") === "1" || params.get("projector") === "teams") {
      go(AppStateType.Teams);
      return;
    }
    if (params.get("join")) {
      go(AppStateType.Connect);
    }
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("klark-menu-music-start", startHandler);
      window.removeEventListener("klark-menu-music-stop", stopHandler);
      stopPresence();
      stopMenuMusic();
    };
  });
  $effect(() => {
    const onlyOne = (event: Event) => {
      const playing = event.target as HTMLAudioElement;
      if (!playing.loop) return;
      for (const other of document.querySelectorAll("audio")) if (other !== playing && other.loop) other.pause();
    };
    document.addEventListener("play", onlyOne, true);
    return () => document.removeEventListener("play", onlyOne, true);
  });
</script>

{#if startupChecking}
  <div class="startup-overlay"><div class="startup-card"><h1>Klark.QuizMaster</h1><p>Подготовка программы…</p></div></div>
{:else if !startupAccepted && !new URLSearchParams(window.location.search).get("projector")}
  <div class="startup-overlay">
    <section class="startup-card" role="dialog" aria-modal="true" aria-labelledby="startup-title">
      <div class="startup-kicker">Условия использования</div>
      <h1 id="startup-title">Перед началом работы</h1>
      <p>Сборка программы создана руководителем цифровой студии «Пиксель» и предназначена исключительно для проведения образовательных игр.</p>
      <p>Программа не предназначена для заработка с её помощью. Нарушение этого условия может привести к прекращению выпуска следующих версий.</p>
      <p class="startup-note">Нажмите «Согласен», чтобы продолжить работу с программой. При отказе программа автоматически завершит работу.</p>
      <div class="startup-actions"><button class="btn startup-no" type="button" onclick={rejectStartup}>Не согласен — закрыть программу</button><button class="btn startup-yes" type="button" onclick={() => startupAccepted = true}>Согласен и продолжить</button></div>
    </section>
  </div>
{:else if projectorPage}
  <svelte:component this={projectorPage} />
{:else if appState.ty === AppStateType.Home && $gameKind === null}
  <!-- v1.8: the choice of the game, shown after the terms of use -->
  <main class="kind-select">
    <div style="display:flex;justify-content:center;margin:0 0 1rem"><UpdateButton auto /><SystemCheck /></div>
    <div class="kind-head">
      <div class="logo-mark">KLARK</div>
      <div class="subtitle">QuizMaster</div>
      <h1>Выберите игру</h1>
    </div>
    <div class="kind-cards">
      <button class="kind-card" type="button" data-tour="kind-quiz" onclick={() => gameKind.set("quiz")}>
        <span class="kind-icon">🧠</span>
        <b>Викторина</b>
        <small>Вопросы с вариантами ответов, текстовые ответы, туры, командная игра и игра с телефонов.</small>
      </button>
      <button class="kind-card" type="button" onclick={chooseMelody}>
        <span class="kind-icon">🎵</span>
        <b>Угадай мелодию</b>
        <small>Играет фрагмент песни, а участники наперегонки угадывают название или исполнителя.</small>
      </button>
    </div>
    <div class="version-badge">v{APP_VERSION}</div>
  </main>
{:else if appState.ty === AppStateType.Home}
  <main class="main">
    <section class="left">
      <div class="logo-mark">KLARK</div>
      <div class="subtitle">QuizMaster</div>
      <div class="kind-current">{$gameKind === "melody" ? "🎵 Угадай мелодию" : "🧠 Викторина"}</div>
      <button class="kind-switch" type="button" onclick={() => gameKind.set(null)}>↩ Сменить игру</button>
      <div class="version-badge">v{APP_VERSION}<button class="dev-trigger" type="button" aria-label="Доступ разработчика" title="Доступ разработчика" onclick={() => developerModal = true}>?</button></div>
    </section>

    {#if $gameKind === "melody"}
    <section class="actions" aria-label="Выбор режима игры">
      <button class="action" onclick={() => go(AppStateType.MelodyTeams)}>
        <span class="action-icon">👑</span>
        <span><b>Командная игра</b><small>Команды жмут кнопки, а вы засчитываете ответы</small></span>
      </button>
      <button class="action" onclick={() => go(AppStateType.MelodyPhones)}>
        <span class="action-icon">▶</span>
        <span><b>Игра с телефонами</b><small>Участники жмут кнопку и печатают ответ на своих телефонах</small></span>
      </button>
      <button class="action" onclick={() => go(AppStateType.MelodyCreate)}>
        <span class="action-icon">✎</span>
        <span><b>Создать пак мелодий</b><small>Соберите свой пак из аудиофайлов</small></span>
      </button>
      <button class="action" onclick={() => go(AppStateType.Visuals)}>
        <span class="action-icon">🎨</span>
        <span><b>Создание визуала игры</b><small>Создавайте и сохраняйте темы оформления</small></span>
      </button>
    </section>
    {:else}
    <section class="actions" data-tour="home-actions" aria-label="Выбор режима игры">
      <button class="action" data-tour="action-teams" onclick={() => go(AppStateType.Teams)}>
        <span class="action-icon">👑</span>
        <span><b>Командная игра</b><small>Играйте командами без телефонов и Интернета</small></span>
      </button>
      <button class="action" data-tour="action-phones" onclick={() => go(AppStateType.PhoneHost)}>
        <span class="action-icon">▶</span>
        <span><b>Игра с телефонами</b><small>Участники отвечают со своих телефонов</small></span>
      </button>
      <button class="action" data-tour="action-create" onclick={() => go(AppStateType.Create)}>
        <span class="action-icon">✎</span>
        <span><b>Создать викторину</b><small>Создайте собственную викторину</small></span>
      </button>
      <button class="action" data-tour="action-visuals" onclick={() => go(AppStateType.Visuals)}>
        <span class="action-icon">🎨</span>
        <span><b>Создание визуала игры</b><small>Создавайте и сохраняйте темы оформления вопросов</small></span>
      </button>
    </section>
    {/if}
  </main>
{:else if loadingPage}
  <div class="status">Загрузка экрана…</div>
{:else if pageError}
  <div class="error-screen">
    <h1>Не удалось открыть экран</h1>
    <p>{pageError}</p>
    <button onclick={home}>Вернуться в главное меню</button>
  </div>
{:else if loadedPage}
  {#if loadedPageType === AppStateType.Game}
    <!-- The game screen is shown only while there are game data. When the operator leaves the game, the screen is not
         created a second time without data (that made the views fail with "t.gameData is undefined"). -->
    {#if appState.ty === AppStateType.Game && appState.gameData}
      <svelte:component this={loadedPage} gameData={stableGameData} />
    {:else}
      <div class="status" role="status">{appState.ty === AppStateType.Game ? "Восстанавливаем игровую сессию…" : "Подготовка…"}</div>
    {/if}
  {:else}
    <svelte:component this={loadedPage} />
  {/if}
{:else}
  <div class="status">Подготовка…</div>
{/if}


<GlobalDialog />
<ResourceAuthModal bind:visible={developerModal} mode="developer" bind:error={developerError} onSubmit={submitDeveloper} onCancel={() => { developerModal = false; developerError = ""; }} />

<audio bind:this={menuMusic} src="/media/Colorful-Flowers(chosic.com).mp3" loop preload="auto" aria-hidden="true"></audio>
{#if menuMusicBlocked && !new URLSearchParams(window.location.search).get("projector") && !new URLSearchParams(window.location.search).get("join") && (appState.ty === AppStateType.Teams || appState.ty === AppStateType.PhoneHost || appState.ty === AppStateType.MelodyTeams || appState.ty === AppStateType.MelodyPhones)}
  <button class="music-unlock" type="button" onclick={startMenuMusic}>▶ Включить музыку меню</button>
{/if}

<LoadProgress />
{#if !new URLSearchParams(window.location.search).get("projector") && !new URLSearchParams(window.location.search).get("join") && !new URLSearchParams(window.location.search).get("melody")}
  <div class="game-volume-control" data-tour="volume" title="Общая громкость игры">
    <span aria-hidden="true">🔊</span>
    <input type="range" min="0" max="100" step="1" value={Math.round(gameVolume * 100)} aria-label="Громкость игры" oninput={(e) => setGameVolume(Number((e.currentTarget as HTMLInputElement).value) / 100)} />
    <span class="game-volume-value">{Math.round(gameVolume * 100)}%</span>
  </div>
  <button class="theme-toggle" type="button" data-tour="theme-toggle" onclick={toggleTheme} aria-label={lightTheme ? "Включить тёмную тему" : "Включить светлую тему"} title={lightTheme ? "Тёмная тема" : "Светлая тема"}>{lightTheme ? "🌙" : "☀️"}</button>
  <button class="theme-toggle perf-toggle" type="button" onclick={cyclePerfMode} aria-label={perfModeTitle} title={perfModeTitle}>{perfMode === "auto" ? "⚙️" : perfMode === "lite" ? "⚡" : "✨"}</button>
  <TourLauncher screen={tourScreen} />
  <TourOverlay screen={tourScreen} />
{/if}

<style>
  .startup-overlay{position:fixed;inset:0;z-index:100000;display:grid;place-items:center;padding:1.5rem;background:rgba(0,0,0,.78);backdrop-filter:blur(8px);box-sizing:border-box}.startup-card{width:min(44rem,94vw);padding:2rem;border-radius:1.2rem;background:var(--surface);color:var(--text-primary);border:1px solid var(--surface-light);box-shadow:0 20px 70px rgba(0,0,0,.45)}.startup-card h1{margin:.25rem 0 1rem}.startup-card p{line-height:1.55}.startup-kicker{font-size:.75rem;text-transform:uppercase;letter-spacing:.12em;opacity:.65;font-weight:800}.startup-note{opacity:.75}.startup-actions{display:flex;justify-content:flex-end;gap:.7rem;flex-wrap:wrap;margin-top:1.4rem}.startup-no,.startup-yes{padding:.8rem 1rem}.startup-yes{background:var(--primary);color:#fff}.main{min-height:100%;height:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:4rem;padding:2rem;background:var(--app-background);background-image:var(--app-background-pattern);overflow:auto}
  .left{text-align:center;min-width:18rem}.logo-mark{font-size:4.2rem;font-weight:900;letter-spacing:.12em;color:var(--primary)}.subtitle{font-size:1.8rem;color:var(--text-secondary);letter-spacing:.18em;text-transform:uppercase}.version-badge{margin-top:1rem;opacity:.7;font-size:.8rem;display:inline-flex;align-items:center;gap:.25rem}.dev-trigger{width:1.1rem;height:1.1rem;border:1px solid currentColor;border-radius:50%;background:transparent;color:inherit;font-size:.7rem;line-height:1;cursor:pointer;padding:0;opacity:.8}
  .actions{width:min(34rem,90vw)}.action{width:100%;display:flex;align-items:center;gap:1rem;padding:1rem 1.15rem;margin:.75rem 0;border:2px solid var(--btn-border-color);border-radius:1rem;background:var(--surface);color:var(--text-primary);text-align:left;cursor:pointer;transition:.18s}.action:hover{border-color:var(--primary);transform:translateY(-1px)}.action-icon{width:3.2rem;height:3.2rem;display:grid;place-items:center;flex:0 0 3.2rem;border-radius:.7rem;background:var(--surface-light);font-size:1.5rem}.action b{display:block;font-size:1.25rem}.action small{display:block;margin-top:.25rem;color:var(--text-secondary);font-size:.9rem;line-height:1.3}
  .game-volume-control{position:fixed;left:.8rem;bottom:.8rem;z-index:10001;display:flex;align-items:center;gap:.45rem;padding:.38rem .6rem;border:1px solid var(--btn-border-color);border-radius:.7rem;background:var(--surface);color:var(--text-primary);box-shadow:0 4px 16px rgba(0,0,0,.16);font-size:.8rem}.game-volume-control input{width:110px;accent-color:var(--primary);cursor:pointer}.game-volume-value{min-width:2.7rem;text-align:right;font-variant-numeric:tabular-nums}.music-unlock{position:fixed;right:4rem;bottom:.8rem;z-index:10000;border:1px solid var(--btn-border-color);background:var(--surface);color:var(--text-primary);border-radius:.7rem;padding:.65rem .9rem;cursor:pointer}.status,.error-screen{height:100%;display:grid;place-content:center;text-align:center;padding:2rem;background:var(--app-background);color:var(--text-primary)}.error-screen p{max-width:42rem;white-space:pre-wrap;color:var(--text-secondary)}.error-screen button,.back-button{border:1px solid var(--btn-border-color);background:var(--surface);color:var(--text-primary);border-radius:.6rem;padding:.65rem 1rem;cursor:pointer}.back-button{position:fixed;left:.8rem;bottom:.8rem;z-index:9999;max-width:calc(100vw - 5rem);white-space:nowrap}.theme-toggle{position:fixed;right:.8rem;bottom:.8rem;z-index:9999;width:2.65rem;height:2.65rem;border:1px solid var(--btn-border-color);border-radius:50%;background:var(--surface);color:var(--text-primary);cursor:pointer;font-size:1.1rem}
  @media(max-width:48rem){.back-button{bottom:4.5rem}.main{flex-direction:column;gap:1rem}.logo-mark{font-size:3rem}.subtitle{font-size:1.2rem}.left{min-width:0}}
  .perf-toggle{right:4.1rem}
  .kind-select{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2rem;padding:2rem;box-sizing:border-box;text-align:center}
  .kind-head h1{margin:1rem 0 0;font-size:clamp(1.6rem,4vw,2.4rem)}
  .kind-cards{display:flex;gap:1.5rem;flex-wrap:wrap;justify-content:center;width:min(62rem,94vw)}
  .kind-card{flex:1 1 18rem;max-width:28rem;display:flex;flex-direction:column;align-items:center;gap:.7rem;padding:2rem 1.5rem;border:2px solid var(--btn-border-color);border-radius:1.2rem;background:var(--btn-background);color:var(--text-primary);cursor:pointer;transition:transform .15s,border-color .15s,background-color .15s}
  .kind-card:hover,.kind-card:focus-visible{transform:translateY(-4px);border-color:var(--primary);background:var(--surface)}
  .kind-card b{font-size:1.6rem}
  .kind-card small{opacity:.75;font-size:1rem;line-height:1.45}
  .kind-icon{font-size:4rem;line-height:1}
  .kind-current{margin-top:.6rem;font-size:1.2rem;font-weight:700}
  .kind-switch{margin-top:.6rem;padding:.4rem .9rem;border:1px solid var(--btn-border-color);border-radius:.6rem;background:transparent;color:var(--text-primary);cursor:pointer}
  .kind-switch:hover{background:var(--surface)}
  .action--soon{opacity:.55;cursor:not-allowed}
  .kind-lock{opacity:.9!important;font-weight:700;font-size:.9rem!important}
</style>
