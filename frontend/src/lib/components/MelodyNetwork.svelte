<script lang="ts">
  // The three ways to connect the phones, the same as in «Викторина»: router, hotspot of the laptop, phone as a router
  import QRCode from "qrcode";
  import { detectNetwork } from "$lib/api/http";

  let { onReady }: { onReady: (hotspot: boolean) => void | Promise<void> } = $props();
  type Way = "router" | "pc" | "phone";
  const ways: { id: Way; title: string; help: string }[] = [
    { id: "router", title: "📶 1. Через роутер", help: "Подключите компьютер и телефоны участников к одной Wi‑Fi сети роутера, затем нажмите «Проверить сеть»." },
    { id: "pc", title: "💻 2. Ноутбук как роутер", help: "Включите «Мобильную точку доступа» Windows, подключите к ней телефоны участников и нажмите «Проверить сеть»." },
    { id: "phone", title: "📱 3. Телефон как роутер", help: "Включите точку доступа на телефоне, подключите к ней этот компьютер и телефоны участников, затем нажмите «Проверить сеть»." }
  ];
  let way = $state<Way>("router");
  let message = $state("");
  let busy = $state(false);
  let ssid = $state("");
  let password = $state("");
  let wifiQr = $state("");

  function openWindowsHotspot() {
    try { window.open("ms-settings:network-mobilehotspot", "_blank"); }
    catch { window.open("ms-settings:network-status", "_blank"); }
  }
  function choose(next: Way) {
    way = next;
    message = "";
    if (next === "pc") openWindowsHotspot();
  }
  async function check() {
    busy = true;
    message = "Проверяем сеть…";
    try {
      const found = await detectNetwork();
      if (found.local_network && found.address) {
        await onReady(way === "pc");
        message = "✓ Сеть найдена, QR-код для участников обновлён.";
      } else {
        message = !found.wifi_adapter ? "На этом компьютере не найден Wi‑Fi адаптер." : way === "router" ? "Сеть не найдена. Проверьте роутер или выберите способ 2." : way === "pc" ? "Точка доступа не заработала. Попробуйте способ 3." : found.detail;
      }
    } catch (error) {
      message = error instanceof Error ? error.message : "Не удалось проверить сеть.";
    }
    busy = false;
  }
  const escape = (value: string) => value.replace(/([\\;,:"])/g, "\\$1");
  async function makeWifiQr() {
    wifiQr = ssid.trim() ? await QRCode.toDataURL(`WIFI:T:${password ? "WPA" : "nopass"};S:${escape(ssid.trim())};P:${escape(password)};;`, { width: 220, margin: 2 }) : "";
  }
</script>

<div class="row">
  {#each ways as item (item.id)}<button class="btn" class:btn--primary={way === item.id} type="button" onclick={() => choose(item.id)}>{item.title}</button>{/each}
</div>
<p class="hint">{ways.find((item) => item.id === way)?.help}</p>
<div class="row">
  {#if way === "pc"}<button class="btn" type="button" onclick={openWindowsHotspot}>⚙ Открыть настройки Windows</button>{/if}
  <button class="btn" type="button" disabled={busy} onclick={check}>↻ Проверить сеть</button>
</div>
{#if message}<p class="hint">{message}</p>{/if}
<details>
  <summary>QR-код для подключения к Wi‑Fi</summary>
  <div class="row">
    <input placeholder="Название сети" bind:value={ssid} oninput={makeWifiQr} />
    <input placeholder="Пароль сети" bind:value={password} oninput={makeWifiQr} />
  </div>
  {#if wifiQr}<img src={wifiQr} alt="QR-код Wi‑Fi" />{/if}
</details>

<style>
  .row { display: flex; flex-wrap: wrap; gap: 0.5rem; justify-content: center; margin: 0.4rem 0; }
</style>
