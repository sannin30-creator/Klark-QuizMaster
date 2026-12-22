<script lang="ts">
  import ProjectorFullscreenButton from "$components/ProjectorFullscreenButton.svelte";
  import { isTauriDesktop, moveToSecondScreen, openOrFocusProjector } from "$lib/utils/projectorWindow";
  import { PHONE_MAX_PLAYERS } from "$lib/constants";
  import { measureQuestionAudio } from "$lib/utils/audioDuration";
  import ConcertSetupModal from "$components/ConcertSetupModal.svelte";
  import { concertSetup } from "$stores/concertStore";
  import { concertTotal, describeParts, estimateQuiz, formatApproxTime, measureConcert, quizFromPack, type Estimate } from "$lib/utils/gameDuration";
  import { get } from "svelte/store";
  import { slide } from "svelte/transition";
  import { ClientMessage, errorText, ServerError } from "$api/models";
  import type { CreateDataRuntime, CreateData } from "$api/models";
  import { createHttp, detectNetwork, getNetworkInfo } from "$lib/api/http";
  import { loadQuizBlob } from "$lib/utils/format";
  import { errorTitle } from "$lib/versions";
  import { acceptUpload } from "$lib/utils/file";
  import { imageStore, type StoredImage } from "$stores/imageStore";
  import { mediaStore, type StoredMedia } from "$stores/mediaStore";
  import { errorDialog } from "$stores/dialogStore.svelte.ts";
  import stateContext from "$lib/context/state";
  import socketContext from "$lib/context/socket";
  import Back from "$assets/icons/back.svg?component";
  import Play from "$assets/icons/play.svg?component";
  import { saveHostScriptDoc } from "$lib/utils/hostScript";
  import QRCode from "qrcode";


  const appState = stateContext.get();
  const socket = socketContext.get();
  let loadedQuiz = $state<CreateDataRuntime | null>(null);
  let fileName = $state("");
  let status = $state("Загрузите готовую викторину .quizler, чтобы запустить игру с телефонами.");
  let networkStage = $state<"choice" | "diagnostics" | "pc-hotspot" | "phone-hotspot" | "unsupported" | "ready">("choice");
  let activeStep = $state("");
  let steps = $state<{ id: string; title: string; detail: string; ok: boolean }[]>([]);
  let networkError = $state("");
  let networkName = $state<string | null>(null);
  let networkPassword = $state<string | null>(null);
  let networkAddress = $state("");
  let networkPort = $state<number>(Number(window.location.port) || (window.location.protocol === "https:" ? 443 : 80));
  let networkConnection = $state("");
  let pcHotspotAttempted = $state(false);
  let loading = $state(false);
  let operatorRevealResults = $state(false);
  let operatorRevealRounds = $state<Record<string, boolean>>({});
  let phoneGameMode = $state<"classic" | "speed">("classic");
  // Credentials are intentionally entered by the operator: browsers cannot
  // safely read the password of the currently active Windows Wi-Fi network.
  let wifiQrSsid = $state("");
  let wifiQrPassword = $state("");
  let wifiQrPreview = $state("");
  let phoneProjectorWindow: Window | null = null;
  let concertVisible = $state(false);
  // Phone games take up to 30 participants regardless of the limit saved in the quiz (that limit is for the editor).
  let phoneMaxPlayers = $state(PHONE_MAX_PLAYERS);
  function normalizePhoneMaxPlayers() {
    const n = Math.round(Number(phoneMaxPlayers));
    phoneMaxPlayers = Math.min(PHONE_MAX_PLAYERS, Math.max(1, Number.isFinite(n) ? n : PHONE_MAX_PLAYERS));
  }
  function escapeWifiQr(value: string) { return value.replace(/([\\;,:])/g, "\\$1"); }
  $effect(() => {
    const ssid = wifiQrSsid.trim();
    const password = wifiQrPassword;
    if (!ssid) { wifiQrPreview = ""; return; }
    const payload = `WIFI:T:${password ? "WPA" : "nopass"};S:${escapeWifiQr(ssid)};P:${escapeWifiQr(password)};;`;
    void QRCode.toDataURL(payload, { width: 220, margin: 2, errorCorrectionLevel: "M" })
      .then((url) => { wifiQrPreview = url; })
      .catch(() => { wifiQrPreview = ""; });
  });
  function startSetupMusic(){ /* Audio is projector-only. */ }
  function stopSetupMusic(){ /* Audio is projector-only. */ }

  let concertDurations = $state<Record<string, number>>({});
  $effect(() => {
    const setup = $concertSetup;
    let alive = true;
    void measureConcert(setup).then((value) => { if (alive) concertDurations = value; });
    return () => { alive = false; };
  });
  const phoneEstimate = $derived.by((): Estimate => {
    if (!loadedQuiz) return { seconds: 0, parts: [] };
    const data = quizFromPack(loadedQuiz.questions ?? [], loadedQuiz.blocks ?? [], loadedQuiz.no_block_settings);
    const keys = [...new Set(data.questions.map((q) => q.block ?? "__main__"))];
    const blockOf = (key: string): any => (loadedQuiz?.blocks ?? []).find((b: any) => b.id === key) ?? loadedQuiz?.no_block_settings;
    return estimateQuiz({
      ...data, mode: "phones", speed: phoneGameMode === "speed", teams: 10,
      startSlide: !!(loadedQuiz as any).start_slide_enabled,
      reveal: (key) => operatorRevealResults && !!operatorRevealRounds[key],
      intermediate: (key) => !!blockOf(key)?.show_intermediate_results,
      finalResults: (loadedQuiz as any).show_intermediate_results_at_end !== false,
      concertSeconds: $concertSetup.enabled ? concertTotal(concertDurations, keys) : 0
    });
  });

  const estimatedPhoneGameTime = $derived(formatApproxTime(phoneEstimate.seconds));

  function phoneModeRules() {
    if (phoneGameMode === "speed") return [
      "Все участники отвечают со своих телефонов одновременно.",
      "На вопрос даётся установленное время. Каждый участник может нажать кнопку ответа на своём телефоне.",
      "Баллы получают только правильные ответы — в порядке их поступления на сервер.",
      "Первый правильный ответ получает 100% стоимости вопроса, второй — 50%, третий — 25%, затем 12,5%, 6,25% и так далее.",
      "Баллы округляются до целого числа. Неправильный ответ не получает баллов.",
      "Когда время заканчивается или все участники ответили, начинается следующий вопрос."
    ];
    return [
      "Все участники отвечают со своих телефонов одновременно.",
      "На каждый вопрос даётся установленное время на ответ.",
      "Каждый участник выбирает или вводит свой ответ и отправляет его с телефона.",
      "После завершения вопроса ответы проверяются, начисляются баллы и показывается результат.",
      "Правильность и начисление баллов зависят от настроек вопросов и туров.",
      "Когда время заканчивается или все участники ответили, начинается следующий вопрос."
    ];
  }

  const labels: Record<string, string> = {
    windows: "Определение Windows",
    adapters: "Поиск сетевых адаптеров",
    network: "Определение подключения к локальной сети",
    port: "Проверка игрового порта",
    create: "Создание собственной сети"
  };

  async function importQuiz() {
    const file: File | null = await acceptUpload(".quizler");
    if (!file) return;
    try {
      loadedQuiz = await loadQuizBlob(file);
      operatorRevealResults = false;
      operatorRevealRounds = {};
      fileName = file.name;
      status = `Викторина «${loadedQuiz.name}» готова к запуску. Вопросов: ${loadedQuiz.questions.length}.`;
    } catch (e) {
      console.error("Ошибка загрузки викторины для игры с телефонами", e);
      errorDialog(errorTitle(e, "Не удалось открыть викторину"), e instanceof Error ? e.message : "Файл викторины повреждён или имеет неверный формат");
    }
  }

  function resetNetwork() {
    networkStage = "choice"; activeStep = ""; steps = []; networkError = "";
    networkName = null; networkPassword = null; networkAddress = ""; networkPort = Number(window.location.port) || (window.location.protocol === "https:" ? 443 : 80); networkConnection = ""; pcHotspotAttempted = false; wifiQrSsid = ""; wifiQrPassword = "";
  }

  async function prepareNetwork() {
    networkStage = "diagnostics";
    networkError = "";
    steps = [];
    networkName = null;
    networkPassword = null;
    networkAddress = "";
    networkConnection = "";

    try {
      activeStep = "windows";
      steps = [...steps, { id: "windows", title: labels.windows, detail: "Windows 10/11 проверяется…", ok: true }];

      activeStep = "adapters";
      const detected = await detectNetwork();
      steps = [...steps, {
        id: "adapters", title: labels.adapters,
        detail: detected.interfaces.length
          ? detected.interfaces.map(i => `${i.connection}: ${i.name}`).join("; ")
          : (detected.wifi_adapter ? "Wi‑Fi адаптер обнаружен, но активной сети пока нет" : "Wi‑Fi адаптер не обнаружен"),
        ok: detected.interfaces.length > 0 || detected.wifi_adapter
      }];

      activeStep = "network";
      if (detected.local_network && detected.address) {
        networkAddress = detected.address;
        const info = await getNetworkInfo();
        networkPort = info.port || networkPort;
        networkConnection = detected.connection ?? "Сеть";
        steps = [...steps, { id: "network", title: labels.network, detail: `${networkConnection} · IP компьютера: ${networkAddress}`, ok: true }];
        activeStep = "port";
        steps = [...steps, { id: "port", title: labels.port, detail: "Локальный игровой сервер уже запущен и доступен на этом ПК.", ok: true }];
        activeStep = "";
        networkStage = "ready";
        return;
      }

      steps = [...steps, { id: "network", title: labels.network, detail: detected.detail, ok: false }];
      activeStep = "";

      if (!detected.wifi_adapter) {
        networkError = "На этом компьютере не обнаружен Wi‑Fi адаптер. Для игры с телефонами требуется локальная Wi‑Fi сеть.";
        networkStage = "unsupported";
        return;
      }

      if (!pcHotspotAttempted) {
        pcHotspotAttempted = true;
        networkStage = "pc-hotspot";
        openWindowsHotspot();
        return;
      }

      // The user already tried the Windows hotspot and it did not produce a
      // reachable local address. Offer the phone-as-access-point fallback.
      networkStage = "phone-hotspot";
    } catch (e) {
      networkError = e instanceof Error ? e.message : "Не удалось выполнить сетевую диагностику";
      activeStep = "";
      networkStage = "phone-hotspot";
    }
  }

  function openWindowsDisplaySettings() {
    try {
      const win = window.open("ms-settings:display", "_blank");
      if (!win) window.location.href = "ms-settings:display";
    } catch {
      try { window.location.href = "ms-settings:display"; } catch {}
    }
  }

  function openPhoneProjector() {
    try {
      // The real projector page is opened at once (it shows the quiz title and "Готово к запуску" until the game exists),
      // instead of an empty window with the text "Подготовка экрана проектора…". If it is already open, it is only focused.
      const opened = openOrFocusProjector(`${window.location.origin}${window.location.pathname}?projector=game&pretitle=${encodeURIComponent(loadedQuiz?.name ?? "Klark.QuizMaster")}`);
      if (!opened) { errorDialog("Не удалось открыть проектор", "Разрешите всплывающие окна для Klark.QuizMaster."); return; }
      phoneProjectorWindow = opened.win;
      if (opened.created) void moveToSecondScreen(opened.win);
    } catch (e) { errorDialog("Не удалось открыть проектор", e instanceof Error ? e.message : "Неизвестная ошибка"); }
  }

  function navigatePhoneProjector(id: string, token: string, config: any, wifi?: { ssid: string; password: string }) {
    const url = `${window.location.origin}${window.location.pathname}?projector=game&pretitle=${encodeURIComponent(loadedQuiz?.name ?? "Klark.QuizMaster")}`;
    try {
      const snapshot = { gameData: { id, token, config, host: true }, gameState: "Lobby", question: null, players: [], scores: {}, timerMs: 0, answeredPlayers: [], hostRoundReveal: null, blockFinished: null, wifi };
      localStorage.setItem("klark-quizmaster-online-game", JSON.stringify(snapshot));
      if (isTauriDesktop()) {
        // The installed program: the native projector window is (re)loaded with the real projector page
        const opened = openOrFocusProjector(url, { reload: true });
        if (opened) phoneProjectorWindow = opened.win;
        return;
      }
      const win = (phoneProjectorWindow && !phoneProjectorWindow.closed) ? phoneProjectorWindow : window.open("about:blank", "klark-quizmaster-online-projector", "popup=yes,width=1600,height=900");
      if (!win) { errorDialog("Не удалось запустить проектор", "Разрешите всплывающие окна для Klark.QuizMaster."); return; }
      phoneProjectorWindow = win;
      win.location.href = url;
      // Тот же механизм выбора второго монитора, что и в «Командной игре».
      void (async () => {
        try {
          const getScreenDetails = (window as any).getScreenDetails as (() => Promise<any>) | undefined;
          if (!getScreenDetails || win.closed) return;
          const details = await getScreenDetails();
          const current = details.currentScreen;
          const target = details.screens.find((screen: any) => screen !== current) ?? details.screens.find((screen: any) => !screen.isPrimary);
          if (target && !win.closed) {
            try { win.moveTo(Math.round(target.left), Math.round(target.top)); win.resizeTo(Math.round(target.width), Math.round(target.height)); win.focus(); } catch {}
          }
        } catch (e) { console.debug("Автоматическое определение второго экрана недоступно", e); }
      })();
      try { win.focus(); } catch {}
    } catch (e) { errorDialog("Не удалось запустить проектор", e instanceof Error ? e.message : "Неизвестная ошибка"); }
  }

  async function retryAfterPcHotspot() {
    await prepareNetwork();
  }

  async function checkPhoneHotspot() {
    await prepareNetwork();
  }

  function exportPhoneHostScript() {
    if (!loadedQuiz) {
      errorDialog("Сценарий для ведущего", "Сначала загрузите викторину .quizler.");
      return;
    }
    saveHostScriptDoc(loadedQuiz as any, get(imageStore), get(mediaStore), {
      mode: "standard",
      operatorRevealResults,
      operatorRevealRounds,
      showRoundResultsAtEnd: true,
    });
  }

  async function startPhoneGame() {
    startSetupMusic();
    if (!loadedQuiz || !networkAddress) return;
    // Open/reuse the projector directly from the user's click. This keeps the
    // browser popup inside a user gesture and guarantees that the connection
    // instructions are already visible while the game session is being created.
    openPhoneProjector();
    loading = true;
    status = "Подготовка игры и подключение к локальному серверу…";
    try {
      const data: CreateData = {
        ...loadedQuiz,
        phone_game_mode: phoneGameMode,
        max_players: Math.min(PHONE_MAX_PLAYERS, Math.max(1, Math.round(Number(phoneMaxPlayers)) || PHONE_MAX_PLAYERS)),
        // A reference to a theme that is not inside the quiz is rejected by the server: drop it.
        default_theme_id: loadedQuiz.themes.some((theme) => theme.id === loadedQuiz?.default_theme_id) ? loadedQuiz.default_theme_id : null,
        // Keep the existing operator controls for the live game. The host
        // script itself is generated from the saved quiz settings below.
        blocks: loadedQuiz.blocks.map((block) => ({
          ...block,
          theme_id: block.theme_id && loadedQuiz?.themes.some((theme) => theme.id === block.theme_id) ? block.theme_id : null,
          show_correct_answers: operatorRevealResults && !!operatorRevealRounds[block.id]
        }))
      };
      const images: StoredImage[] = get(imageStore);
      const media: StoredMedia[] = get(mediaStore);
      // A question with music lasts exactly as long as the music: the length of every such file is measured here and
      // sent to the server, which runs the timer of the phone game.
      status = "Измеряем длину музыки в вопросах…";
      const lengths = await measureQuestionAudio(data.questions as any, media as any);
      data.questions = data.questions.map((question) => {
        const ms = question.audio ? lengths[question.audio.uuid] : undefined;
        return ms && question.audio ? { ...question, audio: { ...question.audio, duration_ms: ms }, answer_time: ms } : question;
      });
      status = "Подготовка игры и подключение к локальному серверу…";
      const uuid = await createHttp(data, images, media, (event) => {
        if (event.lengthComputable) status = `Загрузка викторины: ${Math.round(event.loaded / event.total * 100)}%`;
      });
      status = "Пак загружен. Создаём игровую сессию…";
      const { id, token, config } = await socket.send({ ty: ClientMessage.Initialize, uuid });
      status = "Игровая сессия создана.";
      // The projector is navigated only after the real phone-game session exists.
      // This removes the race with stale localStorage/BroadcastChannel state.
      navigatePhoneProjector(id, token, config, {
        ssid: wifiQrSsid.trim(),
        password: wifiQrPassword
      });
      appState.setGame({ id, token, config, host: true, wifi: { ssid: wifiQrSsid.trim(), password: wifiQrPassword } });
    } catch (error) {
      console.error("Не удалось запустить игру с телефонами", error);
      // The projector window was opened before the game existed. Do not leave it as an empty "about:blank" page.
      try { if (phoneProjectorWindow && !phoneProjectorWindow.closed && phoneProjectorWindow.location.href === "about:blank") phoneProjectorWindow.close(); } catch {}
      if (error instanceof Error) errorDialog("Не удалось запустить игру", error.message);
      else errorDialog("Не удалось запустить игру", errorText[error as ServerError]);
    } finally { loading = false; }
  }

  function backFromNetwork() {
    resetNetwork();
  }

  function openWindowsHotspot() {
    try {
      window.open("ms-settings:network-mobilehotspot", "_blank");
    } catch {
      window.open("ms-settings:network-status", "_blank");
    }
  }
</script>

<main class="page page--middle page--overflow" transition:slide|global onpointerdown={startSetupMusic}>

  <section class="card">
    {#if networkStage === "choice"}
      <header>
        <button class="btn btn--icon" onclick={appState.setHome}><Back /><span>Назад</span></button>
        <div><p class="eyebrow">Режим ведущего</p><h1>📱 Игра с телефонами</h1><p>Интернет для игры не требуется. Программа сама найдёт доступный локальный адрес компьютера.</p></div>
      </header>
      <div class="steps">
        <div><strong>1.</strong><span>Выберите готовую викторину</span></div>
        <button class="btn start" data-tour="phones-load" onclick={importQuiz}>📂 Открыть викторину .quizler</button>
        {#if loadedQuiz}
          <div class="loaded" data-tour="phones-loaded"><b>✓ {loadedQuiz.name}</b><span>{fileName}</span><span>{loadedQuiz.questions.length} вопросов</span></div>
          <div><strong>2.</strong><span>Нажмите «Начать». Сначала программа проверит существующую локальную сеть. Если её нет — попробует точку доступа ноутбука, а затем предложит использовать телефон как точку доступа.</span></div>
          <button class="btn start launch" data-tour="phones-begin" onclick={prepareNetwork} disabled={loading}><Play /> ▶ Начать игру с телефонами</button>
        {:else}<div class="hint">{status}</div>{/if}
      </div>
    {:else if networkStage === "diagnostics"}
      <header><button class="btn btn--icon" onclick={backFromNetwork}>← Назад</button><div><p class="eyebrow">Подготовка подключения телефонов</p><h1>🔍 Сетевая диагностика</h1><p>Проверка выполняется по этапам. Текущий этап всегда виден ниже — если программа зависнет, будет понятно, на чём именно.</p></div></header>
      <div class="diagnostics">
        {#each steps as item}
          <div class="diag" class:error={!item.ok}><span>{item.ok ? "✓" : "✕"}</span><div><b>{item.title}</b><small>{item.detail}</small></div></div>
        {/each}
        {#if activeStep}<div class="diag active"><span class="pulse">●</span><div><b>{labels[activeStep] ?? "Выполняется проверка…"}</b><small>Пожалуйста, подождите…</small></div></div>{/if}
      </div>
    {:else if networkStage === "pc-hotspot"}
      <header><button class="btn btn--icon" onclick={backFromNetwork}>← Назад</button><div><p class="eyebrow">Шаг 2 из 3</p><h1>📡 Пробуем создать сеть на ноутбуке</h1></div></header>
      <div class="result">
        <b>Wi‑Fi адаптер найден.</b>
        <p>Сейчас открыта настройка «Мобильная точка доступа» Windows.</p>
        <ol>
          <li>Включите <b>«Мобильный хот-спот»</b>.</li>
          <li>Подключите телефоны участников к этой сети.</li>
          <li>Вернитесь в Klark.QuizMaster и нажмите <b>«Проверить ещё раз»</b>.</li>
        </ol>
        <p class="hint">Если Windows сообщит, что хот-спот создать невозможно, это нормально: перейдём к следующему способу — телефон станет точкой доступа.</p>
      </div>
      <div class="choice-row"><button class="btn" onclick={openWindowsHotspot}>⚙ Открыть настройки Windows</button><button class="btn start" onclick={retryAfterPcHotspot} disabled={loading}>↻ Проверить ещё раз</button><button class="btn" onclick={() => networkStage = "phone-hotspot"}>📱 Использовать телефон</button></div>
    {:else if networkStage === "phone-hotspot"}
      <header><button class="btn btn--icon" onclick={backFromNetwork}>← Назад</button><div><p class="eyebrow">Шаг 3 из 3</p><h1>📱 Телефон как точка доступа</h1></div></header>
      <div class="result">
        <b>Используем телефон вместо роутера.</b>
        <ol>
          <li>На телефоне преподавателя включите <b>«Точку доступа Wi‑Fi»</b>.</li>
          <li>Подключите <b>ноутбук</b> к этой сети.</li>
          <li>При необходимости подключите к ней телефоны участников.</li>
          <li>Вернитесь сюда и нажмите <b>«Проверить подключение»</b>.</li>
        </ol>
        <p>Интернет для игры не нужен. Телефон здесь работает только как локальная Wi‑Fi точка доступа.</p>
      </div>
      <div class="choice-row"><button class="btn start" onclick={checkPhoneHotspot} disabled={loading}>🔄 Проверить подключение</button><button class="btn" onclick={() => networkStage = "pc-hotspot"}>↩ Вернуться к попытке с ноутбука</button></div>
      {#if networkError}<div class="result error"><b>{networkError}</b></div>{/if}
    {:else if networkStage === "unsupported"}
      <header><button class="btn btn--icon" onclick={backFromNetwork}>← Назад</button><div><p class="eyebrow">Режим с телефонами недоступен</p><h1>⚠ Нет Wi‑Fi адаптера</h1></div></header>
      <div class="result error"><b>Данный тип игры на этом ПК недоступен.</b><p>На компьютере не обнаружен Wi‑Fi модуль, а локальная сеть через роутер не найдена.</p><p>Выберите режим <b>«Командная игра»</b>, если хотите провести игру без подключения телефонов.</p></div>
    {:else if networkStage === "ready"}
      <header><button class="btn btn--icon" onclick={backFromNetwork}>← Назад</button><div><p class="eyebrow">Сеть готова</p><h1>✓ Можно подключать телефоны</h1></div></header>
      <div class="result ready" data-tour="phones-ready">
        {#if networkName}<p><b>Сеть:</b> {networkName}</p><p><b>Пароль:</b> {networkPassword}</p>{/if}
        <p><b>Подключение:</b> {networkConnection}</p>
        <p><b>IP компьютера:</b> {networkAddress}</p>
        <p><b>Адрес игры:</b> <code>http://{networkAddress}{networkPort === 80 ? "" : `:${networkPort}`}/</code></p>
      </div>
      <div class="wifi-qr-card" data-tour="phones-wifi">
        <h2>📡 QR-код Wi‑Fi</h2>
        <p>Необязательно. Если хотите, чтобы второй QR-код на проекторе сразу подключал телефон к этой Wi‑Fi сети, укажите её название и пароль.</p>
        <div class="wifi-qr-fields">
          <label><span>Название Wi‑Fi сети (SSID)</span><input class="input" bind:value={wifiQrSsid} placeholder="Например: Klark-Quiz" /></label>
          <label><span>Пароль Wi‑Fi</span><input class="input" type="text" bind:value={wifiQrPassword} placeholder="Пароль точки доступа" /></label>
        </div>
        {#if wifiQrPreview}<div class="wifi-qr-preview"><img src={wifiQrPreview} alt="QR-код подключения к Wi-Fi" /><span>Предпросмотр QR-кода сети — он также появится на проекторе после запуска.</span></div>{:else}<p class="hint">Введите SSID сети, чтобы сформировать QR-код Wi-Fi.</p>{/if}
        <small>Windows и браузер не позволяют безопасно прочитать пароль роутера автоматически. Укажите SSID и пароль вручную — без них QR для подключения к Wi-Fi сформировать нельзя.</small>
      </div>

      <div class="phone-mode-card" data-tour="phones-mode">
        <h2>🎮 Режим игры с телефонами</h2>
        <div class="mode-choice">
          <label class:active={phoneGameMode === "classic"}><input type="radio" bind:group={phoneGameMode} value="classic" /> <b>Классический режим</b><small>Текущая логика игры: все участники отвечают на вопрос.</small></label>
          <label class:active={phoneGameMode === "speed"}><input type="radio" bind:group={phoneGameMode} value="speed" /> <b>На скорость</b><small>Первый правильный ответ — 100%, второй — 50%, затем 25%, 12,5% и далее.</small></label>
        </div>
        <label class="phone-max-players"><b>Максимум участников</b> (от 1 до {PHONE_MAX_PLAYERS}): <input class="input" type="number" min="1" max={PHONE_MAX_PLAYERS} step="1" bind:value={phoneMaxPlayers} onchange={normalizePhoneMaxPlayers} /></label>
        <div class="mode-rules"><h3>📖 Как проходит игра</h3><ol>{#each phoneModeRules() as rule}<li>{rule}</li>{/each}</ol><p class="mode-hint">Эти правила будут показаны на проекторе и у ведущего перед началом игры. Переход между слайдами выполняется только кнопкой «Далее».</p></div>
      </div>

      <div class="operator-plan-card" data-tour="phones-operator"><b>Настройки оператора</b><p>Эти параметры выбираются перед запуском и не изменяют сам сохранённый пак.</p>
        <button type="button" class="btn concert-open" onclick={() => (concertVisible = true)}>🎤 Режим концерта{$concertSetup.enabled ? " · включён" : ""}</button>
        {#if loadedQuiz.blocks.length > 0}
          <label><input type="checkbox" bind:checked={operatorRevealResults} /> Показывать правильные ответы</label>
          {#if operatorRevealResults}
            <div class="reveal-rounds"><b>После каких туров показывать правильные ответы:</b>{#each loadedQuiz.blocks as block}<label><input type="checkbox" checked={!!operatorRevealRounds[block.id]} onchange={(event) => operatorRevealRounds = { ...operatorRevealRounds, [block.id]: (event.currentTarget as HTMLInputElement).checked }} /> {block.name}</label>{/each}</div>
          {/if}
        {:else}<p class="mode-hint">Настройки туров недоступны: в паке нет туров.</p>{/if}
      </div>
      <div class="projector-help"><h3>🖥 Экран игры</h3><p>Для второго экрана в Windows включите <b>Расширение этих экранов</b>: <b>Параметры → Система → Дисплей → Несколько дисплеев → Расширить эти экраны</b>. Если экран не включён заранее, он откроется автоматически при запуске игры. Единственная кнопка «Включить экран» находится внизу; при необходимости перенесите окно на второй экран и нажмите <b>F11</b>.</p></div>
      <p class="hint">{status}</p>
      {#if loadedQuiz}<div class="game-time-estimate" role="status" title={describeParts(phoneEstimate)}><div class="game-time-estimate__icon">⏱</div><div><strong>Примерное время игры: {estimatedPhoneGameTime}</strong><span>Расчёт учитывает таймеры, аудио и видео, подводки, показ ответов, таблицы и концерт. Наведите курсор, чтобы увидеть, из чего складывается время. Фактическое время может немного отличаться.</span></div></div>{/if}
      <div class="operator-action-bar" data-tour="phones-actions" aria-label="Основные действия ведущего">
        <button class="btn" onclick={openWindowsDisplaySettings}>⚙ Настройки Windows</button><button class="btn operator-projector" onclick={openPhoneProjector}>🖥 Включить экран</button><ProjectorFullscreenButton />
        <button class="btn" onclick={exportPhoneHostScript} disabled={!loadedQuiz}>📄 Сценарий для ведущего</button>
        <button class="btn start operator-start" onclick={startPhoneGame} disabled={loading}>{loading ? "⏳ Запуск…" : "▶ Запустить игру"}</button>
      </div>
    {/if}
  </section>
</main>

<ConcertSetupModal bind:visible={concertVisible} blocks={(loadedQuiz?.blocks ?? []).map((block) => ({ id: block.id, name: block.name }))} />

<style>
.card{width:min(62rem,100%);padding:2rem;background:var(--surface);border-radius:1rem;box-sizing:border-box}.card header{display:flex;gap:1rem;align-items:flex-start}.card header>div{flex:1}.eyebrow{text-transform:uppercase;opacity:.65;margin:0 0 .3rem}.card h1{margin:.2rem 0 .6rem;font-size:clamp(1.8rem,4vw,3rem)}.steps{display:flex;flex-direction:column;gap:.8rem;margin-top:1.5rem}.steps>div:not(.loaded){display:flex;gap:.6rem;align-items:center;padding:.8rem;background:var(--surface-light);border-radius:.6rem}.steps strong{color:var(--primary)}.loaded{display:flex;gap:.8rem;flex-wrap:wrap;align-items:center;padding:.9rem;background:var(--surface-light);border-radius:.6rem}.loaded span{opacity:.7}.hint{padding:1rem;opacity:.75}.launch{font-size:1.1rem;padding:1rem}.choice-row{display:flex;gap:.8rem;flex-wrap:wrap}.operator-action-bar{position:fixed;left:max(clamp(.5rem,2vw,1.5rem),15rem);right:clamp(.5rem,2vw,1.5rem);bottom:.65rem;z-index:1000;display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:.7rem;padding:.8rem;border:1px solid var(--surface-light);border-radius:.9rem;background:color-mix(in srgb,var(--surface) 96%,transparent);backdrop-filter:blur(10px);box-shadow:0 -8px 24px rgba(0,0,0,.2)}.operator-action-bar .btn{min-height:3rem}.page.page--overflow{padding-bottom:6rem}.operator-start{font-weight:800}.operator-projector{font-weight:700}@media(max-width:48rem){.operator-action-bar{grid-template-columns:1fr}.operator-action-bar .btn{width:100%}}.diagnostics{display:flex;flex-direction:column;gap:.65rem;margin-top:1.5rem}.diag{display:flex;gap:.8rem;align-items:flex-start;padding:.9rem;border-radius:.65rem;background:var(--surface-light)}.diag>span{font-size:1.1rem;min-width:1.2rem}.diag small{display:block;opacity:.7;margin-top:.2rem}.diag.active{border:1px solid var(--primary)}.diag.error{border:1px solid #b44}.pulse{animation:pulse 1s infinite}.result{margin:1.5rem 0;padding:1.2rem;border-radius:.8rem;background:var(--surface-light)}.result.error{border:1px solid #b44}.result.ready{border:1px solid var(--primary)}code{word-break:break-all}.wifi-qr-preview{display:flex;align-items:center;gap:1rem;margin:.8rem 0}.wifi-qr-preview img{width:160px;height:160px;object-fit:contain;background:white;padding:.35rem;border-radius:.5rem}.wifi-qr-preview span{max-width:24rem;font-size:.9rem;opacity:.8}.wifi-qr-card{margin:1rem 0;padding:1rem;background:var(--surface-light);border-radius:.8rem}.wifi-qr-card h2{margin:.1rem 0 .4rem}.wifi-qr-card p{margin:.2rem 0 .8rem;opacity:.75}.wifi-qr-fields{display:grid;grid-template-columns:1fr 1fr;gap:.8rem}.wifi-qr-fields label{display:flex;flex-direction:column;gap:.35rem}.wifi-qr-fields span{font-weight:700}.wifi-qr-card small{display:block;margin-top:.7rem;opacity:.65}.operator-plan-card{margin:1rem 0;padding:1rem;background:var(--surface-light);border-radius:.8rem}.operator-plan-card p{margin:.25rem 0 .7rem;opacity:.7}.operator-plan-card label{display:flex;flex-direction:row;align-items:center;gap:.65rem;margin:.45rem 0;line-height:1.3;cursor:pointer}
  .operator-plan-card label > input[type="checkbox"]{flex:none;display:inline-block;width:1.2rem;height:1.2rem;margin:0}.reveal-rounds{margin-top:.7rem;padding-top:.6rem;border-top:1px solid var(--surface)}.reveal-rounds label{margin:.35rem 0;display:flex;flex-direction:row;align-items:center;gap:.65rem}.result ol{margin:.7rem 0;padding-left:1.4rem}.result li{margin:.45rem 0}.projector-help{margin:1rem 0;padding:1rem 1.1rem;background:var(--surface-light);border-radius:.8rem;line-height:1.5}.projector-help h3{margin:.1rem 0 .4rem}.projector-help p{margin:0;opacity:.8}@keyframes pulse{0%,100%{opacity:.25}50%{opacity:1}}@media(max-width:42rem){.wifi-qr-fields{grid-template-columns:1fr}.card{padding:1rem}.card header{flex-direction:column}.loaded{flex-direction:column;align-items:flex-start}.choice-row{flex-direction:column}.choice-row .btn{width:100%}}

  .phone-mode-card{margin:1rem 0;padding:1.25rem;border:1px solid color-mix(in srgb,var(--primary) 22%,var(--surface-light));border-radius:1rem;background:var(--surface-light)}
  .phone-max-players{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;margin-top:1rem}.phone-max-players input{width:6rem}
  .phone-mode-card h2{margin-top:0}.mode-choice{display:grid;grid-template-columns:1fr 1fr;gap:.7rem}.mode-choice label{display:flex;flex-direction:column;gap:.35rem;padding:1rem;border:1px solid var(--btn-border-color);border-radius:.8rem;background:var(--surface);cursor:pointer}.mode-choice label.active{border-color:var(--primary);box-shadow:0 0 0 1px var(--primary)}.mode-choice input{margin-right:.35rem}.mode-choice small{opacity:.75;line-height:1.4}.mode-rules{margin-top:1rem}.mode-rules ol{margin:.5rem 0;padding-left:1.5rem}.mode-rules li{margin:.35rem 0;line-height:1.4}.mode-hint{opacity:.7}@media(max-width:55rem){.mode-choice{grid-template-columns:1fr}}
.game-time-estimate{display:flex;gap:.8rem;align-items:flex-start;margin:.9rem 0;padding:.85rem 1rem;border:1px solid var(--surface-light);border-radius:.8rem;background:var(--surface-light);text-align:left}.game-time-estimate__icon{font-size:1.35rem;line-height:1}.game-time-estimate strong{display:block}.game-time-estimate span{display:block;margin-top:.25rem;font-size:.86rem;opacity:.7}
</style>
