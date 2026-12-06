<script lang="ts">
  import FloatingModal from "$components/FloatingModal.svelte";
  import { builtInThemes, cloneTheme, readSavedThemes, readFavoriteThemes, hydrateThemeAssetsList, prepareThemeForGame, themeNeedsRepair, type VisualTheme, themeStyleOutdated } from "$lib/visualTheme";
  import { createData } from "$stores/createStore";
  import EmbeddedThemesPanel from "$components/editor/EmbeddedThemesPanel.svelte";

  interface Props { visible: boolean; }
  let { visible = $bindable() }: Props = $props();

  let saved = $state<VisualTheme[]>([]);
  let favorites = $state<VisualTheme[]>([]);
  let selected = $state<string>("");
  let loadingThemes = $state(false);
  let themeLoadError = $state("");
  let loadGeneration = 0;
  const builtins = builtInThemes();

  $effect(() => {
    if (!visible) return;
    const generation = ++loadGeneration;
    const rawSaved = readSavedThemes();
    saved = rawSaved;
    const rawFavorites = readFavoriteThemes();
    favorites = rawFavorites;
    if (rawFavorites.length) {
      void hydrateThemeAssetsList(rawFavorites).then((items) => {
        if (generation === loadGeneration) favorites = items;
      }).catch((error) => console.warn("Не удалось восстановить фоновые ресурсы избранных тем", error));
    }
    selected = $createData.default_theme_id ?? "";
    themeLoadError = "";
    loadingThemes = rawSaved.length > 0;
    if (rawSaved.length) {
      void hydrateThemeAssetsList(rawSaved).then((items) => {
        if (generation === loadGeneration) saved = items;
      }).catch((error) => {
        if (generation === loadGeneration) themeLoadError = "Не удалось загрузить ресурсы некоторых тем. Можно закрыть окно и попробовать ещё раз.";
        console.warn("Не удалось восстановить фоновые ресурсы темы", error);
      }).finally(() => {
        if (generation === loadGeneration) loadingThemes = false;
      });
    }
  });

  function allThemes() { return [...builtins, ...favorites, ...saved, ...$createData.themes]; }

  function useTheme(theme: VisualTheme | null) {
    // The classic theme is part of the program: choosing it stores nothing in the game (the program loads it itself).
    if (!theme || theme.id === builtins[0]?.id) { $createData.default_theme_id = null; visible = false; return; }
    let existing = $createData.themes.find((item) => item.id === theme.id) ?? $createData.themes.find((item) =>
      item.name === theme.name && item.background === theme.background && item.accent === theme.accent &&
      item.text === theme.text && item.answer === theme.answer && item.answer_text === theme.answer_text
    );
    if (existing && (themeNeedsRepair(existing) || themeStyleOutdated(existing, theme))) {
      // An earlier copy lost its font/background (it was added before the assets were restored).
      // Replace it with the complete theme, keeping the id that tours and the game already use.
      const previousId = existing.id;
      const repaired = { ...cloneTheme(theme, { preserveIds: true }), id: previousId };
      $createData.themes = $createData.themes.map((item) => item.id === previousId ? repaired : item);
      existing = repaired;
    }
    if (!existing) {
      const copy = cloneTheme(theme);
      $createData.themes = [...$createData.themes, copy];
      existing = copy;
    }
    $createData.default_theme_id = existing.id;
    visible = false;
  }

  let applying = $state(false);
  async function choose() {
    const picked = allThemes().find((item) => item.id === selected) ?? null;
    applying = true;
    try {
      // Restore every image, GIF and font of the theme first; copying the unprepared list item put
      // empty placeholders into the game pack, so the font and background never showed up in the game.
      useTheme(picked ? await prepareThemeForGame(picked) : null);
    } finally { applying = false; }
  }
</script>

<FloatingModal bind:visible>
  <div class="picker">
    <div class="picker-head">
      <div>
        <h2>Визуальная тема викторины</h2>
        <p>Эта тема применяется только к общим экранам викторины: вступлению, паузе, финалу и итоговой таблице. На сцены конкретных туров она не распространяется.</p>
      </div>
    </div>
    <label class="field"><span>Выберите тему</span><select class="input" bind:value={selected}>
      <option value="">Тема по умолчанию («Классическая»)</option>
      {#if builtins.length}<optgroup label="Базовые темы">{#each builtins as theme}<option value={theme.id}>{theme.name}</option>{/each}</optgroup>{/if}
      {#if favorites.length}<optgroup label="Избранное">{#each favorites as theme}<option value={theme.id}>{theme.name} — {theme.resource_meta?.author_nick ?? "Автор"}</option>{/each}</optgroup>{/if}
      {#if saved.length}<optgroup label="Мои темы">{#each saved as theme}<option value={theme.id}>{theme.name}</option>{/each}</optgroup>{/if}
      {#if $createData.themes.length}<optgroup label="Темы из текущего пака">{#each $createData.themes as theme}<option value={theme.id}>{theme.name}</option>{/each}</optgroup>{/if}
    </select></label>
    {#if loadingThemes}<div class="theme-loading" role="status" aria-live="polite"><span class="loading-spinner"></span><div><b>Загружаем визуальные темы…</b><small>Восстанавливаем изображения и фоновые ресурсы с локального диска. Это может занять несколько секунд.</small></div></div>{/if}
    {#if themeLoadError}<p class="theme-load-error" role="alert">{themeLoadError}</p>{/if}
    <div class="preview-grid">
      {#each allThemes().filter((theme) => theme.id === selected) as theme}
        <div class="theme-preview" style={`background:${theme.background};color:${theme.text};--preview-accent:${theme.accent};--preview-answer:${theme.answer};--preview-answer-text:${theme.answer_text};--preview-radius:${theme.radius}px`}>
          <small>{theme.description}</small><h3>{theme.name}</h3><p>Общие экраны викторины</p><div class="mini-answers"><span>▶</span><b>Вступление · Пауза · Финал</b></div>
        </div>
      {/each}
    </div>
    <EmbeddedThemesPanel onremoved={(id) => { if (selected === id) selected = ""; }} />
    <div class="actions"><button class="btn primary" type="button" disabled={loadingThemes || applying} onclick={choose}>Применить</button></div>
  </div>
</FloatingModal>

<style>
  .picker{min-width:min(720px,86vw);display:flex;flex-direction:column;gap:1rem}.picker h2{margin:0}.picker p{margin:.3rem 0 0;opacity:.7;line-height:1.45}.field{display:flex;flex-direction:column;gap:.4rem}.field>span{font-weight:800}.preview-grid{min-height:190px}.theme-preview{padding:1.3rem;border-radius:var(--preview-radius);min-height:180px;box-sizing:border-box;box-shadow:0 12px 35px rgba(0,0,0,.18)}.theme-preview h3{font-size:clamp(1.3rem,3vw,2rem);margin:1rem 0 .3rem}.mini-answers{display:grid;grid-template-columns:auto 1fr;gap:.45rem;align-items:center;margin-top:1rem}.mini-answers span{display:grid;place-items:center;width:2rem;height:2rem;border-radius:50%;background:var(--preview-accent);color:#fff;font-weight:900}.mini-answers b{background:var(--preview-answer);color:var(--preview-answer-text);padding:.6rem .8rem;border-radius:var(--preview-radius)}.actions{display:flex;justify-content:flex-end;gap:.6rem;flex-wrap:wrap}.primary{background:var(--primary);color:#fff}.theme-loading{display:flex;align-items:center;gap:.9rem;padding:1rem;border:1px solid var(--surface-light);border-radius:.8rem;background:var(--surface);}.theme-loading>div{display:flex;flex-direction:column;gap:.25rem}.theme-loading small{opacity:.75;line-height:1.4}.loading-spinner{width:2rem;height:2rem;flex:0 0 2rem;border:3px solid color-mix(in srgb,var(--primary) 22%,transparent);border-top-color:var(--primary);border-radius:50%;animation:theme-spin .8s linear infinite}.theme-load-error{padding:.8rem;border-radius:.6rem;background:rgba(210,70,70,.12);color:var(--text-primary,#fff)}@keyframes theme-spin{to{transform:rotate(360deg)}}
</style>
