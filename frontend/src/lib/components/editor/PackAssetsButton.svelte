<script lang="ts">
  // Видна только администратору: выбрать файл пака, затем папку для архива с исходными материалами.
  import { acceptUpload } from "$lib/utils/file";
  import { buildPackAssetsZip } from "$lib/utils/packAssetsExport";
  import { pickQuizFolder, saveLocalFile } from "$lib/api/http";
  import { errorDialog, confirmDialog } from "$stores/dialogStore.svelte";

  let { accept, className = "btn btn--icon" }: { accept: string; className?: string } = $props();
  let busy = $state(false);

  async function run() {
    const file: File | null = await acceptUpload(accept);
    if (!file) return;
    busy = true;
    try {
      const folder = await pickQuizFolder();
      if (!folder) return;
      const title = file.name.replace(/\.[^.]+$/, "");
      const { bytes, count, problems } = await buildPackAssetsZip(file, title);
      if (!count && !problems.length) { errorDialog("Нечего выгружать", "В этом паке нет картинок, музыки, видео и шрифтов."); return; }
      const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
      const path = await saveLocalFile(new Blob([bytes as BlobPart], { type: "application/zip" }), folder, `${title} — материалы ${stamp}.zip`);
      await confirmDialog("Материалы выгружены", `Файлов из пака: ${count}. Архив: ${path}${problems.length ? `. Замечания (${problems.length}) перечислены в файле СОСТАВ.txt.` : ""}`);
    } catch (error) {
      errorDialog("Не удалось выгрузить материалы", error instanceof Error ? error.message : "Неизвестная ошибка");
    } finally {
      busy = false;
    }
  }
</script>

<button type="button" class={className} onclick={run} disabled={busy}><span>{busy ? "Выгрузка…" : "🗂 Выгрузить материалы пака"}</span></button>
