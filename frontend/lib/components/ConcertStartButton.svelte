<!-- v1.14.3: the button that starts a concert number (operator window). -->
<script lang="ts">
  interface Props {
    title?: string;
    floating?: boolean;
    onclick: () => void;
  }
  let { title = "", floating = false, onclick }: Props = $props();
</script>

<button type="button" class="concert-launch" class:concert-launch--floating={floating} {onclick}>
  <span class="concert-launch__icon" aria-hidden="true">🎤</span>
  <span class="concert-launch__text">
    <small>Концертный номер</small>
    <strong>{title.trim() || "Запустить номер"}</strong>
  </span>
  <span class="concert-launch__go" aria-hidden="true">▶</span>
</button>

<style>
  .concert-launch { display: inline-flex; align-items: center; gap: 0.75rem; padding: 0.55rem 0.7rem 0.55rem 0.8rem; border: 1px solid rgba(255, 255, 255, 0.28); border-radius: 999px; cursor: pointer; color: #fff; text-align: left; max-width: min(26rem, 90vw); background: linear-gradient(135deg, #7c3aed, #db2777); box-shadow: 0 4px 14px rgba(124, 58, 237, 0.35); transition: transform 0.12s ease, box-shadow 0.12s ease, filter 0.12s ease; font: inherit; }
  .concert-launch:hover { transform: translateY(-1px); filter: brightness(1.08); box-shadow: 0 6px 18px rgba(219, 39, 119, 0.4); }
  .concert-launch:active { transform: translateY(0); }
  .concert-launch:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
  .concert-launch__icon { display: grid; place-items: center; width: 2.2rem; height: 2.2rem; flex: none; border-radius: 50%; background: rgba(255, 255, 255, 0.2); font-size: 1.15rem; }
  .concert-launch__text { display: flex; flex-direction: column; min-width: 0; line-height: 1.2; }
  .concert-launch__text small { font-size: 0.7rem; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.85; }
  .concert-launch__text strong { font-size: 0.98rem; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .concert-launch__go { flex: none; display: grid; place-items: center; width: 1.9rem; height: 1.9rem; border-radius: 50%; background: #fff; color: #be185d; font-size: 0.8rem; padding-left: 2px; }
  .concert-launch--floating { position: fixed; right: 1rem; bottom: 5rem; z-index: 60; }
</style>
