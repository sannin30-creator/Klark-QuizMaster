<script module lang="ts">
  let checkedAtStart = false; // the program looks for an update by itself once per start
</script>

<script lang="ts">
  import { onMount } from "svelte";
  // «Проверить обновление»: смотрит последний релиз на GitHub и, если он новее, скачивает установщик и запускает его.
  import { APP_VERSION, UPDATE_REPO } from "$lib/constants";
  import { fetchLatestRelease, isNewer } from "$lib/utils/updateCheck";
  import { recordError, recordInfo } from "$stores/errorLogStore";
  import { confirmDialog, errorDialog, successDialog } from "$stores/dialogStore.svelte";

  let busy = $state(false);
  let status = $state("");

  let { auto = false }: { auto?: boolean } = $props();
  onMount(() => {
    if (!auto || checkedAtStart || !(window as any).__TAURI__ || window.location.search.includes("projector")) return;
    checkedAtStart = true;
    void check(true);
  });

  // `quiet`: the check at start says nothing unless there really is a new version
  async function check(quiet = false) {
    if (busy) return;
    if (!UPDATE_REPO) { errorDialog("Адрес обновлений не задан", "В файле frontend/src/lib/constants.ts впишите в UPDATE_REPO репозиторий GitHub в виде «владелец/название» и пересоберите программу."); return; }
    busy = true;
    status = "Проверка…";
    try {
      const release = await fetchLatestRelease(UPDATE_REPO);
      recordInfo("Обновление: проверка", { current: APP_VERSION, latest: release?.version ?? "нет релизов" });
      if (!release) { if (!quiet) successDialog("Обновлений нет", "На GitHub нет опубликованных релизов (раздел Releases). Если релиз есть, проверьте, что репозиторий открытый: из закрытого репозитория программа обновиться не может."); return; }
      if (!isNewer(release.version, APP_VERSION)) { if (!quiet) successDialog("Обновлений нет", `У вас последняя версия: ${APP_VERSION}.`); return; }
      const notes = release.notes.trim().replace(/\s+\n/g, "\n").slice(0, 700);
      const tauri = (window as any).__TAURI__;
      if (!tauri?.core?.invoke) {
        // В браузере программу заменить нельзя: открывается страница релиза.
        if (await confirmDialog(`Доступна версия ${release.version}`, `${notes ? notes + "\n\n" : ""}Открыть страницу загрузки?`)) window.open(release.pageUrl, "_blank");
        return;
      }
      if (!release.installerUrl) { errorDialog("Установщик не найден", `В релизе ${release.version} нет файла установщика (.exe).`); return; }
      const agreed = await confirmDialog(`Доступна версия ${release.version}`, `${notes ? notes + "\n\n" : ""}Сейчас у вас ${APP_VERSION}. Программа закроется и запустит установщик. Сохраните открытую игру и пак. Обновить?`);
      if (!agreed) return;
      status = "Загрузка…";
      const unlisten = await tauri.event?.listen?.("update-progress", (event: { payload: { done: number; total: number } }) => {
        const { done, total } = event.payload;
        status = total > 0 ? `Загрузка ${Math.round((done / total) * 100)}%` : `Загрузка ${(done / 1048576).toFixed(1)} МБ`;
      });
      try {
        await tauri.core.invoke("install_update", { url: release.installerUrl });
        status = "Запуск установщика…";
      } finally {
        if (typeof unlisten === "function") unlisten();
      }
    } catch (error) {
      recordError("Обновление: ошибка", error);
      status = "";
      if (!quiet) errorDialog("Не удалось проверить обновление", typeof error === "string" ? error : error instanceof Error ? error.message : "Проверьте подключение к интернету.");
    } finally {
      busy = false;
    }
  }
</script>

<button class="btn btn--icon" type="button" onclick={() => check()} disabled={busy}>🔄 {busy && status ? status : "Проверить обновление"}</button>
