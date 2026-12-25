<script lang="ts">
  // Looks at the computer and recommends settings: by itself at the first start, later by the button
  import { onMount } from "svelte";
  let open = $state(false);
  let facts = $state<string[]>([]);
  let advice = $state<string[]>([]);
  function analyse() {
    const cores = navigator.hardwareConcurrency || 0;
    const memory = (navigator as any).deviceMemory as number | undefined; // the browser reports 8 at most
    const width = Math.round(screen.width * devicePixelRatio);
    const height = Math.round(screen.height * devicePixelRatio);
    const second = (screen as any).isExtended as boolean | undefined;
    const weak = (cores > 0 && cores <= 4) || (memory !== undefined && memory < 8);
    facts = [`Потоков процессора: ${cores || "неизвестно"}`, `Память: ${memory ? (memory >= 8 ? "8 ГБ или больше" : `около ${memory} ГБ`) : "неизвестно"}`, `Этот экран: ${width}×${height}`, `Второй экран: ${second === undefined ? "неизвестно" : second ? "подключён" : "не найден"}`];
    advice = [
      weak ? "Компьютер скромный: перед игрой закройте лишние программы, используйте видео не выше 720p и не слишком крупные картинки." : "Компьютер подходит: можно использовать видео 1080p и крупные картинки.",
      width < 1280 ? "Разрешение экрана маленькое: увеличьте его в настройках дисплея Windows." : "Разрешение экрана подходит.",
      second ? "Для игры откройте окно проектора на втором экране и разверните на весь экран." : "Подключите проектор и в настройках дисплея Windows выберите «Расширить эти экраны».",
      "Перед игрой отключите спящий режим и проверьте звук."
    ];
    open = true;
  }
  onMount(() => {
    try {
      if (localStorage.getItem("klark-system-check")) return;
      localStorage.setItem("klark-system-check", "1");
    } catch { return; }
    analyse();
  });
</script>

<button class="btn" type="button" onclick={analyse}>💻 Проверить компьютер</button>
{#if open}
  <div class="back">
    <div class="box" role="dialog" aria-label="Проверка компьютера">
      <h2>Ваш компьютер</h2>
      <ul>{#each facts as line}<li>{line}</li>{/each}</ul>
      <h3>Рекомендации</h3>
      <ul>{#each advice as line}<li>{line}</li>{/each}</ul>
      <button class="btn btn--primary" type="button" onclick={() => (open = false)}>Понятно</button>
    </div>
  </div>
{/if}

<style>
  .back { position: fixed; inset: 0; z-index: 10002; display: grid; place-items: center; background: #0009; }
  .box { width: min(34rem, 92vw); max-height: 85vh; overflow-y: auto; padding: 1.5rem; border-radius: 1rem; background: var(--surface); color: var(--text-primary); text-align: left; }
</style>
