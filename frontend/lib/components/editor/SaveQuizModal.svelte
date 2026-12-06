<script lang="ts">
  import FloatingModal from "../FloatingModal.svelte";
  import { pickQuizFolder } from "$lib/api/http";
  import { APP_VERSION } from "$lib/constants";
  import { errorDialog } from "$stores/dialogStore.svelte.ts";

  interface Props {
    visible: boolean;
    initialName: string;
    progress?: number;
    status?: string;
    onSave: (folder: string, fileName: string, authorNick: string, authorSecondName: string) => Promise<void>;
    existingAuthorNick?: string;
    existingVersion?: string;
  }

  let { visible = $bindable(), initialName, progress = 0, status = "", onSave, existingAuthorNick = "", existingVersion = "" }: Props = $props();
  let folder = $state("");
  let fileName = $state("");
  let saving = $state(false);
  let picking = $state(false);
  let authorNick = $state("");
  let authorSecondName = $state("");

  $effect(() => {
    if (visible) {
      fileName = (initialName.trim() || "Новая викторина") + ".quizler";
      authorNick = existingAuthorNick;
      authorSecondName = existingAuthorNick ? "—" : "";
    }
  });

  async function chooseFolder() {
    picking = true;
    try {
      const selected = await pickQuizFolder();
      if (selected) folder = selected;
    } finally {
      picking = false;
    }
  }

  async function save() {
    if (!folder.trim() || !fileName.trim()) return;
    saving = true;
    try {
      await onSave(folder.trim(), fileName.trim(), authorNick.trim(), authorSecondName.trim());
      visible = false;
    } catch (error) {
      // Keep the export dialog open so the user can retry after a transient
      // server/connection failure. Consume the rejection here instead of
      // letting it become an unhandled Promise rejection.
      errorDialog("Не удалось сохранить викторину", error instanceof Error ? error.message : "Неизвестная ошибка");
    } finally {
      saving = false;
    }
  }
</script>

<FloatingModal bind:visible size={1}>
  <div class="content">
    <h2>Сохранение викторины</h2>
    <p class="desc">
      Укажите папку и имя файла. Викторина сохранится в один переносимый файл <b>.quizler</b> вместе с добавленными изображениями, музыкой и видео.
    </p>

    <label class="field">
      <span>Папка для сохранения</span>
      <div class="folder-row">
        <input class="input" bind:value={folder} placeholder="Например: C:\\Klark.QuizMaster\\Игры" />
        <button class="btn" type="button" onclick={chooseFolder} disabled={saving || picking}>📁 {picking ? "Выбор..." : "Выбрать папку"}</button>
      </div>
      <small>Можно выбрать папку через окно Windows или ввести путь вручную. Если окно с выбором места сохранения не появилось, нажмите на иконку игры Klark.QuizMaster в панели пуска Windows.</small>
    </label>

    <label class="field">
      <span>Имя файла</span>
      <input class="input" bind:value={fileName} placeholder="Моя викторина.quizler" />
    </label>

    <section class="author-block">
      <div class="author-title">🔐 Авторская идентификация</div>
      {#if existingAuthorNick}
        <p>Авторские данные уже сохранены для этой викторины.</p>
        <div class="author-existing"><span>Автор: <b>{existingAuthorNick}</b></span><span>Версия: <b>{existingVersion || "автоматически"}</b></span></div>
        <div class="author-note">Второе имя повторно не запрашивается и никогда не показывается публично. При сохранении версия ресурса увеличивается автоматически.</div>
      {:else}
        <p>Эта викторина сохраняется как авторский ресурс. Укажите ник автора. <b>Пароль (второе имя) необязателен.</b> С паролем открыть этот пак для редактирования смогут только те, кто его знает; без пароля пак открыт для всех. Пароль не показывается другим пользователям: в файл записывается только его хэш.</p>
        <label class="field">
          <span>Ник автора</span>
          <input class="input" bind:value={authorNick} maxlength="80" placeholder="Например: Сергей" autocomplete="off" />
        </label>
        <label class="field">
          <span>Пароль (второе имя), необязательно</span>
          <input class="input" bind:value={authorSecondName} maxlength="120" placeholder="Оставьте пустым, если пароль не нужен" autocomplete="off" />
        </label>
        <div class="author-note">Версия ресурса будет назначена автоматически. В публичной информации пака будут видны только <b>Автор: Ник</b> и <b>Версия</b>.</div>
      {/if}
    </section>

    <div class="save-info">
      <b>Важно:</b> время сохранения зависит от объёма добавленных медиафайлов. Большие видео и музыка могут сохраняться дольше.
    </div>
    <div class="version-note">Версия программы: <b>{APP_VERSION}</b>. Она будет записана внутрь файла, чтобы более старая версия программы не пыталась открыть несовместимую игру.</div>

    {#if saving}
      <div class="progress-block">
        <div class="progress-title">{status || "Сохранение файла..."} {Math.round(progress)}%</div>
        <div class="progress"><div class="progress-value" style={`width:${Math.max(0, Math.min(100, progress))}%`}></div></div>
      </div>
    {/if}

    <div class="actions">
      <button class="btn" onclick={save} disabled={saving || picking || !folder.trim() || !fileName.trim() || !authorNick.trim()}>
        {saving ? "Сохранение..." : "Сохранить файл"}
      </button>
      <button class="btn" onclick={() => (visible = false)} disabled={saving}>Отмена</button>
    </div>
  </div>
</FloatingModal>

<style>
  .content { display:flex; flex-direction:column; gap:1rem; }
  h2 { margin:0; }
  .desc, small { opacity:.75; }
  .field { display:flex; flex-direction:column; gap:.35rem; }
  .field span { font-weight:600; }
  small { font-size:.8rem; }
  .folder-row { display:flex; gap:.5rem; }
  .folder-row .input { flex:1; min-width:0; }
  .save-info { padding:.75rem; border:1px solid var(--surface-light); border-radius:.5rem; opacity:.85; }
  .version-note{padding:.65rem .75rem;border-radius:.5rem;background:var(--surface-light);font-size:.82rem;opacity:.85}
  .progress-block { display:flex; flex-direction:column; gap:.4rem; }
  .progress-title { font-size:.9rem; }
  .progress { height:.55rem; background:var(--surface-light); border-radius:999px; overflow:hidden; }
  .progress-value { height:100%; background:var(--primary); transition:width .15s ease; }

  .author-block { padding: .9rem 1rem; border: 1px solid var(--primary); border-radius: .7rem; background: color-mix(in srgb, var(--primary) 7%, var(--surface)); display:flex; flex-direction:column; gap:.65rem; }
  .author-title { font-weight:800; font-size:1rem; }
  .author-existing { display:flex; gap:1rem; flex-wrap:wrap; padding:.55rem .7rem; border-radius:.5rem; background:var(--surface-light); }
  .author-block p, .author-note { margin:0; font-size:.82rem; line-height:1.45; opacity:.82; }
  .actions { display:flex; gap:.75rem; justify-content:flex-end; }
  @media (max-width: 40rem) { .folder-row, .actions { flex-direction:column; } }
</style>
