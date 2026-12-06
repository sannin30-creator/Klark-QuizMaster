<script lang="ts">
  import { confirmDialog } from "$stores/dialogStore.svelte.ts";
  import {
    imageStore,
    selectImageStore,
    uploadFile,
    type StoredImage,
    clearSelectImage,
    consumeSelectImage,
    imagePreviewStore
  } from "$stores/imageStore";
  import QuPreviewImage from "$components/editor/QuPreviewImage.svelte";
  import Import from "$assets/icons/import.svg?component";
  import { acceptUploadMany } from "$lib/utils/file";
  import { formatBytes } from "$lib/utils/utils";
  import { ImageFit } from "$api/models";
  import { tick } from "svelte";
  import { fade, slide } from "svelte/transition";

  let uploading: FileUpload[] = $state([]);
  // The newest images are at the end of the list: the list opens scrolled to the end and follows new uploads.
  let listElement: HTMLDivElement | undefined = $state();
  let lastCount = -1;
  $effect(() => {
    const count = $imageStore.length;
    const open = !!$selectImageStore;
    if (!open || !listElement) { lastCount = -1; return; }
    if (lastCount === -1 || count > lastCount) {
      const element = listElement;
      void tick().then(() => { element.scrollTop = element.scrollHeight; });
    }
    lastCount = count;
  });
  // v1.6: search by name, drag highlight and totals in the redesigned window
  let query = $state("");
  let dragging = $state(false);
  const shown = $derived(
    $imageStore.filter((image) => image.name.toLowerCase().includes(query.trim().toLowerCase()))
  );
  const totalBytes = $derived($imageStore.reduce((sum, image) => sum + image.size, 0));

  function onKeydown(event: KeyboardEvent) {
    if (event.key === "Escape" && $selectImageStore) clearSelectImage();
  }

  interface FileUpload {
    name: string;
    progress: number;
    error: string | null;
  }

  async function doUpload() {
    const files: FileList | null = await acceptUploadMany("image/*");

    // No files were uploaded
    if (files === null) return;

    uploadFiles(files);
  }

  function onDrop(event: DragEvent) {
    event.stopPropagation();
    event.preventDefault();
    dragging = false;

    const dataTransfer = event.dataTransfer;
    if (dataTransfer === null) return;
    const files = dataTransfer.files;
    if (files === null) return;
    uploadFiles(files);
  }

  function onDragOver(event: DragEvent) {
    event.stopPropagation();
    event.preventDefault();
    dragging = true;
  }

  function onDragLeave(event: DragEvent) {
    // Leaving to a child element must not switch the highlight off.
    if (event.currentTarget === event.target) dragging = false;
  }

  function dismissUpload(index: number) {
    uploading = uploading.filter((_, i) => i !== index);
  }

  async function deleteOne(image: StoredImage) {
    const confirmed = await confirmDialog("Удаление изображения", `Удалить «${image.name}» из пака? Если оно используется в вопросах, там оно пропадёт.`);
    if (confirmed) onDelete(image);
  }

  function uploadFiles(files: FileList) {
    for (const file of files) {
      uploading.push({
        name: file.name,
        progress: 0,
        error: null
      });

      uploading = uploading;
      uploadFile(file, (progress) => {
        onProgress(file.name, progress);
      })
        .then(() => onUploadComplete(file))
        .catch((error) => onUploadFailed(file, error));
    }
  }

  function onUploadComplete(file: File) {
    uploading = uploading.filter((value) => value.name !== file.name);
  }

  function onUploadFailed(file: File, error: Error) {
    for (const value of uploading) {
      if (value.name === file.name) {
        value.error = error.message;
        break;
      }
    }
    uploading = uploading;
  }

  function onProgress(name: string, progress: number) {
    for (const value of uploading) {
      if (value.name === name) {
        value.progress = progress;
        break;
      }
    }
    uploading = uploading;
  }

  function onDelete(image: StoredImage) {
    // Remove the image from the image store
    imageStore.update((store) => {
      return store.filter((value) => value.uuid !== image.uuid);
    });

    // Remove the image preview
    imagePreviewStore.update((store) => {
      delete store[image.uuid];
      return store;
    });
  }

  async function doClear() {
    const confirmed = await confirmDialog(
      "Подтверждение удаления",
      "Удалить все загруженные изображения?"
    );

    if (!confirmed) return;

    imageStore.set([]);
    imagePreviewStore.set({});
    uploading = [];
  }
</script>

<svelte:window onkeydown={onKeydown} />

{#if $selectImageStore}
  <div class="wrapper" transition:fade={{ duration: 200 }} onclick={(event) => { if (event.target === event.currentTarget) clearSelectImage(); }} role="presentation">
    <div
      class="dialog"
      class:dialog--dragging={dragging}
      role="dialog"
      aria-modal="true"
      aria-label="Изображения игрового пака"
      tabindex="-1"
      ondrop={onDrop}
      ondragover={onDragOver}
      ondragleave={onDragLeave}
      transition:slide|global={{ duration: 250 }}
    >
      <header class="head">
        <div>
          <h2>Изображения игрового пака</h2>
          <p class="head__stats">
            {#if $imageStore.length === 0}Пока пусто{:else}Всего: {$imageStore.length} · {formatBytes(totalBytes)}{/if}
          </p>
        </div>
        <button class="btn btn--small head__close" onclick={clearSelectImage} aria-label="Закрыть окно">✕ Закрыть</button>
      </header>

      <div class="toolbar">
        <button onclick={doUpload} class="btn btn--icon toolbar__upload">
          <Import />
          Загрузить изображения
        </button>
        <input
          class="input toolbar__search"
          type="search"
          placeholder="Поиск по названию файла"
          bind:value={query}
          disabled={$imageStore.length === 0}
        />
        <button onclick={doClear} class="btn btn--small toolbar__clear" disabled={$imageStore.length === 0}>
          Удалить все
        </button>
      </div>

      <div class="images" class:images--empty={$imageStore.length < 1 && uploading.length < 1} bind:this={listElement}>
        {#if $imageStore.length < 1 && uploading.length < 1}
          <button type="button" class="empty" onclick={doUpload}>
            <span class="empty__icon">🖼</span>
            <strong>Перетащите изображения сюда</strong>
            <span>или нажмите, чтобы выбрать файлы</span>
          </button>
        {:else}
          {#each uploading as upload, i (i)}
            <div class="tile tile--uploading">
              <div class="tile__preview">
                {#if upload.error}
                  <p class="error">{upload.error}</p>
                {:else}
                  <div class="progress"><div class="progress__bar" style={`width:${Math.min(100, upload.progress)}%`}></div></div>
                  <p class="file__progress">{upload.progress.toFixed(0)}%</p>
                {/if}
              </div>
              <p class="tile__name">{upload.name}</p>
              {#if upload.error}<button class="btn btn--small" onclick={() => dismissUpload(i)}>Убрать</button>{/if}
            </div>
          {/each}

          {#each shown as image (image.uuid)}
            <div class="tile">
              <button class="tile__preview tile__pick" onclick={() => consumeSelectImage(image)} title="Выбрать это изображение">
                <QuPreviewImage uuid={image.uuid} fit={ImageFit.Cover} />
                <span class="tile__choose">Выбрать</span>
              </button>
              <button class="tile__delete" onclick={() => deleteOne(image)} title="Удалить изображение" aria-label={`Удалить ${image.name}`}>✕</button>
              <p class="tile__name" title={image.name}>{image.name}</p>
              <p class="tile__size">{formatBytes(image.size)}</p>
            </div>
          {/each}

          {#if shown.length === 0 && $imageStore.length > 0}
            <p class="nothing">Ничего не найдено по запросу «{query}».</p>
          {/if}
        {/if}
      </div>

      {#if dragging}<div class="drop-hint">Отпустите файлы, чтобы загрузить</div>{/if}
    </div>
  </div>
{/if}

<style>
  .error {
    color: var(--text-error);
    padding: 0.4rem;
    font-size: 0.85rem;
    text-align: center;
  }

  .wrapper {
    position: fixed;
    z-index: 1;
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;

    display: flex;
    justify-content: center;
    align-items: center;
    padding-bottom: 4rem;

    background-color: rgba(0, 0, 0, 0.7);
    backdrop-filter: blur(5px);
    -webkit-backdrop-filter: blur(5px);
  }

  .dialog {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    background-color: var(--app-background);
    border: 1px solid var(--surface);
    padding: 1rem 1.2rem;
    border-radius: 0.6rem;
    width: min(70rem, 96vw);
    max-height: calc(100vh - 5rem);
  }

  .dialog--dragging {
    outline: 3px dashed var(--primary);
    outline-offset: -6px;
  }

  .head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 1rem;
  }

  .head h2 {
    margin: 0;
  }

  .head__stats {
    margin: 0.2rem 0 0;
    opacity: 0.7;
    font-size: 0.9rem;
  }

  .toolbar {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    flex-wrap: wrap;
  }

  .toolbar__search {
    flex: 1;
    min-width: 12rem;
  }

  .images {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
    grid-auto-rows: min-content;
    gap: 0.7rem;
    padding: 0.7rem;
    border-radius: 0.4rem;
    background-color: var(--surface);
    height: min(62vh, calc(100vh - 18rem));
    overflow: auto;
    position: relative;
  }

  .images--empty {
    display: flex;
  }

  .empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    border: 2px dashed var(--surface-light);
    border-radius: 0.5rem;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  .empty:hover {
    border-color: var(--primary);
  }

  .empty__icon {
    font-size: 3rem;
  }

  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    border: 1px solid var(--surface-light);
    background-color: var(--app-background);
    padding: 0.4rem;
    border-radius: 0.4rem;
  }

  .tile__preview {
    position: relative;
    width: 100%;
    aspect-ratio: 1 / 1;
    overflow: hidden;
    border: 1px solid var(--surface);
    border-radius: 0.3rem;
    background-color: var(--surface-light);
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
  }

  .tile__pick {
    cursor: pointer;
  }

  .tile__choose {
    position: absolute;
    inset: auto 0 0 0;
    padding: 0.35rem;
    text-align: center;
    font-weight: 700;
    background: color-mix(in srgb, var(--primary) 85%, transparent);
    color: #fff;
    opacity: 0;
    transition: opacity 0.12s;
  }

  .tile__pick:hover .tile__choose,
  .tile__pick:focus-visible .tile__choose {
    opacity: 1;
  }

  .tile__delete {
    position: absolute;
    top: 0.7rem;
    right: 0.7rem;
    width: 1.7rem;
    height: 1.7rem;
    border-radius: 50%;
    border: none;
    background: rgba(0, 0, 0, 0.65);
    color: #fff;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.12s;
  }

  .tile:hover .tile__delete,
  .tile__delete:focus-visible {
    opacity: 1;
  }

  .tile__delete:hover {
    background: var(--text-error, #d33);
  }

  .tile__name {
    margin: 0;
    text-overflow: ellipsis;
    white-space: nowrap;
    overflow: hidden;
    font-weight: 600;
    font-size: 0.85rem;
  }

  .tile__size {
    margin: 0;
    opacity: 0.65;
    font-size: 0.8rem;
  }

  .progress {
    width: 80%;
    height: 0.5rem;
    border-radius: 0.25rem;
    background: var(--surface);
    overflow: hidden;
  }

  .progress__bar {
    height: 100%;
    background: var(--primary);
    transition: width 0.15s;
  }

  .file__progress {
    padding: 0.3rem;
    text-align: center;
  }

  .nothing {
    grid-column: 1 / -1;
    text-align: center;
    opacity: 0.7;
    padding: 2rem 0;
  }

  .drop-hint {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 1.4rem;
    font-weight: 700;
    background: color-mix(in srgb, var(--app-background) 80%, transparent);
    border-radius: 0.6rem;
    pointer-events: none;
  }

  @media screen and (max-width: 32rem) {
    .images {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
