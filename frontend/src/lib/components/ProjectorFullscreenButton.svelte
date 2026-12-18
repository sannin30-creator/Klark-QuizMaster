<script lang="ts">
  // Разворачивает окно второго экрана без рамок на весь монитор, на котором оно стоит; повторное нажатие возвращает окно.
  import { errorDialog, confirmDialog } from "$stores/dialogStore.svelte";

  let full = $state(false);

  async function toggle() {
    const invoke = (window as any).__TAURI__?.core?.invoke;
    if (!invoke) {
      // Браузер не позволяет развернуть чужое окно из окна оператора
      await confirmDialog("На весь экран", "В браузере щёлкните по окну второго экрана и нажмите F11. Выход — снова F11.");
      return;
    }
    try {
      full = await invoke("set_projector_fullscreen");
    } catch (error) {
      full = false;
      errorDialog("Не удалось развернуть экран", `Сначала нажмите «Включить экран». ${error}`);
    }
  }
</script>

<button type="button" class="btn" onclick={toggle}>{full ? "🗗 Вернуть окно" : "⛶ На весь экран"}</button>
