<script lang="ts">
  // v1.5: the visual themes that are stored INSIDE the game file. They can be deleted here: the file gets smaller, and a tour
  // or the game that used a deleted theme falls back to the default (the classic theme, which is loaded from the program and
  // is not stored in the game).
  import { createData } from "$stores/createStore";

  interface Props { onremoved?: (id: string) => void; }
  let { onremoved }: Props = $props();

  function places(id: string): string[] {
    const list: string[] = [];
    if ($createData.default_theme_id === id) list.push("вся викторина");
    for (const block of $createData.blocks) if (block.theme_id === id) list.push(block.name || "тур");
    return list;
  }

  function usedIds(): Set<string> {
    const used = new Set<string>();
    if ($createData.default_theme_id) used.add($createData.default_theme_id);
    for (const block of $createData.blocks) if (block.theme_id) used.add(block.theme_id);
    return used;
  }

  const unusedCount = $derived($createData.themes.filter((theme) => !usedIds().has(theme.id)).length);

  function removeTheme(id: string) {
    $createData.themes = $createData.themes.filter((theme) => theme.id !== id);
    if ($createData.default_theme_id === id) $createData.default_theme_id = null;
    $createData.blocks.forEach((block, index) => {
      if (block.theme_id === id) $createData.blocks[index].theme_id = null;
    });
    onremoved?.(id);
  }

  function removeUnused() {
    const used = usedIds();
    const removed = $createData.themes.filter((theme) => !used.has(theme.id)).map((theme) => theme.id);
    $createData.themes = $createData.themes.filter((theme) => used.has(theme.id));
    removed.forEach((id) => onremoved?.(id));
  }
</script>

{#if $createData.themes.length}
  <div class="embedded">
    <div class="embedded-head">
      <b>Темы, сохранённые в этой игре</b>
      <small>Они хранятся внутри файла игры и занимают место. Классическая тема подгружается из программы и в файл игры не записывается.</small>
    </div>
    <ul>
      {#each $createData.themes as theme (theme.id)}
        {@const where = places(theme.id)}
        <li>
          <span class="embedded-name">{theme.name}</span>
          <small>{where.length ? `Используется: ${where.join(", ")}` : "Не используется"}</small>
          <button type="button" class="btn danger" onclick={() => removeTheme(theme.id)}>🗑 Удалить из игры</button>
        </li>
      {/each}
    </ul>
    {#if unusedCount > 0}
      <button type="button" class="btn" onclick={removeUnused}>Удалить все неиспользуемые ({unusedCount})</button>
    {/if}
  </div>
{/if}

<style>
  .embedded { display: flex; flex-direction: column; gap: 0.6rem; padding: 0.9rem 1rem; border: 1px solid var(--surface-light, rgba(255,255,255,.15)); border-radius: 0.8rem; background: var(--surface, rgba(255,255,255,.04)); }
  .embedded-head { display: flex; flex-direction: column; gap: 0.25rem; }
  .embedded-head small { opacity: 0.75; line-height: 1.4; }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.2rem 0.8rem; align-items: center; }
  li small { grid-column: 1; opacity: 0.75; }
  li button { grid-column: 2; grid-row: 1 / span 2; }
  .embedded-name { font-weight: 800; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
