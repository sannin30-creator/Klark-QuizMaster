<script lang="ts">
  // v1.5: the administrator mode of the program. After the administrator password is entered, any visual theme and any game
  // pack can be opened for editing and saved, whatever its author protected with a password. The mode lasts until the
  // browser tab is closed (or until it is switched off here).
  import ResourceAuthModal from "$components/editor/ResourceAuthModal.svelte";
  import { isDeveloperSecret } from "$lib/resourceAuth";

  interface Props {
    active?: boolean;
    onchange?: (active: boolean) => void;
  }
  let { active = $bindable(false), onchange }: Props = $props();

  let visible = $state(false);
  let error = $state("");

  async function submit(value: { secondName: string }) {
    error = "";
    if (!(await isDeveloperSecret(value.secondName))) {
      error = "Неверный пароль администратора. Проверьте ввод и попробуйте ещё раз.";
      return;
    }
    try { sessionStorage.setItem("klark-developer-access", "1"); } catch { /* the mode simply lasts for this page */ }
    active = true;
    visible = false;
    onchange?.(true);
  }

  function lock() {
    try { sessionStorage.removeItem("klark-developer-access"); } catch { /* nothing to remove */ }
    active = false;
    onchange?.(false);
  }
</script>

<div class="admin-access">
  {#if active}
    <button type="button" class="btn admin-on" onclick={lock} title="Выйти из режима администратора">🔓 Режим администратора включён</button>
  {:else}
    <button type="button" class="btn" onclick={() => { visible = true; error = ""; }} title="Редактировать и сохранять любые темы и паки">🔑 Администратор</button>
  {/if}
</div>

<ResourceAuthModal bind:visible mode="developer" bind:error onSubmit={submit} onCancel={() => { visible = false; error = ""; }} />

<style>
  .admin-access { position: fixed; left: 15rem; bottom: 0.8rem; z-index: 60; opacity: 0.85; }
  .admin-access .btn { padding: 0.45rem 0.9rem; font-size: 0.9rem; }
  .admin-on { background: #1f9d55 !important; color: #fff !important; }
</style>
