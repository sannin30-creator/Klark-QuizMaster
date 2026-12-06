<script lang="ts">
  import { fade, slide } from "svelte/transition";
  import { DialogType, consumeDialog, currentDialog } from "$stores/dialogStore.svelte.ts";
  import { saveErrorLog } from "$stores/errorLogStore";
</script>

{#if currentDialog.value}
  <div class="floating-wrapper" transition:fade={{ duration: 200 }}>
    <div class="dialog" transition:slide|global={{ duration: 200 }}>
      <h1 class="dialog__title">{currentDialog.value.title}</h1>
      <div class="dialog__msgs">
        {#each currentDialog.value.message.split("\\n") as line, i}
          <p class="dialog__msg">{line}</p>
        {/each}
      </div>
      <div class="btn-row btn-row--fill">
        {#if currentDialog.value.ty === DialogType.Error}
          <button class="btn" onclick={saveErrorLog}>🛠 Сохранить журнал ошибок</button>
          <button type="button" class="btn" onclick={() => consumeDialog(true)}>Закрыть</button>
        {:else if currentDialog.value.ty === DialogType.Success}
          <button type="button" class="btn" onclick={() => consumeDialog(true)}>Закрыть</button>
        {:else}
          <button type="button" class="btn" onclick={() => consumeDialog(true)}>Подтвердить</button>
          <button type="button" class="btn" onclick={() => consumeDialog(false)}>Отмена</button>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .dialog { background-color: var(--app-background); border: 1px solid var(--surface); padding: 1rem; border-radius: .5rem; max-width: 32rem; width: 100%; margin: 1rem; }
  .dialog__title { margin-bottom: .5rem; color: var(--dialog-title); }
  .dialog__msg { margin-bottom: .25rem; white-space: pre-line; }
  .dialog__msgs { display:flex; flex-flow:column; max-height:24rem; overflow:auto; margin-bottom:1rem; }
</style>
