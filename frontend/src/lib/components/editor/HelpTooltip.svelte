<script lang="ts">
  import { activeHelp, toggleHelp, showHelp, closeHelp } from "$stores/helpStore";

  interface Props {
    id: string;
    text: string;
    label?: string;
  }

  let { id, text, label = "Подсказка" }: Props = $props();
  const open = $derived($activeHelp === id);
</script>

<span class="help" onmouseenter={() => showHelp(id)} onmouseleave={closeHelp}>
  <button
    type="button"
    class="help__button"
    aria-label={label}
    aria-expanded={open}
    title={label}
    onclick={() => toggleHelp(id)}
  >?</button>
  {#if open}
    <span class="help__popup" role="tooltip">{text}</span>
  {/if}
</span>

<style>
  .help { position: relative; display: inline-flex; vertical-align: middle; margin-left: .35rem; }
  .help__button {
    width: 1.35rem; height: 1.35rem; border-radius: 50%; border: 1px solid var(--text-hint);
    background: var(--surface-light); color: var(--text-primary); font-weight: 700; cursor: pointer;
    line-height: 1; padding: 0; display: inline-flex; align-items: center; justify-content: center;
  }
  .help__button:hover, .help__button:focus { border-color: var(--primary); outline: none; }
  .help__popup {
    position: absolute; z-index: 20; left: 1.8rem; top: 50%; transform: translateY(-50%);
    width: min(24rem, 70vw); padding: .8rem 1rem; border-radius: .6rem;
    background: var(--app-background); color: var(--text-primary); border: 1px solid var(--surface-light);
    box-shadow: 0 8px 24px rgba(0,0,0,.35); line-height: 1.4; font-size: .88rem; font-weight: 400;
  }
  @media (max-width: 40rem) {
    .help__popup { left: auto; right: 0; top: 1.8rem; transform: none; width: min(20rem, 75vw); }
  }
</style>
