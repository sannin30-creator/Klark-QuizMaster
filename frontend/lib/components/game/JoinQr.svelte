<script lang="ts">
  import QRCode from "qrcode";
  import { onMount } from "svelte";
  import { getNetworkInfo } from "$lib/api/http";
  import type { GameData } from "$pages/Game.svelte";

  interface Props { gameData: GameData; }
  let { gameData }: Props = $props();
  let qr = $state("");
  let joinUrl = $state("");
  let status = $state("Определяем адрес компьютера в локальной сети…");

  async function makeQr() {
    try {
      const info = await getNetworkInfo();
      const host = info.addresses[0];
      if (!host) {
        status = "Не удалось определить IP-адрес компьютера. Участники могут ввести код вручную.";
        return;
      }
      const port = info.port === 80 ? "" : `:${info.port}`;
      joinUrl = `http://${host}${port}/?join=${encodeURIComponent(gameData.token)}`;
      qr = await QRCode.toDataURL(joinUrl, { width: 260, margin: 2, errorCorrectionLevel: "M" });
      status = `✓ Подключение определено автоматически · ${info.addresses.length > 1 ? "доступно несколько сетевых адресов" : "локальная сеть найдена"}`;
    } catch (error) {
      console.error("Не удалось создать QR-код", error);
      status = "Не удалось определить локальную сеть. Проверьте подключение компьютера и повторите запуск игры.";
    }
  }

  onMount(() => {
    void makeQr();
  });
</script>

<section class="join-card">
  <div>
    <h2>Подключение телефонов</h2>
    <p class="hint">Интернет не требуется. Klark.QuizMaster автоматически определяет доступную локальную сеть и выбирает подходящий адрес компьютера.</p>
  </div>
  {#if qr}
    <img class="qr" src={qr} alt="QR-код для подключения к игре" />
    <code class="url">{joinUrl}</code>
  {:else}
    <div class="qr-placeholder">Определяем сеть…</div>
  {/if}
  <div class="code"><span>Код игры</span><strong>{gameData.token}</strong></div>
  <p class="status">{status}</p>

  <div class="network-box">
    <div class="network-title"><b>Подключение определяется автоматически</b><span>Без ручного выбора режима</span></div>
    <div class="guide"><ol><li>Если компьютер уже подключён к локальной сети по Ethernet или Wi‑Fi — используется эта сеть.</li><li>Если локальная сеть недоступна, программа пытается использовать доступный Wi‑Fi режим Windows для создания собственной сети.</li><li>Подключите телефоны к показанной сети и отсканируйте QR-код.</li><li>Если на телефоне включён VPN, временно выключите его — VPN может мешать доступу к локальному адресу компьютера.</li></ol><p class="warning"><b>Важно:</b> Интернет для игры не нужен. Нужна только связь телефонов с компьютером ведущего в одной локальной сети.</p></div>
  </div>
</section>

<style>
  .join-card{display:grid;grid-template-columns:1fr auto;gap:1rem 1.25rem;align-items:center;margin:1rem 0;padding:1.25rem;background:linear-gradient(145deg,var(--surface),var(--surface-light));border:1px solid color-mix(in srgb,var(--primary) 18%,transparent);border-radius:1rem;box-shadow:0 12px 35px rgba(0,0,0,.12)}
  h2{margin:0}.hint,.status{font-size:.9rem;opacity:.78}.qr{width:220px;height:220px;background:white;padding:.45rem;border-radius:.75rem;grid-row:span 3;box-shadow:0 8px 24px rgba(0,0,0,.16)}.qr-placeholder{width:220px;height:220px;display:flex;align-items:center;justify-content:center;text-align:center;background:var(--surface);border-radius:.75rem;opacity:.6;grid-row:span 3}.code{display:flex;align-items:center;gap:.75rem}.code strong{font-size:2rem;letter-spacing:.15rem;color:var(--primary)}.url{font-size:.7rem;word-break:break-all;opacity:.65}.status{grid-column:1 / 2}.network-box{grid-column:1 / -1;padding:1rem;background:color-mix(in srgb,var(--surface) 75%,var(--primary) 5%);border-radius:.75rem;border:1px solid color-mix(in srgb,var(--primary) 12%,transparent)}.network-title{display:flex;justify-content:space-between;gap:1rem;align-items:center}.network-title span{font-size:.75rem;opacity:.65}.guide{padding:.9rem;background:var(--surface-light);border-radius:.65rem;font-size:.85rem;line-height:1.55}.guide ol{margin:.5rem 0 .7rem;padding-left:1.4rem}.guide li{margin:.35rem 0}.warning{padding:.65rem;background:rgba(255,170,0,.1);border-radius:.55rem;margin-top:.6rem}
  @media(max-width:42rem){.join-card{grid-template-columns:1fr;text-align:center}.qr,.qr-placeholder{grid-row:auto;margin:auto}.code{justify-content:center}.status{grid-column:auto}.network-title{flex-direction:column}}
</style>