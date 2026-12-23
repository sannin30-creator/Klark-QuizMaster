<script lang="ts">
  import { autosave } from "$lib/utils/draft";
  import { onMount as onDraftMount } from "svelte";
  import { get as readStore } from "svelte/store";
  import { createData as draftData, setCreateData as restoreDraft } from "$stores/createStore";
  onDraftMount(() => autosave("quiz", draftData, (data) => !data.name?.trim() && !data.questions.some((question) => question.text?.trim()), (data) => restoreDraft(data)));
  import QuizPreview from "$lib/components/editor/QuizPreview.svelte";
  let previewing = $state(false);
  import GuideDialog from "$lib/components/GuideDialog.svelte";
  import { gameGuide } from "$lib/guides";
  import { Tween } from "svelte/motion";
  import { onMount, onDestroy } from "svelte";
  import {
    ClientMessage,
    errorText,
    ServerError,
    QuestionType,
    type CreateData,
    type CreateDataRuntime
  } from "$api/models";
  import { createHttp } from "$api/http";

  import QuestionEditor from "$components/editor/QuestionEditor.svelte";
  import QuestionList from "$components/editor/QuestionList.svelte";
  import FloatingLoader from "$components/FloatingLoader.svelte";
  import Settings from "$components/editor/Settings.svelte";
  import Import from "$assets/icons/import.svg?component";
  import Back from "$assets/icons/back.svg?component";
  import Export from "$assets/icons/export.svg?component";
  import Cog from "$assets/icons/cog.svg?component";
  import HelpTooltip from "$components/editor/HelpTooltip.svelte";
  import SaveQuizModal from "$components/editor/SaveQuizModal.svelte";

  import { loadQuizBlob, createQuizBlob } from "$lib/utils/format";
  import { errorTitle } from "$lib/versions";
  import { saveQuizFile } from "$lib/api/http";
  import { acceptUpload } from "$lib/utils/file";
  import { saveHostScriptDoc } from "$lib/utils/hostScript";
  import ResourceAuthModal from "$components/editor/ResourceAuthModal.svelte";
  import PackAssetsButton from "$components/editor/PackAssetsButton.svelte";
  import AdminAccess from "$components/editor/AdminAccess.svelte";
  import { bumpOwnedResource, createResourceMeta, isDeveloperSecret, isProtectedForeign, verifySecondName, rememberOwnedResource, type ResourceMeta } from "$lib/resourceAuth";

  import { imageStore, type StoredImage } from "$stores/imageStore";
  import { mediaStore, type StoredMedia } from "$stores/mediaStore";
  import { errorDialog, successDialog } from "$stores/dialogStore.svelte.ts";
  import { saveErrorLog, recordError } from "$stores/errorLogStore";
  import {
    createData,
    setCreateData,
    activeQuestion
  } from "$stores/createStore";
  import stateContext from "$lib/context/state";
  import socketContext from "$lib/context/socket";
  import { createDataSchema } from "$lib/api/schema/game";

  const appState = stateContext.get();
  const socket = socketContext.get();

  let loading: boolean = $state(false);
  let loadingState: string = $state("");
  const progress: Tween<number> = new Tween(0);
  let settings: boolean = $state(false);
  let guideVisible = $state(false);
  let saveModal: boolean = $state(false);
  let saveProgress: number = $state(0);
  let saveStatus: string = $state("");
  let resourceLocked = $state(false);
  let developerAccess = $state(typeof localStorage !== "undefined" && sessionStorage.getItem("klark-developer-access") === "1");
  let authVisible = $state(false);
  let authMode = $state<"create" | "use">("create");
  let authError = $state("");
  let pendingSaveTarget = $state<{ folder: string; fileName: string } | null>(null);
  let pendingImportedMeta = $state<ResourceMeta | null>(null);
  let pendingImportedData = $state<CreateDataRuntime | null>(null);
  let setupMusic: HTMLAudioElement | undefined = $state();
  let gameVolume = $state(1);
  function applyGameVolume(value: number) {
    gameVolume = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1));
    if (setupMusic) setupMusic.volume = 0.32 * gameVolume;
  }
  function startSetupMusic(){ if (!setupMusic) return; setupMusic.volume = 0.32 * gameVolume; void setupMusic.play().catch(()=>{}); }
  function handleGameVolumeChanged(event: Event) {
    const value = (event as CustomEvent<number>).detail;
    applyGameVolume(Number(value));
  }
  function handleStorage(event: StorageEvent) {
    if (event.key !== "klark-quizmaster-game-volume" || event.newValue == null) return;
    applyGameVolume(Number(event.newValue));
  }
  onMount(() => {
    const saved = Number(localStorage.getItem("klark-quizmaster-game-volume"));
    if (Number.isFinite(saved)) applyGameVolume(saved);
    startSetupMusic();
    window.addEventListener("pointerdown", startSetupMusic);
    window.addEventListener("klark-game-volume-changed", handleGameVolumeChanged);
    window.addEventListener("storage", handleStorage);
  });
  onDestroy(() => {
    window.removeEventListener("pointerdown", startSetupMusic);
    window.removeEventListener("klark-game-volume-changed", handleGameVolumeChanged);
    window.removeEventListener("storage", handleStorage);
  });

  function doHostScript() {
    const data = getCreateData();
    if (data === null) return;
    saveHostScriptDoc(data, $imageStore, $mediaStore);
  }

  async function doExport() {
    const data: CreateData | null = getCreateData();
    if (data === null) return;
    saveModal = true;
  }

  async function saveExport(folder: string, fileName: string, authorNick: string, authorSecondName: string) {
    if (resourceLocked) { errorDialog("Авторский ресурс защищён", "Этот пак принадлежит другому автору и не может быть изменён или экспортирован."); return; }
    const data = getCreateData();
    if (data === null) return;
    const currentMeta = ($createData as CreateDataRuntime).resource_meta ?? null;
    if (!currentMeta) {
      if (!authorNick.trim()) {
        errorDialog("Не заполнены данные автора", "Для авторского .quizler укажите ник автора в окне «Сохранить игру». Пароль (второе имя) необязателен.");
        return;
      }
      const meta = await createResourceMeta("quiz", authorNick, authorSecondName);
      $createData.resource_meta = meta;
      await performSaveExport(folder, fileName, meta);
      return;
    }
    await performSaveExport(folder, fileName, { ...currentMeta, ...bumpOwnedResource(currentMeta) });
  }

  async function performSaveExport(folder: string, fileName: string, resourceMeta: ResourceMeta) {
    let stage = "Проверка данных викторины";
    let data: CreateData | null = null;
    saveProgress = 0;
    saveStatus = stage;
    try {
      data = getCreateData();
      if (data === null) {
        // Do not resolve successfully here: SaveQuizModal interprets a resolved
        // callback as success and closes itself, even though validation failed.
        throw new Error("Сохранение не выполнено: исправьте ошибки викторины, указанные в сообщении, и повторите попытку.");
      }
      // Keep serialization, theme packaging, ZIP creation and disk transfer in
      // the same guarded path. Previously createQuizBlob ran before try/catch,
      // so failures while packaging a visual theme escaped diagnostic logging.
      const dataWithMeta = { ...data, resource_meta: resourceMeta };
      stage = "Подготовка изображений, аудио и видео";
      saveStatus = stage;
      const blob = await createQuizBlob(dataWithMeta, $imageStore, $mediaStore, (percent) => {
        saveProgress = percent;
        saveStatus = percent < 100 ? "Подготовка файла .quizler..." : "Передача файла на сохранение...";
      });
      stage = "Запись файла в выбранную папку";
      saveStatus = stage;
      const path = await saveQuizFile(blob, folder, fileName, (percent) => {
        saveProgress = percent;
        saveStatus = "Сохранение файла .quizler...";
      });
      successDialog("Викторина сохранена", `Файл сохранён:\n${path}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      recordError("Не удалось сохранить викторину .quizler", error, {
        stage,
        fileName,
        folder,
        questionCount: Array.isArray(data?.questions) ? data.questions.length : 0,
        themeCount: Array.isArray((data as any)?.themes) ? (data as any).themes.length : 0,
        imageCount: $imageStore.length,
        mediaCount: $mediaStore.length
      });
      saveStatus = `Ошибка: ${stage}`;
      throw new Error(`${stage}: ${message}`);
    }
  }

  async function doImport() {
    const file: File | null = await acceptUpload(".quizler");

    // No file was uploaded
    if (file === null) return;

    try {
      const imported: CreateDataRuntime = await loadQuizBlob(file);
      const meta = imported.resource_meta ?? null;
      if (isProtectedForeign(meta, developerAccess)) {
        pendingImportedMeta = meta; pendingImportedData = imported; resourceLocked = true; authMode = "use"; authVisible = true; authError = ""; return;
      }
      resourceLocked = false;
      setCreateData(imported);
      console.debug("Imported quiz file", imported);
    } catch (e) {
      console.error("Error while importing quiz file", e);
      errorDialog(errorTitle(e, "Не удалось импортировать викторину"), e instanceof Error ? e.message : "Файл викторины повреждён или имеет неверный формат");
    }
  }

  // v1.5: the administrator mode was switched on while a protected pack waited for its password: it is opened at once.
  function onAdminChanged(active: boolean) {
    if (!active || !pendingImportedData) return;
    resourceLocked = false;
    authVisible = false;
    authError = "";
    setCreateData({ ...pendingImportedData, resource_meta: pendingImportedMeta ?? pendingImportedData.resource_meta });
    pendingImportedMeta = null;
    pendingImportedData = null;
  }

  async function submitResourceAuth(value: { nick?: string; secondName: string }) {
    if (authMode === "use" && pendingImportedMeta) {
      if (!(await verifySecondName(pendingImportedMeta, value.secondName))) { authError = "Второе имя не совпадает. Викторина не открыта."; return; }
      rememberOwnedResource(pendingImportedMeta);
      authVisible = false; authError = "";
      resourceLocked = false;
      if (pendingImportedData) setCreateData({ ...pendingImportedData, resource_meta: pendingImportedMeta });
      pendingImportedMeta = null; pendingImportedData = null;
      return;
    }
    if (authMode === "create" && pendingSaveTarget && value.nick) {
      const data = getCreateData();
      if (!data) return;
      const meta = await createResourceMeta("quiz", value.nick, value.secondName, ($createData as CreateDataRuntime).resource_meta ?? undefined);
      $createData.resource_meta = meta;
      const target = pendingSaveTarget;
      pendingSaveTarget = null; authVisible = false; authError = "";
      try {
        await performSaveExport(target.folder, target.fileName, meta);
      } catch (error) {
        errorDialog("Не удалось сохранить викторину", error instanceof Error ? error.message : "Неизвестная ошибка");
      }
    }
  }

  function onUploadProgress(event: ProgressEvent) {
    if (event.lengthComputable) {
      const percentComplete = (event.loaded / event.total) * 100;
      console.debug(`Uploading content: ${percentComplete.toFixed(0)}%`);
      progress.set(percentComplete);
    }
  }

  /**
   * Creates a copy of the current create data returns a
   * validated copy or null if validation failed
   */
  function getCreateData(): CreateData | null {
    let input = $createData;

    // Self-check: a quiz without named tours cannot have intermediate tour results.
    if (input.blocks.length === 0) {
      input.show_intermediate_results_at_end = false;
      input.no_block_settings.show_intermediate_results = false;
      input.no_block_settings.show_correct_answers = false;
    }
    // v1.6: a tour or the whole quiz may still point to a visual theme that was deleted or not embedded.
    // The server rejects such a reference ("тема одного из туров не найдена"), so it is reset to the default look.
    const themeIds = new Set(input.themes.map((theme) => theme.id));
    if (input.default_theme_id && !themeIds.has(input.default_theme_id)) input.default_theme_id = null;
    for (const block of input.blocks) if (block.theme_id && !themeIds.has(block.theme_id)) block.theme_id = null;
    const blockIds = new Set(input.blocks.map((block) => block.id));
    for (const question of input.questions) {
      if (question.block_id !== null && !blockIds.has(question.block_id)) {
        errorDialog("Ошибка структуры викторины", "Один из вопросов ссылается на несуществующий тур. Переназначьте этот вопрос в редакторе.");
        return null;
      }
      // Keep correctness rules strict: Single = exactly one; Multiple = any number, but at least two.
      if (question.ty === QuestionType.Single) {
        const correctIndexes = question.answers
          .map((answer, index) => answer.correct ? index : -1)
          .filter((index) => index >= 0);
        if (correctIndexes.length !== 1) {
          errorDialog("Неверное количество правильных ответов", `Вопрос ${input.questions.indexOf(question) + 1}: для типа «Один правильный ответ» должна быть отмечена ровно одна галочка.`);
          return null;
        }
      }
      if (question.ty === QuestionType.Multiple) {
        const correct = question.answers.filter((answer) => answer.correct).length;
        if (correct < 2) {
          errorDialog("Неверное количество правильных ответов", `Вопрос ${input.questions.indexOf(question) + 1}: для типа Multiple нужно отметить не менее двух правильных вариантов.`);
          return null;
        }
        question.correct_answers = correct;
      }
    }

    let output = createDataSchema.safeParse(input);

    if (!output.success) {
      recordError("Не пройдена проверка данных викторины перед сохранением", output.error, {
        questionCount: input.questions.length,
        blockCount: input.blocks.length,
        themeCount: Array.isArray((input as any).themes) ? (input as any).themes.length : 0
      });
      let errors = "";
      let currentIndex = -1;

      output.error.issues.forEach((issue) => {
        const path = issue.path;
        let message = issue.message;
        let leading = "";

        // Make visual-pack validation failures actionable. Earlier builds only
        // displayed Zod's generic "Invalid input", hiding the oversized image
        // or out-of-range decoration coordinate that blocked saving.
        if (path[0] === "themes" && typeof path[1] === "number") {
          const theme = input.themes[path[1]];
          const fieldPath = path.slice(2).map(String);
          leading = `Визуальный пак «${theme?.name ?? `№${path[1] + 1}`}», ${fieldPath.join(" → ")}: `;
          if (fieldPath.includes("background_image") && issue.code === "too_big") {
            message = "Фоновое изображение слишком большое. Уменьшите размер файла или удалите фон этого экрана.";
          } else if (fieldPath.includes("x") && (issue.code === "too_small" || issue.code === "too_big")) {
            message = "Координата декорации выходит за допустимые границы. Переместите декорацию внутрь холста.";
          } else if (fieldPath.includes("dataUrl") && issue.code === "too_big") {
            message = "Файл шрифта слишком большой. Выберите файл меньшего размера.";
          }
        }

        if (path.length > 1 && path[0] === "questions") {
          const questionIndex = path[1] as number;

          if (questionIndex != currentIndex) {
            errors += "Вопрос " + (questionIndex + 1) + ":\n";
            currentIndex = questionIndex;
          }

          if (path.length > 3 && path[2] === "answers") {
            const questionIndex = path[3] as number;
            leading += "* Вариант ответа " + (questionIndex + 1) + " ";
          }
        }

        errors += `${leading} ${message} \n`;
      });

      // v1.6: when the reason is an unfinished question, the title says exactly that.
      const emptyQuestionIssue = output.error.issues.some((issue) => issue.path[0] === "questions" && (issue.path[2] === "text" || issue.path[2] === "answers") && issue.code === "too_small");
      const noQuestions = output.error.issues.some((issue) => issue.path.length === 1 && issue.path[0] === "questions" && issue.code === "too_small");
      errorDialog(
        noQuestions ? "Нельзя сохранить: в викторине нет вопросов" : emptyQuestionIssue ? "Нельзя сохранить: не заполнен вопрос" : `В викторине обнаружены ошибки`,
        errors
      );

      return null;
    }

    return output.data;
  }

  function play() {
    const data: CreateData | null = getCreateData();

    if (data === null) return;
    // The host window needs the author's choice ("auto" / "operator") to switch answer slides; the server does not
    // carry this setting, so it is remembered on this computer for the game that is about to start.
    try { localStorage.setItem("klark-quizmaster-reveal-control", data.reveal_control ?? ""); } catch {}

    loading = true;
    loadingState = "Загрузка";

    const images: StoredImage[] = $imageStore;
    const media: StoredMedia[] = $mediaStore;

    console.debug("Creating quiz");

    // Send the creation request to the HTTP API
    createHttp(data, images, media, onUploadProgress)
      // Initialize the created game
      .then((uuid) => {
        loadingState = "Инициализация";
        console.debug("Initializing game", uuid);

        return socket.send({ ty: ClientMessage.Initialize, uuid });
      })
      // Switch to the game view
      .then(({ id, token, config }) => {
        appState.setGame({ id, token, config, host: true });
      })
      // Handle errors
      .catch((error: Error | ServerError) => {
        console.error("Failed to create", error);
        if (error instanceof Error) {
          errorDialog("Не удалось создать викторину", error.message);
        } else {
          errorDialog("Не удалось создать викторину", errorText[error]);
        }
      })
      .finally(() => (loading = false));
  }
</script>

<audio bind:this={setupMusic} src="/media/Transcendence-chosic.com_.mp3" loop preload="auto" aria-hidden="true"></audio>
<main class="main">
  <header class="header btn-row btn-row--fill" data-tour="create-header">
    <button onclick={appState.setHome} class="btn btn--icon">
      <Back />
      <span>Назад</span>
    </button>
    <button onclick={doImport} class="btn btn--icon">
      <Import />
      <span>Открыть игру</span><HelpTooltip id="import-quiz" text="Загрузка уже готового пака .quizler для дальнейшего редактирования: вопросы, туры, изображения, музыка и другие настройки." />
    </button>
    <button onclick={doExport} class="btn btn--icon" data-tour="create-export" disabled={resourceLocked}>
      <Export />
      <span>Сохранить игру...</span>
      <HelpTooltip id="export-quiz" text="Сохраняет созданную викторину в отдельный файл .quizler. После нажатия можно указать папку и имя файла." />
    </button>
    <button onclick={saveErrorLog} class="btn btn--icon">
      <span>🛠 Журнал ошибок</span>
    </button>
    <button onclick={() => (guideVisible = true)} class="btn btn--icon" type="button" title="Пошаговая инструкция по созданию игры">
      <span aria-hidden="true">📘</span><span>Как создать игру?</span>
    </button>
    <button onclick={() => (settings = true)} class="btn btn--icon" data-tour="create-settings" disabled={resourceLocked}>
      <Cog />
      <span>Настройки викторины</span>
    </button>
    {#if developerAccess}<PackAssetsButton accept=".quizler" />{/if}
  </header>
  {#if resourceLocked}<div class="resource-lock-banner">🔒 Авторский пак: редактирование и экспорт заблокированы до подтверждения данных автора.</div>{/if}

  <div class:resource-editor-locked={resourceLocked} class="wrapper">
    <QuestionList />
    {#if resourceLocked}<div class="resource-lock-overlay" role="note"><div><b>🔒 Авторский пак</b><p>Редактирование этого ресурса заблокировано.</p><small>Пак можно использовать в игре. Для изменения нужен доступ автора или разработчика.</small></div></div>{/if}
    <div class="editor-wrapper">
      <div class="editor">
        {#if $activeQuestion !== null}
          <button class="btn" type="button" data-tour="q-preview" onclick={() => (previewing = true)}>👁 Как на проекторе</button>
<QuestionEditor bind:question={$activeQuestion} />
{#if previewing}<QuizPreview question={$activeQuestion} onClose={() => (previewing = false)} />{/if}
        {:else}
          <div class="editor__none">
            <h1>Выберите вопрос</h1>
            <p>Вопрос не выбран. Выберите вопрос для редактирования</p>
          </div>
        {/if}
      </div>
    </div>
  </div>
</main>

<GuideDialog guide={gameGuide} bind:open={guideVisible} />

<Settings bind:visible={settings} />
<AdminAccess bind:active={developerAccess} onchange={onAdminChanged} />
<ResourceAuthModal bind:visible={authVisible} mode={authMode} kindLabel="пак игры" resourceName={$createData.name} authorNick={pendingImportedMeta?.author_nick ?? ""} version={pendingImportedMeta?.version ?? ""} bind:error={authError} onSubmit={submitResourceAuth} onCancel={() => { authVisible = false; pendingSaveTarget = null; pendingImportedMeta = null; authError = ""; }} />
<SaveQuizModal bind:visible={saveModal} initialName={$createData.name} existingAuthorNick={($createData as CreateDataRuntime).resource_meta?.author_nick ?? ""} existingVersion={($createData as CreateDataRuntime).resource_meta?.version ?? ""} progress={saveProgress} status={saveStatus} onSave={saveExport} />

{#if loading}
  {#if loadingState === "Загрузка"}
    <FloatingLoader text={`Загрузка ${progress.current.toFixed(0)}%`} />
  {:else}
    <FloatingLoader text="Подключение..." />
  {/if}
{/if}

<style>
  .resource-lock-overlay{position:absolute;inset:0;z-index:50;display:grid;place-items:center;background:rgba(0,0,0,.10);pointer-events:auto}.resource-lock-overlay>div{max-width:34rem;padding:1rem 1.25rem;border:1px solid var(--surface-light);border-radius:.9rem;background:var(--surface);box-shadow:0 12px 40px rgba(0,0,0,.18);text-align:center}.resource-lock-overlay p{margin:.35rem 0}.resource-lock-overlay small{opacity:.72}.wrapper{position:relative}.resource-editor-locked{user-select:none}.editor__none {
    display: flex;
    flex-flow: column;
    justify-content: center;
    align-items: center;
    flex: auto;
  }

  .editor__none h1 {
    color: var(--text-primary);
  }

  .main {
    height: 100%;
    width: 100%;

    display: flex;
    flex-flow: column;
    padding: 1rem;
    gap: 1rem;
    overflow: hidden;
  }

  .wrapper {
    flex: auto;
    display: flex;
    overflow: hidden;
    gap: 1rem;
  }

  .editor-wrapper {
    flex: auto;
    position: relative;
    overflow: hidden;
  }

  .editor {
    width: 100%;
    height: 100%;
    overflow: auto;

    display: flex;
    flex-flow: column;
  }

  .header {
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
  }

  @media screen and (max-width: 64rem) {
    .wrapper {
      flex-flow: column-reverse;
    }
  }

  @media screen and (max-width: 48rem) {
    .btn > span {
      display: none;
    }
  }
.resource-lock-banner{padding:.65rem .9rem;border:1px solid color-mix(in srgb,#d66 45%,var(--surface-light));border-radius:.6rem;background:color-mix(in srgb,#d66 10%,var(--surface));color:var(--text-primary)}.mini-window,.mini-list,.mini-editor,.mini-settings,.mini-save{display:flex;flex-direction:column;gap:.3rem;width:100%;padding:.55rem;border-radius:.35rem;background:var(--surface);border:1px solid var(--surface-light);font-size:.68rem}.mini-window>span{color:var(--primary);font-weight:900}.mini-window i,.mini-list span,.mini-save span,.mini-settings span{font-style:normal;opacity:.65}.mini-list span{padding:.18rem .3rem;background:var(--surface-light);border-radius:.2rem}.mini-editor>div{height:6px;border-radius:4px;background:var(--surface-light)}.mini-editor small{opacity:.7}.mini-media{display:flex;gap:.45rem;font-size:1.7rem}.mini-settings{align-items:center;text-align:center;font-size:.7rem}.mini-settings>span{font-size:.62rem}.mini-save{align-items:center;text-align:center;color:var(--primary);font-size:1.4rem}.mini-save b{font-size:.8rem}.btn--primary{background:var(--primary);color:white;border-color:transparent}
</style>
