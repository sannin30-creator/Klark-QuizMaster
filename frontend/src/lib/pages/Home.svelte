<script lang="ts">
  import { slide } from "svelte/transition";

  import GitHub from "$assets/icons/github.svg?component";
  import Edit from "$assets/icons/edit.svg?component";
  import Users from "$assets/icons/crown.svg?component";
  import Phone from "$assets/icons/play.svg?component";
  import Logo from "$assets/icons/logo.svg?component";
  import stateContext from "$lib/context/state";
  import HomeActionButton from "$lib/components/HomeActionButton.svelte";
  import { saveErrorLog, errorLogStore, explainDiagnostic } from "$stores/errorLogStore";
  import { shutdownQuizMaster } from "$lib/api/http";
  import { confirmDialog } from "$stores/dialogStore.svelte.ts";
  import { APP_VERSION } from "$lib/constants";
  import UpdateButton from "$lib/components/UpdateButton.svelte";
  import ResourceAuthModal from "$components/editor/ResourceAuthModal.svelte";
  import { isDeveloperSecret } from "$lib/resourceAuth";

  const appState = stateContext.get();
  let developerModal = $state(false);
  let developerError = $state("");
  let developerAccess = $state(typeof localStorage !== "undefined" && sessionStorage.getItem("klark-developer-access") === "1");
  let diagnosticsExpanded = $state(true);
  let diagnosticsShowAll = $state(false);
  const allDiagnostics = $derived($errorLogStore.filter((entry) => entry.level !== "INFO"));
  const recentDiagnostics = $derived(diagnosticsShowAll ? allDiagnostics.slice().reverse() : allDiagnostics.slice(-8).reverse());
  async function submitDeveloper(value: { secondName: string }) {
    developerError = "";
    const accepted = await isDeveloperSecret(value.secondName);
    if (!accepted) {
      developerError = "Неверный пароль создателя. Проверьте ввод и попробуйте ещё раз.";
      return;
    }
    sessionStorage.setItem("klark-developer-access", "1");
    developerAccess = true;
    developerModal = false;
    // Успешная авторизация должна не просто запоминать доступ, а открывать
    // раздел разработки и редактирования визуальных тем.
    appState.setVisuals();
  }

  async function exitProgram() {
    const ok = await confirmDialog("Выход из Klark.QuizMaster", "Закрыть программу и остановить локальный сервер?");
    if (!ok) return;
    for (const name of ["klark-quizmaster-online-game", "klark-quizmaster-team-game"]) {
      try { const bc = new BroadcastChannel(name); bc.postMessage({ type: "close" }); bc.close(); } catch {}
    }
    try { localStorage.setItem("klark-quizmaster-online-game-close", String(Date.now())); } catch {}
    try { localStorage.setItem("klark-quizmaster-team-game-close", String(Date.now())); } catch {}
    // The server intentionally terminates shortly after acknowledging the request.
    // Do not wait for a fetch response after shutdown has been scheduled.
    void shutdownQuizMaster();
    // The EXE/server is now stopped. A browser window opened by Windows cannot
    // always be closed by script, so replace the page instead of leaving a
    // misleading working UI behind.
    setTimeout(() => {
      try { window.open("", "_self"); window.close(); } catch {}
      try { document.body.innerHTML = '<div style="font-family:Arial,sans-serif;padding:3rem;text-align:center"><h1>Klark.QuizMaster завершён</h1><p>Локальный сервер остановлен. Окно браузера можно закрыть.</p></div>'; } catch {}
    }, 500);
  }
</script>

<main class="main" transition:slide|global>
  <div class="left">
    <div class="logo">
      <Logo style="width: 100%;height: 100%;display: block;" />
    </div>

    <div class="home-tools">
      <button class="btn btn--icon" onclick={appState.setAnalytics}>📊 Аналитика</button>
      <button class="btn btn--icon" onclick={saveErrorLog}>🛠 Сохранить журнал ошибок</button>
      <UpdateButton />
      <button class="btn btn--icon" onclick={exitProgram}>⏻ Выйти из программы</button>
    </div>
    <section class="diagnostic-summary" aria-label="Объяснения ошибок">
      <button class="diagnostic-summary__toggle" onclick={() => diagnosticsExpanded = !diagnosticsExpanded} aria-expanded={diagnosticsExpanded}>
        <span>🧰 Диагностика и объяснение ошибок</span><b>{recentDiagnostics.length}</b><span>{diagnosticsExpanded ? "−" : "+"}</span>
      </button>
      {#if diagnosticsExpanded}
        {#if recentDiagnostics.length === 0}
          <p class="diagnostic-summary__empty">Критических ошибок в сохранённом журнале пока нет. Журнал можно сохранить кнопкой выше.</p>
        {:else}
          <div class="diagnostic-summary__list">
            {#each recentDiagnostics as entry (entry.id)}
              {@const explanation = explainDiagnostic(entry)}
              <details class="diagnostic-item" class:error={entry.level === "ERROR"}>
                <summary><span class="diagnostic-item__level">{entry.level === "ERROR" ? "Ошибка" : "Предупреждение"}</span><b>{explanation.title}</b><small>{new Date(entry.time).toLocaleString("ru-RU")}</small></summary>
                <p><b>Что произошло:</b> {entry.message}</p>
                <p><b>Вероятная причина:</b> {explanation.cause}</p>
                <p><b>Что сделать:</b> {explanation.action}</p>
                {#if entry.details}<details class="diagnostic-technical"><summary>Технические подробности</summary><pre>{entry.details}</pre></details>{/if}
              </details>
            {/each}
          </div>
          {#if allDiagnostics.length > 8}
            <button class="btn btn--icon diagnostic-summary__more" onclick={() => diagnosticsShowAll = !diagnosticsShowAll}>{diagnosticsShowAll ? "Показать только последние 8" : `Показать все события (${allDiagnostics.length})`}</button>
          {/if}
        {/if}
        <button class="btn btn--icon diagnostic-summary__save" onclick={saveErrorLog}>Сохранить полный журнал</button>
      {/if}
    </section>

    <a
      href="https://github.com/jacobtread/Quizler"
      target="_blank"
      rel="noreferrer"
      title="Открыть на GitHub"
      class="btn btn--icon github"
    >
      <GitHub />
      Открыть исходный проект на GitHub
    </a>
  </div>
  <div class="attribution">Сборка программы создана руководителем цифровой студии «Пиксель» и предназначена исключительно для проведения образовательных игр. Программа не предназначена для заработка с её помощью. Нарушение этого условия может привести к прекращению выпуска следующих версий.</div>
  <div class="version-badge">Klark.QuizMaster <b>v{APP_VERSION}</b><button class="dev-trigger" aria-label="">?</button></div>
  <button class="dev-hotspot" aria-label="" onclick={() => developerModal = true}></button>
  <ResourceAuthModal bind:visible={developerModal} mode="developer" bind:error={developerError} onSubmit={submitDeveloper} onCancel={() => { developerModal = false; developerError = ""; }} />

  <div class="actions">
    <HomeActionButton
      icon={Users}
      label="Командная игра"
      description="Играйте командами без телефонов и Интернета"
      onClick={appState.setTeams}
      aria-label="Командная игра"
    />

    <HomeActionButton
      icon={Phone}
      label="Игра с телефонами"
      description="Проведите викторину, участники отвечают со своих телефонов"
      onClick={appState.setPhoneHost}
      aria-label="Игра с телефонами"
    />

    <HomeActionButton
      icon={Edit}
      label="Создать викторину"
      description="Создайте собственную викторину"
      onClick={appState.setCreate}
      aria-label="Создать"
    />
  </div>
</main>

<style>
  .left { position:relative; text-align:center; }
  .dev-hotspot{position:fixed;right:1rem;top:1rem;width:18px;height:18px;opacity:0;border:0;background:transparent;z-index:30;cursor:pointer}.dev-trigger{border:0;background:none;color:inherit;font:inherit;cursor:pointer;margin-left:.25rem;padding:0}.version-badge{position:fixed;right:1rem;top:1rem;padding:.35rem .65rem;border:1px solid color-mix(in srgb,var(--primary) 20%,var(--surface-light));border-radius:999px;background:var(--surface);font-size:.72rem;opacity:.72;box-shadow:0 4px 14px rgba(0,0,0,.08);z-index:20}.version-badge b{opacity:1}.attribution{position:fixed;right:1rem;bottom:1rem;max-width:28rem;padding:.65rem .8rem;border:1px solid var(--surface-light);border-radius:.5rem;background:var(--surface);font-size:.68rem;line-height:1.35;opacity:.72;text-align:left;}

  .logo {
    margin: 1rem auto;
  }

  .home-tools {
    display:flex;
    flex-direction:column;
    gap:.5rem;
    margin:.75rem auto;
  }

  .github {
    display: inline-block;
    padding: 0.75rem;
    border-radius: 0.5rem;
  }

  .main {
    display: flex;
    justify-content: center;
    align-items: center;
    overflow: auto;
    background-color: var(--app-background);
    background-image: var(--app-background-pattern);

    gap: 3rem;
    height: 100%;
  }

  .logo {
    max-width: 16rem;
    padding: 1rem;
    color: var(--logo-fill);
  }

  @media screen and (max-height: 48rem) and (max-width: 52rem) {
    .main {
      justify-content: start;
      align-items: center;
      padding: 1rem 0;
      gap: 1rem;
    }
  }

  @media screen and (max-width: 52rem) {
    .main {
      flex-flow: column;
      gap: 1rem;
    }
  }

  @media screen and (max-width: 32rem) {
    .actions {
      margin: 1rem;
    }
  }

  @media screen and (max-width: 16rem) {
    .logo {
      width: 100%;
      overflow: hidden;
      padding: 0 1rem;
      margin: 0 auto;
    }

    .actions {
      text-align: center;
      margin: 0;
    }

    .github {
      display: none;
    }
  }

  @media screen and (max-height: 48rem) {
    .github {
      display: none;
    }
  }

  @media screen and (max-height: 42rem) {
    .logo {
      height: 6rem;
      max-width: none;
      margin: 0 auto;
      padding: 1rem;
    }

    .main {
      gap: 0;
    }
  }

  @media screen and (max-height: 35rem) {
    .logo {
      display: none;
    }
  }

  .diagnostic-summary{width:min(34rem,100%);margin:1rem auto 0;border:1px solid var(--surface-light);border-radius:.8rem;background:var(--surface);color:var(--text-primary);overflow:hidden;text-align:left;box-sizing:border-box}
  .diagnostic-summary__toggle{width:100%;display:flex;align-items:center;gap:.7rem;padding:.8rem 1rem;border:0;background:var(--surface-light);color:inherit;text-align:left;cursor:pointer;font:inherit;font-weight:800}
  .diagnostic-summary__toggle span:first-child{flex:1}.diagnostic-summary__toggle b{min-width:1.6rem;text-align:center;border-radius:1rem;background:var(--surface);padding:.1rem .4rem}
  .diagnostic-summary__empty{padding:0 1rem;font-size:.88rem;opacity:.75;line-height:1.45}
  .diagnostic-summary__list{display:grid;gap:.45rem;padding:.6rem;max-height:52vh;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:auto;scrollbar-color:var(--primary) var(--surface-light)}.diagnostic-summary__list::-webkit-scrollbar{width:12px}.diagnostic-summary__list::-webkit-scrollbar-thumb{background:var(--primary);border:3px solid var(--surface);border-radius:8px}.diagnostic-summary__more{margin:0 .6rem .5rem}
  .diagnostic-item{padding:.65rem .7rem;border:1px solid var(--surface-light);border-radius:.55rem;background:var(--surface);font-size:.83rem}
  .diagnostic-item.error{border-left:3px solid #c74b4b}.diagnostic-item>summary{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;cursor:pointer;list-style:none}.diagnostic-item>summary::-webkit-details-marker{display:none}.diagnostic-item__level{font-size:.68rem;text-transform:uppercase;letter-spacing:.04em;opacity:.75}.diagnostic-item>summary b{flex:1}.diagnostic-item>summary small{opacity:.6}.diagnostic-item p{margin:.55rem 0 0;line-height:1.45;overflow-wrap:anywhere}.diagnostic-technical{margin-top:.6rem}.diagnostic-technical summary{cursor:pointer;font-weight:700}.diagnostic-technical pre{max-height:12rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.72rem;padding:.5rem;background:var(--surface-light);border-radius:.4rem}.diagnostic-summary__save{margin:.2rem .6rem .6rem}
  @media(max-width:700px){.diagnostic-summary{width:100%}.diagnostic-item>summary small{width:100%}}
</style>
